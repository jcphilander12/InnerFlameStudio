const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const crypto=require('node:crypto');
const {Readable}=require('node:stream');
const api='https://www.googleapis.com/youtube/v3';
const auth='https://oauth2.googleapis.com/token';
const form=(x)=>new URLSearchParams(x);
const timestamp=()=>Date.now();

function service({safeStorage,shell,dir,store}) {
  const {read,write}=store;
  const vault=path.join(dir,'youtube.enc');
  const receipts=path.join(dir,'releases');
  fs.mkdirSync(receipts,{recursive:true});
  let secret={accounts:{}}, authorizing=false;
  function encryption() {
    if(!safeStorage.isEncryptionAvailable()) throw Error('Windows encrypted storage is unavailable.');
  }
  if(fs.existsSync(vault)) {
    encryption();
    secret=JSON.parse(safeStorage.decryptString(fs.readFileSync(vault)));
  }
  function save() {
    encryption();
    const temp=vault+'.tmp';
    fs.writeFileSync(temp,safeStorage.encryptString(JSON.stringify(secret)));
    fs.renameSync(temp,vault);
  }
  function summary() {
    return {configured:!!secret.client,accounts:Object.values(secret.accounts).map(x=>x.channel),selected:secret.selected||null};
  }
  function configure(document) {
    const client=document?.installed;
    if(!client||typeof client.client_id!=='string'||!client.client_id.endsWith('.apps.googleusercontent.com')||typeof client.client_secret!=='string') throw Error('Select a Google OAuth client JSON for a Desktop app.');
    if(secret.client?.id!==client.client_id) {secret.accounts={};secret.selected=null;}
    secret.client={id:client.client_id,secret:client.client_secret};
    save(); return summary();
  }
  async function info(response) {
    const data=await response.json().catch(()=>({}));
    if(!response.ok) throw Error(data.error?.message||data.error_description||'YouTube returned HTTP '+response.status+'.');
    return data;
  }
  async function token(values) {
    return info(await fetch(auth,{method:'POST',body:form({client_id:secret.client.id,client_secret:secret.client.secret,...values}),signal:AbortSignal.timeout(20000)}));
  }
  async function request(url,key,init={}) {
    const response=await fetch(url,{...init,headers:{Authorization:'Bearer '+key,...init.headers},signal:init.signal||AbortSignal.timeout(25000)});
    return info(response);
  }
  function data(key,endpoint,params={}) {
    return request(api+'/'+endpoint+'?'+form(params),key);
  }
  function body(key,endpoint,params,method,value) {
    return request(api+'/'+endpoint+'?'+form(params),key,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
  }
  async function connect() {
    if(!secret.client) throw Error('Import a Google Desktop OAuth client first.');
    if(authorizing) throw Error('Finish the current Google sign-in in your browser.');
    authorizing=true;
    const verifier=crypto.randomBytes(60).toString('base64url');
    const state=crypto.randomBytes(32).toString('base64url');
    let timer, server;
    try {
      let complete;
      const login=new Promise((resolve,reject)=>{complete={resolve,reject};});
      login.catch(()=>{});
      server=http.createServer((req,res)=>{
        const u=new URL(req.url,'http://127.0.0.1');
        if(req.method!=='GET'||u.pathname!=='/youtube-return'||u.searchParams.get('state')!==state) {res.writeHead(404).end();return;}
        const code=u.searchParams.get('code');
        res.writeHead(code?200:400,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
        res.end(code?'Google returned to InnerFlame Studio. You can close this tab and return to the app.':'Google sign-in did not complete. Return to InnerFlame Studio to try again.');
        if(code) complete.resolve(code);else complete.reject(Error('Google sign-in was canceled or declined.'));
      });
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const redirect='http://127.0.0.1:'+server.address().port+'/youtube-return';
      const url='https://accounts.google.com/o/oauth2/v2/auth?'+form({client_id:secret.client.id,redirect_uri:redirect,response_type:'code',
        scope:'https://www.googleapis.com/auth/youtube.force-ssl',access_type:'offline',prompt:'select_account consent',
        code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',state});
      timer=setTimeout(()=>complete.reject(Error('Google sign-in timed out.')),180000);
      await shell.openExternal(url);
      const tokens=await token({grant_type:'authorization_code',code:await login,redirect_uri:redirect,code_verifier:verifier});
      const result=await data(tokens.access_token,'channels',{part:'id,snippet,statistics',mine:'true'});
      if(result.items?.length!==1) throw Error('Google did not return one channel. Connect again and select the channel you want to manage.');
      const c=result.items[0];
      if(!tokens.refresh_token&&!secret.accounts[c.id]?.refresh) throw Error('The browser did not grant ongoing access. Connect again and approve access.');
      secret.accounts[c.id]={channel:{id:c.id,name:c.snippet.title,handle:c.snippet.customUrl||''},
        access:tokens.access_token,refresh:tokens.refresh_token||secret.accounts[c.id]?.refresh,until:timestamp()+tokens.expires_in*1000};
      secret.selected=c.id;save();
      return summary();
    } finally {clearTimeout(timer);server?.close();authorizing=false;}
  }
  function select(id) {
    if(!secret.accounts[id]) throw Error('Connect the selected channel first.');
    secret.selected=id;save();return summary();
  }
  function disconnect(id) {
    if(!secret.accounts[id]) return summary();
    delete secret.accounts[id];
    if(secret.selected===id) secret.selected=Object.keys(secret.accounts)[0]||null;
    save();
    return summary();
  }
  async function key(id=secret.selected) {
    const account=secret.accounts[id];
    if(!account) throw Error('Connect and choose a YouTube channel first.');
    if(account.until>timestamp()+65000) return account.access;
    const tokens=await token({grant_type:'refresh_token',refresh_token:account.refresh});
    account.access=tokens.access_token;account.until=timestamp()+(tokens.expires_in||3600)*1000;
    if(tokens.refresh_token)account.refresh=tokens.refresh_token;
    save();
    return account.access;
  }
  async function metrics(items) {
    const current=secret.selected;
    const k=await key(current);
    const target=await data(k,'channels',{part:'statistics,contentDetails',id:current});
    const counts={};
    const videos=items.filter(x=>x.videoId);
    const uploads=target.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    const channelUploads=[];
    if(uploads) {
      let token;
      do {
        const listing=await data(k,'playlistItems',{part:'contentDetails',playlistId:uploads,maxResults:'50',...(token?{pageToken:token}:{})});
        channelUploads.push(...(listing.items||[]).map(item=>item.contentDetails.videoId).filter(Boolean));
        token=listing.nextPageToken;
      }while(token);
    }
    const memberships=new Map();
    const playlists=[];
    let pageToken;
    do {
      const listing=await data(k,'playlists',{part:'snippet,contentDetails',mine:'true',maxResults:'50',...(pageToken?{pageToken}:{})});
      playlists.push(...(listing.items||[]).filter(playlist=>playlist.snippet.channelId===current));
      pageToken=listing.nextPageToken;
    }while(pageToken);
    for(const playlist of playlists){
      let token;
      do {
        const page=await data(k,'playlistItems',{part:'contentDetails',playlistId:playlist.id,maxResults:'50',...(token?{pageToken:token}:{})});
        for(const entry of page.items||[]){
          const id=entry.contentDetails.videoId;
          if(!memberships.has(id))memberships.set(id,new Set());
          memberships.get(id).add(playlist.snippet.title);
        }
        token=page.nextPageToken;
      }while(token);
    }
    const allIds=[...new Set([...videos.map(v=>v.videoId),...channelUploads,...memberships.keys()])];
    const remote=[];
    for(let offset=0;offset<allIds.length;offset+=50) {
      const page=await data(k,'videos',{part:'snippet,statistics,status',id:allIds.slice(offset,offset+50).join(',')});
      for(const v of page.items||[]) if(v.snippet.channelId===current){
        counts[v.id]={views:v.statistics?.viewCount||'0',likes:v.statistics?.likeCount||'0',visibility:v.status.privacyStatus};
        if(v.status.privacyStatus==='public'){
          const categories=[...(memberships.get(v.id)||[])];
          remote.push({id:v.id,videoId:v.id,title:v.snippet.title,playlist:categories.join(' · ')||'Uncategorized',categories,published:true,remote:true,updated:v.snippet.publishedAt});
        }
      }
    }
    return {channel:target.items?.[0]?.statistics||{},videos:counts,categories:[...new Set(playlists.map(playlist=>playlist.snippet.title))],remote:remote.sort((a,b)=>b.updated.localeCompare(a.updated)),at:new Date().toISOString(),channelId:current};
  }
  function receiptPath(id) {return path.join(receipts,crypto.createHash('sha256').update(id).digest('hex')+'.json');}
  function receipt(id) {return read(receiptPath(id),{});}
  const publicStatus=v=>v?.status?.privacyStatus==='public';
  async function getVideo(k,id) {
    return (await data(k,'videos',{part:'snippet,status,processingDetails',id})).items?.[0];
  }
  async function findPlaylist(k, name, channel) {
    let pageToken, found=[];
    do {
      const p=await data(k,'playlists',{part:'snippet,contentDetails',channelId:channel,maxResults:'50',...(pageToken?{pageToken}:{})});
      found.push(...(p.items||[]).filter(x=>x.snippet.title.toLowerCase()===name.toLowerCase()));
      pageToken=p.nextPageToken;
    }while(pageToken);
    if(found.length>1){
      const used=found.filter(x=>x.contentDetails.itemCount>0);
      if(used.length!==1) throw Error('More than one populated playlist matches '+name+'. Rename or disambiguate the playlists in Studio.');
      return used[0].id;
    }
    if(found.length) return found[0].id;
    const p=await body(k,'playlists',{part:'snippet,status'},'POST',{snippet:{title:name},status:{privacyStatus:'public'}});
    return p.id;
  }
  async function upload(k,item,meta,journal,persist) {
    const size=fs.statSync(item.file).size;
    if(!journal.session){
      const response=await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',{
        method:'POST',headers:{Authorization:'Bearer '+k,'Content-Type':'application/json','X-Upload-Content-Type':'video/mp4',
          'X-Upload-Content-Length':String(size)},body:JSON.stringify(meta),signal:AbortSignal.timeout(30000)});
      if(!response.ok) await info(response);
      journal.session=response.headers.get('location');
      if(!journal.session||!/^https:\/\/(?:[a-z]+\.)*googleapis\.com\//.test(journal.session)) throw Error('YouTube returned an unexpected upload endpoint.');
      persist();
    }
    const status=await fetch(journal.session,{method:'PUT',headers:{Authorization:'Bearer '+k,'Content-Length':'0','Content-Range':'bytes */'+size},signal:AbortSignal.timeout(25000)});
    if(status.ok){const result=await info(status);if(result.id)return result.id;}
    if(status.status!==308)throw Error('The previous upload cannot be resumed safely. Check YouTube Studio before starting a new upload.');
    const last=status.headers.get('range')?.match(/-(\d+)$/);
    const start=last?Number(last[1])+1:0;
    const response=await fetch(journal.session,{method:'PUT',headers:{Authorization:'Bearer '+k,'Content-Type':'video/mp4',
      'Content-Length':String(size-start),'Content-Range':'bytes '+start+'-'+(size-1)+'/'+size},
      duplex:'half',body:Readable.toWeb(fs.createReadStream(item.file,{start})),signal:AbortSignal.timeout(300000)});
    const result=await info(response);
    if(!result.id)throw Error('The upload did not return an ID. Retry to check the saved upload session.');
    return result.id;
  }
  const running=new Set();
  async function publish(item,id,report) {
    if(running.has(item.id)) throw Error('This video is already being processed.');
    running.add(item.id);
    try {
      if(item.published||!item.cover||!item.audienceSet||!item.aiSet) throw Error('The queue item needs a matching cover, audience setting, and AI disclosure.');
      store.validate(item);
      const k=await key(id);
      const verified=(await data(k,'channels',{part:'id',mine:'true'})).items||[];
      if(!verified.some(c=>c.id===id))throw Error('The authenticated channel does not match the channel you selected.');
      const journal=receipt(item.id);
      if(journal.channel&&journal.channel!==id)throw Error('An earlier upload belongs to a different channel.');
      journal.channel=id;
      const persist=()=>write(receiptPath(item.id),journal);
      if(!journal.videoId) {
        report('Uploading and applying metadata');
        const meta={snippet:{title:item.title,description:item.description,tags:item.tags,categoryId:'22'},
          status:{privacyStatus:'private',selfDeclaredMadeForKids:item.madeForKids,containsSyntheticMedia:item.containsSyntheticMedia}};
        journal.videoId=await upload(k,item,meta,journal,persist);persist();
      }
      const videoId=journal.videoId;
      let current=await getVideo(k,videoId);
      if(current?.snippet?.channelId!==id)throw Error('YouTube has not confirmed ownership of the upload. Retry to verify before publishing.');
      if(!journal.playlist) {
        report('Assigning the category playlist');
        const playlistId=await findPlaylist(k,item.playlist,id);
        const list=await data(k,'playlistItems',{part:'id',playlistId,videoId});
        if(!list.items?.length) await body(k,'playlistItems',{part:'snippet'},'POST',{snippet:{playlistId,resourceId:{kind:'youtube#video',videoId}}});
        journal.playlist=playlistId;persist();
      }
      if(!journal.thumbnail) {
        report('Waiting for YouTube video processing');
        for(let attempt=0;current?.processingDetails?.processingStatus!=='succeeded';attempt++) {
          if(['failed','terminated'].includes(current?.processingDetails?.processingStatus))throw Error('YouTube could not process the video.');
          if(attempt>=45)throw Error('YouTube is still processing the video. Click Publish again to resume with the same upload.');
          await new Promise(resolve=>setTimeout(resolve,4000));
          current=await getVideo(k,videoId);
        }
        report('Uploading the branded thumbnail');
        const thumb=fs.readFileSync(item.cover);
        await request('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId='+videoId,k,
          {method:'POST',headers:{'Content-Type':'image/jpeg'},body:thumb});
        journal.thumbnail=true;persist();
      }
      report('Verifying Public visibility');
      if(!publicStatus(current)) await body(k,'videos',{part:'status'},'PUT',{id:videoId,status:{privacyStatus:'public',
        selfDeclaredMadeForKids:item.madeForKids,containsSyntheticMedia:item.containsSyntheticMedia}});
      current=await getVideo(k,videoId);
      if(!publicStatus(current)||current.snippet.channelId!==id)throw Error('Public visibility could not be verified. The file remains in the queue.');
      journal.public=true;persist();store.published(item,videoId,id);
      return {videoId,url:'https://www.youtube.com/shorts/'+videoId};
    } finally {running.delete(item.id);}
  }
  return {configure,summary,connect,select,disconnect,metrics,receipt,publish};
}
module.exports=service;
