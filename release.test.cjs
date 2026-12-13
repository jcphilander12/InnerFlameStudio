const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

test('published library includes playlist memberships, dates and uncategorized public uploads',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ifq-library-test-'));
  const youtube=require('./youtube.cjs');
  const channelId='UC-channel';
  const saved={client:{id:'test'},selected:channelId,accounts:{[channelId]:{channel:{id:channelId},access:'test',until:Date.now()+3600000}}};
  fs.writeFileSync(path.join(dir,'youtube.enc'),JSON.stringify(saved));
  const savedFetch=global.fetch;
  const publishedAt='2026-12-12T05:00:00Z';
  const item=(id,owner=channelId,visibility='public')=>({id,snippet:{channelId:owner,title:id,publishedAt},statistics:{viewCount:'12'},status:{privacyStatus:visibility}});
  const membership=id=>({contentDetails:{videoId:id}});
  global.fetch=async url=>{
    const parsed=new URL(url),endpoint=parsed.pathname.split('/').at(-1),query=parsed.searchParams;
    if(endpoint==='channels')return Response.json({items:[{statistics:{viewCount:'100'},contentDetails:{relatedPlaylists:{uploads:'uploads'}}}]});
    if(endpoint==='playlists')return Response.json({items:[{id:'growth',snippet:{channelId,title:'Growth'}},{id:'focus',snippet:{channelId,title:'Focus'}}]});
    if(endpoint==='playlistItems') {
      if(query.get('playlistId')==='uploads'&&!query.has('pageToken'))return Response.json({items:[membership('both'),membership('private')],nextPageToken:'more'});
      if(query.get('playlistId')==='uploads')return Response.json({items:[membership('only-upload')]});
      return Response.json({items:[membership('both'),membership('other-channel')]});
    }
    if(endpoint==='videos')return Response.json({items:[item('both'),item('only-upload'),item('private',channelId,'private'),item('other-channel','UC-other')]});
    throw Error('Unexpected request '+endpoint);
  };
  try{
    const service=youtube({dir,safeStorage:{isEncryptionAvailable:()=>true,decryptString:b=>String(b)},store:{}});
    const snapshot=await service.metrics([]);
    assert.deepEqual(snapshot.categories,['Growth','Focus']);
    const byId=Object.fromEntries(snapshot.remote.map(video=>[video.id,video]));
    assert.deepEqual(Object.keys(byId),['both','only-upload']);
    assert.deepEqual(byId.both.categories,['Growth','Focus']);
    assert.equal(byId.both.updated,publishedAt);
    assert.equal(byId['only-upload'].playlist,'Uncategorized');
  }finally{global.fetch=savedFetch;}
});

test('release control preserves one upload and verifies Public before archiving',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ifq-publish-test-'));
  process.env.IFQ_PROJECT=path.join(folder,'project');
  const store=require('./store.cjs');
  const youtube=require('./youtube.cjs');
  const video=path.join(folder,'test.mp4'), cover=path.join(folder,'test.jpg');
  fs.writeFileSync(video,'mock MP4');fs.writeFileSync(cover,'mock cover');
  const item={id:'test-stem',file:video,cover,title:'Test',description:'Verify confirmation flow',tags:['test'],playlist:'Mindset',audienceSet:true,madeForKids:false,aiSet:true,containsSyntheticMedia:true};
  const videoId='aBCDeFGH123',channelId='UC-test';
  fs.writeFileSync(path.join(folder,'youtube.enc'),JSON.stringify({client:{id:'test'},selected:channelId,accounts:{[channelId]:{channel:{id:channelId},access:'test',until:Date.now()+3600000}}}));
  const calls=[];
  let archived=false, isPublic=false, thumbnailFails=true, uploadCount=0;
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
  global.fetch=async(url,options={})=>{
    const u=new URL(url),endpoint=u.pathname.split('/').at(-1),method=options.method||'GET';
    calls.push([endpoint,method]);
    if(endpoint==='channels')return json({items:[{id:channelId}]});
    if(endpoint==='videos'&&method==='POST'){
      assert.equal(JSON.parse(options.body).status.privacyStatus,'private');
      assert.equal(JSON.parse(options.body).status.containsSyntheticMedia,true);
      return new Response(null,{headers:{Location:'https://www.googleapis.com/mock-session'}});
    }
    if(endpoint==='mock-session'&&!options.body)return new Response(null,{status:308});
    if(endpoint==='mock-session'){
      await new Response(options.body).arrayBuffer();
      uploadCount++;return json({id:videoId});
    }
    if(endpoint==='videos'&&method==='GET')return json({items:[{snippet:{channelId},status:{privacyStatus:isPublic?'public':'private'},processingDetails:{processingStatus:'succeeded'}}]});
    if(endpoint==='playlists')return json({items:[{id:'playlist',snippet:{title:'Mindset'},contentDetails:{itemCount:1}}]});
    if(endpoint==='playlistItems')return json({items:[]});
    if(endpoint==='set'){
      if(thumbnailFails){thumbnailFails=false;return json({error:{message:'Simulated temporary thumbnail error'}},503);}
      return json({});
    }
    if(endpoint==='videos'&&method==='PUT'){isPublic=true;return json({id:videoId});}
    throw Error('Unexpected request '+u.pathname);
  };
  const fakeStorage={isEncryptionAvailable:()=>true,decryptString:x=>String(x),encryptString:x=>Buffer.from(x)};
  const api=youtube({safeStorage:fakeStorage,dir:folder,shell:{},store:{...store,published:(entry,id)=>{
    assert.equal(id,videoId);assert.equal(isPublic,true);archived=true;
  }}});
  await assert.rejects(api.publish(item,channelId,()=>{}),/thumbnail error/);
  assert.equal(archived,false);assert.equal(isPublic,false);assert.equal(api.receipt(item.id).videoId,videoId);
  await api.publish(item,channelId,()=>{});
  assert.equal(archived,true);assert.equal(uploadCount,1);
  assert.equal(calls.filter(x=>x[0]==='videos'&&x[1]==='PUT').length,1);
});
