const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFile,spawn,spawnSync}=require('node:child_process');
const {promisify}=require('node:util');
const store=require('./store.cjs');

const execFileAsync=promisify(execFile);
const ACE_REF='pinokio://127.0.0.1:42000/api/ace-step-ui.pinokio.git';
const ACE_API='http://127.0.0.1:42003';
const KOKORO_API='http://127.0.0.1:8880';
const KOKORO_CONTAINER='kokoro-tts-cpu';
const IDLE_MS=45000;
const stateFile=path.join(store.jobs,'local-service-activity.json');
const leaseFile=path.join(store.jobs,'kokoro-cpu-lease.json');
const kokoroStateFile=path.join(store.jobs,'kokoro-cpu-state.json');
const bootAt=Date.now();
let aceStopping=false,kokoroStopping=false,pendingCheckAt=0,pendingCheckResult=true,aceStartingPromise=null;
const kokoroStarts=new Map();
let dockerUnavailableUntil=0;

function pinokioHome(){
  try{return process.env.PINOKIO_HOME||JSON.parse(fs.readFileSync(path.join(os.homedir(),'.pinokio','config.json'),'utf8')).home||path.join(os.homedir(),'.pinokio');}
  catch{return process.env.PINOKIO_HOME||path.join(os.homedir(),'.pinokio');}
}
function nodeForPterm(){
  const home=pinokioHome();
  return [path.join(home,'bin','npm','node.exe'),path.join(home,'bin','miniforge','node.exe'),...(spawnSync('where.exe',['node.exe'],{windowsHide:true,encoding:'utf8'}).stdout||'').trim().split(/\r?\n/)].find(file=>file&&fs.existsSync(file));
}
async function pterm(...args){
  const home=pinokioHome(),node=nodeForPterm(),cli=path.join(home,'bin','npm','node_modules','pterm','index.js');
  if(!node||!fs.existsSync(cli))throw Error('Pinokio pterm is unavailable for the local music service.');
  try{return await execFileAsync(node,[cli,...args],{windowsHide:true,timeout:240000,maxBuffer:2*1024*1024});}
  catch(error){throw Error((error.stderr||error.stdout||error.message||'Pinokio could not control ACE-Step UI.').trim());}
}
async function aceStatus(){
  try{return JSON.parse((await pterm('status',ACE_REF)).stdout);}
  catch(error){return {ready:false,running:false,state:'offline',error:error.message};}
}
function writeActivity(update){
  const previous=store.read(stateFile,{});
  store.write(stateFile,{...previous,...update,updatedAt:Date.now()});
}
function touchAce(){writeActivity({aceLastUsed:Date.now()});}
function dockerExe(){
  const standard=String.raw`C:\Program Files\Docker\Docker\resources\bin\docker.exe`;
  return [standard,...(spawnSync('where.exe',['docker.exe'],{windowsHide:true,encoding:'utf8'}).stdout||'').trim().split(/\r?\n/)].find(file=>file&&fs.existsSync(file));
}
async function docker(...args){
  const exe=dockerExe();
  if(!exe)throw Error('Docker Desktop’s docker.exe is not installed. Kokoro CPU cannot be started.');
  return execFileAsync(exe,args,{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
}
async function dockerReady(retry=false){
  if(!retry&&Date.now()<dockerUnavailableUntil)return false;
  const exe=dockerExe();if(!exe)return false;
  try{await execFileAsync(exe,['info'],{windowsHide:true,timeout:6000,maxBuffer:256*1024});dockerUnavailableUntil=0;return true;}
  catch{dockerUnavailableUntil=Date.now()+30000;return false;}
}
function launchDockerDesktop(){
  const exe=String.raw`C:\Program Files\Docker\Docker\Docker Desktop.exe`;
  if(!fs.existsSync(exe))throw Error('Docker Desktop is not installed at its expected location.');
  const child=spawn(exe,[],{detached:true,stdio:'ignore',windowsHide:true});
  child.once('error',error=>console.warn('Docker Desktop launch:',error.message));
  child.unref();
}
async function ensureDockerEngine(onProgress){
  if(await dockerReady(true))return;
  onProgress?.('Opening Docker Desktop for Kokoro CPU.');
  launchDockerDesktop();
  const deadline=Date.now()+240000;
  while(Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,5000));
    if(await dockerReady(true))return;
  }
  throw Error('Docker Desktop did not bring its engine online within four minutes. Start Docker Desktop and retry narration.');
}
async function waitAceReady(onProgress){
  const deadline=Date.now()+240000;
  let lastError='';
  while(Date.now()<deadline){
    const status=await aceStatus();
    if(status.ready&&status.state==='online'){
      try{
        const response=await fetch(ACE_API+'/openapi.json',{signal:AbortSignal.timeout(8000)});
        if(response.ok)return;
        lastError=`ACE-Step API returned ${response.status}.`;
      }catch(error){lastError=error.message;}
    }
    onProgress?.('Waiting for ACE-Step UI and its music API to finish starting.');
    await new Promise(resolve=>setTimeout(resolve,5000));
  }
  throw Error(lastError||'ACE-Step UI did not become ready within four minutes.');
}
async function ensureAceStep(onProgress){
  touchAce();
  if(aceStartingPromise)return aceStartingPromise;
  aceStartingPromise=(async()=>{
    const status=await aceStatus();
    if(!status.ready){
      onProgress?.('Starting ACE-Step UI through Pinokio.');
      if(!status.running){
        // Pinokio's `pterm run` owns the long-lived app process and may not exit.
        // Run it in the background so it cannot block this production worker.
        const home=pinokioHome(),node=nodeForPterm(),cli=path.join(home,'bin','npm','node_modules','pterm','index.js');
        if(!node||!fs.existsSync(cli))throw Error('Pinokio pterm is unavailable for the local music service.');
        const child=spawn(node,[cli,'run',ACE_REF,'--default','start.js'],{cwd:home,windowsHide:true,detached:true,stdio:'ignore'});
        child.once('error',error=>console.warn('ACE-Step Pinokio launch:',error.message));
        child.unref();
      }
    }
    await waitAceReady(onProgress);
    touchAce();
  })();
  try{return await aceStartingPromise;}finally{aceStartingPromise=null;}
}
async function startKokoro(jobId,onProgress){
  if(typeof jobId!=='string'||!jobId)throw Error('Kokoro needs a production job ID.');
  const lease=store.read(leaseFile);
  if(lease&&lease.expiresAt>Date.now()&&lease.jobId!==jobId)throw Error('Kokoro CPU is already in use by another InnerFlame production.');
  store.write(leaseFile,{jobId,expiresAt:Date.now()+120000,updatedAt:Date.now()});
  writeActivity({kokoroLastUsed:Date.now()});
  try{
    await ensureDockerEngine(onProgress);
    let running=false;
    try{running=(await docker('inspect','--format={{.State.Running}}',KOKORO_CONTAINER)).stdout.trim()==='true';}
    catch{throw Error(`Docker cannot find the ${KOKORO_CONTAINER} container. Start the Kokoro CPU container once, then retry.`);}
    if(!running){onProgress?.('Starting the Docker Kokoro CPU container.');await docker('start',KOKORO_CONTAINER);}
    const readyUntil=Date.now()+180000;
    let lastError='';
    while(Date.now()<readyUntil){
      try{
        const response=await fetch(KOKORO_API+'/openapi.json',{signal:AbortSignal.timeout(6000)});
        if(response.ok){writeActivity({kokoroLastUsed:Date.now()});return {running:true,container:KOKORO_CONTAINER};}
        lastError=`Kokoro API returned ${response.status}.`;
      }catch(error){lastError=error.message;}
      onProgress?.('Waiting for Docker Kokoro CPU to load its voice service.');
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
    throw Error(lastError||'Docker Kokoro CPU did not become ready within three minutes.');
  }catch(error){
    const current=store.read(leaseFile);
    if(current?.jobId===jobId)fs.rmSync(leaseFile,{force:true});
    throw error;
  }
}
function beginKokoro(jobId,onProgress){
  if(typeof jobId!=='string'||!jobId)throw Error('Kokoro needs a production job ID.');
  const existing=store.read(kokoroStateFile,{});
  if(kokoroStarts.has(jobId))return {status:'starting',jobId};
  if(existing.jobId===jobId&&existing.status==='ready')return {status:'ready',jobId,container:KOKORO_CONTAINER};
  store.write(kokoroStateFile,{jobId,status:'starting',updatedAt:Date.now()});
  const task=startKokoro(jobId,onProgress).then(result=>{
    store.write(kokoroStateFile,{jobId,status:'ready',updatedAt:Date.now(),...result});
  }).catch(error=>{
    store.write(kokoroStateFile,{jobId,status:'failed',updatedAt:Date.now(),error:error.message});
  }).finally(()=>kokoroStarts.delete(jobId));
  kokoroStarts.set(jobId,task);
  return {status:'starting',jobId};
}
function kokoroStatus(jobId){
  const state=store.read(kokoroStateFile,{});
  if(state.jobId!==jobId)return {status:'idle',jobId};
  return state;
}
function renewKokoro(jobId){
  const lease=store.read(leaseFile);
  if(lease?.jobId===jobId){lease.expiresAt=Date.now()+120000;lease.updatedAt=Date.now();store.write(leaseFile,lease);writeActivity({kokoroLastUsed:Date.now()});}
}
function releaseKokoro(jobId){
  const lease=store.read(leaseFile);
  if(lease?.jobId===jobId)fs.rmSync(leaseFile,{force:true});
  writeActivity({kokoroLastUsed:Date.now()});
}
function musicJobActive(jobs){return jobs.some(job=>job.state==='In production'&&job.progress?.stage==='Generating music');}
function narrationJobActive(jobs){return jobs.some(job=>job.state==='In production'&&['Recording narration','Editing'].includes(job.progress?.stage));}
function kokoroLeaseActive(lease,now=Date.now()){return !!lease&&Number(lease.expiresAt)>now;}
async function aceHasPendingJobs(){
  const now=Date.now();
  if(now-pendingCheckAt<30000)return pendingCheckResult;
  pendingCheckAt=now;
  try{
    const tasks=[],jobs=store.listJobs();
    for(const entry of fs.readdirSync(store.jobs,{withFileTypes:true})){
      if(!entry.isDirectory()||!/^[a-f0-9-]{36}$/i.test(entry.name))continue;
      const job=jobs.find(item=>item.id===entry.name);
      if(!job||!['In production','Needs attention'].includes(job.state))continue;
      const folder=path.join(store.jobs,entry.name),receipt=store.read(path.join(folder,'ace-step.json'));
      if(receipt?.taskId&&!fs.existsSync(path.join(folder,'instrumental.flac')))tasks.push(receipt.taskId);
    }
    if(!tasks.length){pendingCheckResult=false;return false;}
    const response=await fetch(ACE_API+'/query_result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task_id_list:tasks}),signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('ACE-Step status unavailable.');
    const result=await response.json(),items=result.data||[];
    pendingCheckResult=tasks.some(id=>{const task=items.find(row=>row.task_id===id);return !task||task.status!==2;});
    return pendingCheckResult;
  }catch{pendingCheckResult=true;return true;}
}
async function stopAce(){
  if(aceStopping)return;aceStopping=true;
  try{const status=await aceStatus();if(status.running)await pterm('stop','start.js','--ref',ACE_REF);}
  finally{aceStopping=false;}
}
async function stopKokoro(){
  if(kokoroStopping)return;kokoroStopping=true;
  try{if(await dockerReady()){
    let running=false;try{running=(await docker('inspect','--format={{.State.Running}}',KOKORO_CONTAINER)).stdout.trim()==='true';}catch{return;}
    if(running)await docker('stop','--time','10',KOKORO_CONTAINER);
  }}finally{kokoroStopping=false;}
}
async function cleanupIdle({immediate=false}={}){
  const now=Date.now(),jobs=store.listJobs();
  const musicActive=musicJobActive(jobs);
  const narrationActive=narrationJobActive(jobs);
  const activity=store.read(stateFile,{});
  const aceLast=Number(activity.aceLastUsed)||bootAt,kokoroLast=Number(activity.kokoroLastUsed)||bootAt;
  const lease=store.read(leaseFile);
  if(lease&&lease.expiresAt<=now)fs.rmSync(leaseFile,{force:true});
  const kokoroLeased=kokoroLeaseActive(lease,now);
  if(!musicActive&&now-aceLast>=(immediate?0:IDLE_MS)&&!(await aceHasPendingJobs())){
    try{await stopAce();}catch(error){console.warn('ACE-Step idle shutdown:',error.message);}
  }
  if(!narrationActive&&!kokoroLeased&&now-kokoroLast>=(immediate?0:IDLE_MS)){
    try{await stopKokoro();}catch(error){console.warn('Kokoro idle shutdown:',error.message);}
  }
}

module.exports={ensureAceStep,startKokoro,beginKokoro,kokoroStatus,renewKokoro,releaseKokoro,cleanupIdle,musicJobActive,narrationJobActive,kokoroLeaseActive};
