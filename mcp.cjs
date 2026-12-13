const readline=require('node:readline');
const workspace=require('./store.cjs');
const music=require('./ace-music.cjs');
const services=require('./local-services.cjs');
const models=require('./local-models.cjs');
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const tool=(name,description,props={},required=[])=>({name,description,inputSchema:{type:'object',properties:props,required}});
const id={type:'string',description:'Exact job ID shown in the InnerFlame Studio production queue'};
const tools=[
  tool('studio_launch','Open InnerFlame Studio when the owner asks to run the app.'),
  tool('studio_jobs','List the local InnerFlame Studio jobs and their production status.'),
  tool('studio_create_job','Create a local InnerFlame Studio job from the owner’s video brief. Reuse an existing Studio job by claiming its ID.',{
    category:{type:'string',enum:workspace.categories,description:'Mindset, Motivation, Wisdom, Focus, or Growth'},
    brief:{type:'string',description:'Owner’s creative brief for one video'}
  },['category','brief']),
  tool('studio_claim','Read the requested production brief, available skills, previous topics, and assignment path. Then produce the assets with Brahma.',{id},['id']),
  tool('studio_finish','Stage the complete video, branded thumbnail, and metadata directly in Ready to publish for the owner. Does not publish.',{id},['id']),
  tool('studio_job_progress','Post a progress update in Job Chat before and after image and video generation. Stages: Planning, Generating visuals, Recording narration, Generating music, Editing, Reviewing, or Failed.',{id,stage:{type:'string'},note:{type:'string'},artifacts:{type:'array',items:{type:'string'},description:'Paths relative to the job folder for completed JPG, PNG, WebP, MP4 or WebM previews.'}},['id','stage','note']),
  tool('studio_music_start','Submit instrumental background music to the local engine used by ACE-Step UI.',{id,prompt:{type:'string'},duration:{type:'number'}},['id','prompt']),
  tool('studio_music_status','Check ACE-Step progress and retrieve the generated instrumental into the job folder.',{id},['id']),
  tool('studio_kokoro_acquire','Start Docker Desktop and the Kokoro CPU container for narration. The service is stopped automatically after the render no longer needs it.',{id},['id']),
  tool('studio_kokoro_status','Check whether Docker Kokoro CPU is still starting, ready for narration, or failed.',{id},['id']),
  tool('studio_kokoro_release','Release the Docker Kokoro CPU lease after narration and rendering finish so InnerFlame can stop the idle container.',{id},['id']),
  tool('studio_library','Read local titles, release status, and verified YouTube IDs.'),
  tool('studio_channel_snapshot','Read the last locally synchronized YouTube channel totals and video view counts. Does not return credentials.'),
  tool('studio_sync_views','Read current view counts for archived releases from the linked signed-in YouTube Studio browser and save them locally.'),
  tool('studio_open_browser','Open YouTube Studio inside the running InnerFlame Studio app.'),
  tool('studio_browser_inspect','Read the visible signed-in YouTube Studio page, headings, and video rows. Google sign-in stays manual.'),
  tool('studio_browser_navigate','Navigate the in-app browser to a section of the currently signed-in channel.',{destination:{type:'string',description:'dashboard, content, shorts, playlists, or analytics'}},['destination']),
  tool('studio_browser_prepare','Ask the owner to confirm staging one ready video in the linked Studio browser. The owner publishes the resulting draft.',{id:{type:'string',description:'Exact ready video ID from studio_library'}},['id']),
];
function launchStudio(){
  const runtime=['runtime/electron.exe','node_modules/electron/dist/electron.exe']
    .map(file=>path.join(__dirname,file)).find(file=>fs.existsSync(file));
  if(!runtime)throw Error('InnerFlame Studio runtime is missing. Check Launch InnerFlame Studio.cmd.');
  return new Promise((resolve,reject)=>{
    const child=spawn(runtime,[__dirname],{cwd:__dirname,detached:true,stdio:'ignore'});
    child.once('error',reject);
    child.once('spawn',()=>{child.unref();resolve({status:'InnerFlame Studio launcher started.'});});
  });
}
async function bridge(operation,destination) {
  const folder=path.join(workspace.jobs,'browser-bridge');
  fs.mkdirSync(folder,{recursive:true});
  const file=path.join(folder,randomUUID()+'.request');
  const response=file+'.response';
  workspace.write(file,{operation,destination,at:Date.now()});
  try {
    const polls=operation==='prepare'?275:105;
    for(let i=0;i<polls;i++){
      const result=workspace.read(response);
      if(result){if(result.error)throw Error(result.error);return result.answer;}
      await delay(180);
    }
    throw Error('Studio Browser did not respond. Open InnerFlame Studio and try again.');
  }finally{
    if(fs.existsSync(response))fs.unlinkSync(response);
  }
}
async function dispatch(m,p={}) {
  if(m==='initialize') return {protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'innerflame-studio',version:'1.0.0'}};
  if(m==='ping') return {};
  if(m==='tools/list') return {tools};
  if(m!=='tools/call') throw Error('Unsupported method');
  try {
    const fn={
      studio_launch:launchStudio,
      studio_jobs:()=>workspace.listJobs(),
      studio_create_job:()=>workspace.newJob(p.arguments?.category,p.arguments?.brief,{...models.settings(),sentinel:models.sentinel}),
      studio_claim:()=>workspace.claim(p.arguments?.id||''),
      studio_finish:()=>workspace.finish(p.arguments?.id||''),
      studio_job_progress:()=>{
        const id=p.arguments?.id||'',stage=p.arguments?.stage;
        const result=workspace.jobProgress(id,stage,p.arguments?.note,p.arguments?.artifacts);
        if(['Recording narration','Editing'].includes(stage))services.renewKokoro(id);
        return result;
      },
      studio_music_start:()=>music.start(p.arguments?.id||'',p.arguments?.prompt,p.arguments?.duration),
      studio_music_status:()=>music.status(p.arguments?.id||''),
      studio_kokoro_acquire:()=>services.beginKokoro(p.arguments?.id||'',note=>workspace.jobProgress(p.arguments?.id||'','Recording narration',note)),
      studio_kokoro_status:()=>services.kokoroStatus(p.arguments?.id||''),
      studio_kokoro_release:()=>services.releaseKokoro(p.arguments?.id||''),
      studio_channel_snapshot:()=>workspace.read(path.join(workspace.jobs,'channel-snapshot.json'),{status:'Sync views inside InnerFlame Studio to load your channel.'}),
      studio_open_browser:()=>bridge('open'),
      studio_browser_inspect:()=>bridge('inspect'),
      studio_browser_navigate:()=>bridge('navigate',p.arguments?.destination),
      studio_browser_prepare:()=>bridge('prepare',p.arguments?.id),
      studio_sync_views:()=>bridge('sync-views'),
      studio_library:()=>workspace.entries().map(({id,title,playlist,published,videoId})=>({id,title,playlist,published,videoId}))
    }[p.name];
    if(!fn) throw Error('Unknown tool');
    return {content:[{type:'text',text:JSON.stringify(await fn(),null,2)}]};
  } catch(error){return {isError:true,content:[{type:'text',text:error.message}]};}
}
readline.createInterface({input:process.stdin}).on('line',async line=>{
  let message;
  try{message=JSON.parse(line);}catch{return;}
  if(!('id' in message))return;
  try{console.log(JSON.stringify({jsonrpc:'2.0',id:message.id,result:await dispatch(message.method,message.params)}));}
  catch(error){console.log(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32601,message:error.message}}));}
});
