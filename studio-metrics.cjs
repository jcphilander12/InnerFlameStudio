const {WebContentsView}=require('electron');
const {setTimeout:delay}=require('node:timers/promises');

function studioRows() {
  const clean=text=>(text||'').replace(/\s+/g,' ').trim();
  const headers=[...document.querySelectorAll('[role=columnheader]')].map(node=>clean(node.innerText).toLowerCase());
  const index=headers.findIndex(label=>/\bviews\b/.test(label));
  const nodes=[...document.querySelectorAll('ytcp-video-row,[role=row]')];
  const rows=[];
  for(const row of nodes){
    const anchors=[...row.querySelectorAll('a[href*="/video/"]')];
    const edit=anchors.find(a=>/\/video\/[\w-]{11}\/edit/.test(a.getAttribute('href')));
    if(!edit)continue;
    const id=edit.getAttribute('href').match(/\/video\/([\w-]{11})\/edit/)[1];
    const viewCell=row.querySelector('#views, [class~="views"], [class~="cell-views"], [data-column="views"]');
    const cells=[...row.querySelectorAll('[role=cell]')];
    const raw=clean(viewCell?.innerText||cells[index]?.innerText);
    const title=anchors.filter(a=>a.getAttribute('href')===edit.getAttribute('href')).map(a=>clean(a.innerText)).filter(Boolean).at(-1)||'';
    const visibility=cells.map(x=>clean(x.innerText)).find(x=>/^(Public|Private|Unlisted)$/i.test(x))||clean(row.querySelector('#visibility, [class~="visibility"]')?.innerText);
    const dateIndex=headers.findIndex(label=>/\bdate\b/.test(label));
    const date=clean(cells[dateIndex]?.innerText||row.querySelector('#date, [class~="date"]')?.innerText).match(/(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}|\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}/)?.[0];
    if(raw&&/^[\d,.\s]+(?:[KMB])?$/i.test(raw))rows.push({id,raw,title,visibility,date});
  }
  const next=document.querySelector('[aria-label="Navigate to the next page"]');
  return {rows,totalRows:nodes.length,headers,next:!!next&&!next.disabled&&next.getAttribute('aria-disabled')!=='true'};
}
function studioPlaylists(){
  const list=[...document.querySelectorAll('ytcp-playlist-row,[role=row], tr')].flatMap(row=>{
    const anchors=[...row.querySelectorAll('a[href*="/playlist/"]')];
    const link=anchors.find(anchor=>/\/playlist\/[\w-]+\//.test(anchor.pathname));
    if(!link)return [];
    const title=anchors.map(anchor=>(anchor.innerText||'').trim()).filter(Boolean).at(-1);
    if(!title)return [];
    return [{id:link.pathname.split('/')[2],title}];
  });
  const next=document.querySelector('[aria-label="Navigate to the next page"]');
  return {rows:list,next:!!next&&!next.disabled&&next.getAttribute('aria-disabled')!=='true'};
}
function playlistVideos(){
  const ids=new Set();
  for(const link of document.querySelectorAll('a[href]')){
    if(!link.closest('ytcp-playlist-video-row, ytd-playlist-video-renderer, [role=row]'))continue;
    const url=new URL(link.href);
    const id=url.pathname.match(/\/(?:video|shorts)\/([\w-]{11})(?:\/|$)/)?.[1]||url.searchParams.get('v');
    if(/^[\w-]{11}$/.test(id||''))ids.add(id);
  }
  const next=document.querySelector('[aria-label="Navigate to the next page"]');
  return {rows:[...ids].map(id=>({id})),next:!!next&&!next.disabled&&next.getAttribute('aria-disabled')!=='true'};
}
function nextPage() {
  const next=document.querySelector('[aria-label="Navigate to the next page"]');
  if(next&&next.getAttribute('aria-disabled')!=='true')next.click();
}
function parseViews(text) {
  const compact=text.match(/^([\d,.]+)\s*([KMB])$/i);
  if(compact)return Math.round(Number(compact[1].replace(',','.'))*({K:1e3,M:1e6,B:1e9}[compact[2].toUpperCase()]));
  return Number(text.replace(/[^\d]/g,''));
}
async function syncBrowserViews(channelId,items) {
  if(!/^UC[A-Za-z0-9_-]{22}$/.test(channelId||''))throw Error('Link your YouTube channel in Studio Browser first.');
  const view=new WebContentsView({webPreferences:{partition:'persist:innerflame-studio-browser',sandbox:true,contextIsolation:true}});
  const contents=view.webContents;
  contents.setWindowOpenHandler(()=>({action:'deny'}));
  const needed=new Set(items.filter(item=>item.published&&item.videoId&&(!item.channelId||item.channelId===channelId)).map(item=>item.videoId));
  const videos={}, publicVideos=new Map();
  const run=fn=>contents.executeJavaScriptInIsolatedWorld(108,[{code:'('+fn.toString()+')()'}]);
  async function pages(reader,consume,attempts=25){
    let previous='';
    for(let page=0;page<100;page++){
        let result;
        for(let attempt=0;attempt<attempts;attempt++){
          result=await run(reader);
          if(result.rows.length&&result.rows.map(row=>row.id).join()!==previous)break;
          await delay(240);
        }
        const signature=result.rows.map(row=>row.id).join();
        if(!signature||signature===previous)break;
        for(const row of result.rows)consume(row);
        if(!result.next)break;
        previous=signature;
        await run(nextPage);
    }
  }
  try {
    for(const tab of ['short','upload','live']){
      await contents.loadURL('https://studio.youtube.com/channel/'+channelId+'/videos/'+tab+'?hl=en');
      if(new URL(contents.getURL()).hostname!=='studio.youtube.com'||!new URL(contents.getURL()).pathname.startsWith('/channel/'+channelId+'/'))throw Error('Sign in to the linked channel in Studio Browser, then try syncing again.');
      await pages(studioRows,row=>{
          const views=parseViews(row.raw);
          if(!Number.isFinite(views))return;
          videos[row.id]={views,visibility:row.visibility?.toLowerCase()};
          needed.delete(row.id);
          if(/^Public$/i.test(row.visibility||'')&&row.title){
            const publishedDate=row.date?new Date(row.date):null;
            publicVideos.set(row.id,{id:row.id,videoId:row.id,title:row.title,categories:[],published:true,remote:true,
              updated:publishedDate&&!Number.isNaN(+publishedDate)?publishedDate.toISOString():''});
          }
      },tab==='short'?25:12);
    }
    if(!Object.keys(videos).length&&needed.size)throw Error('Studio did not return view counts for the archived videos. Open the channel’s Content page in Studio Browser and try again.');
    await contents.loadURL('https://studio.youtube.com/channel/'+channelId+'/content/playlists?hl=en');
    const playlists=new Map();
    await pages(studioPlaylists,playlist=>playlists.set(playlist.id,playlist.title),14);
    const unmatched=[];
    for(const [id,title] of playlists){
      if(!/^[\w-]+$/.test(id))continue;
      await contents.loadURL('https://studio.youtube.com/playlist/'+id+'/videos?hl=en');
      let found=false;
      await pages(playlistVideos,row=>{
        found=true;
        const video=publicVideos.get(row.id);
        if(video&&!video.categories.includes(title))video.categories.push(title);
      },9);
      if(!found)unmatched.push(title);
    }
    const remote=[...publicVideos.values()].map(video=>({...video,playlist:video.categories.join(' · ')||'Uncategorized'}));
    return {channelId,videos,categories:[...new Set(playlists.values())],remote,unmatched,missing:[...needed],source:'Studio Browser',at:new Date().toISOString()};
  }finally{if(!contents.isDestroyed())contents.close();}
}

module.exports={syncBrowserViews};
