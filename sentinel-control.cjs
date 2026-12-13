const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFile,spawnSync}=require('node:child_process');
const {promisify}=require('node:util');

const execFileAsync=promisify(execFile);
const REF='pinokio://127.0.0.1:42000/api/SENTINEL.git';
const API='http://127.0.0.1:42005';

function pinokioHome(){
  const configPath=path.join(os.homedir(),'.pinokio','config.json');
  try{
    const config=JSON.parse(fs.readFileSync(configPath,'utf8'));
    return process.env.PINOKIO_HOME||config.home||path.join(os.homedir(),'.pinokio');
  }catch{return process.env.PINOKIO_HOME||path.join(os.homedir(),'.pinokio');}
}

async function pterm(...args){
  const home=pinokioHome();
  const node=[path.join(home,'bin','npm','node.exe'),path.join(home,'bin','miniforge','node.exe'),...(spawnSync('where.exe',['node.exe'],{windowsHide:true,encoding:'utf8'}).stdout||'').trim().split(/\r?\n/)].find(file=>file&&fs.existsSync(file));
  const cli=path.join(home,'bin','npm','node_modules','pterm','index.js');
  if(!node||!fs.existsSync(cli))throw Error('Pinokio pterm is not available, so SENTINEL cannot be restarted automatically.');
  try{
    return await execFileAsync(node,[cli,...args],{windowsHide:true,timeout:240000,maxBuffer:2*1024*1024});
  }catch(error){
    throw Error((error.stderr||error.stdout||error.message||'Pinokio could not control SENTINEL.').trim());
  }
}

async function stats(){
  const response=await fetch(API+'/api/v1/system-stats',{signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('SENTINEL has not finished starting its system API.');
  return response.json();
}

async function waitForReady(previousPid,onProgress){
  const deadline=Date.now()+240000;
  let lastError='';
  while(Date.now()<deadline){
    try{
      const status=JSON.parse((await pterm('status',REF)).stdout);
      if(status.ready&&status.state==='online'){
        const current=await stats();
        const pid=listenerPid();
        if(previousPid&&pid&&pid===previousPid){lastError='Pinokio reports the old SENTINEL process is still listening.';}
        else if(current.gpu?.available&&current.gpu?.backend==='xpu')return current;
      }
    }catch(error){lastError=error.message;}
    onProgress?.('SENTINEL is starting in Pinokio; waiting for its XPU API.');
    await new Promise(resolve=>setTimeout(resolve,5000));
  }
  throw Error(lastError||'SENTINEL did not become ready within four minutes.');
}

function listenerPid(){
  const result=require('node:child_process').spawnSync('netstat.exe',['-ano','-p','tcp'],{windowsHide:true,encoding:'utf8',timeout:5000});
  for(const line of (result.stdout||'').split(/\r?\n/)){
    const fields=line.trim().split(/\s+/);
    if(fields.length>=5&&fields[0].toUpperCase()==='TCP'&&fields[1].endsWith(':42005')&&fields[3].toUpperCase()==='LISTENING'){
      const pid=Number(fields.at(-1));if(Number.isInteger(pid))return pid;
    }
  }
  return null;
}

function freeRamGiB(value){return Number(value?.ram?.available_gb)||0;}
// Host RAM is still used by the operating system and Intel's XPU runtime, but
// it must not be used as a generation eligibility gate. Let SENTINEL manage
// shared-memory allocation and report genuine runtime/device failures.
function requiredRamGiB(){return 0;}
function needsRestart(latch,pid){return !!latch&&(!pid||!latch.pid||Number(latch.pid)===Number(pid));}
function isXpuFault(value){return /(?:UR_RESULT_ERROR_DEVICE_LOST|device[_ -]?lost|level_zero backend failed|XPU (?:is still )?faulted|Intel XPU runtime failed)/i.test(String(value||''));}

async function ensureHealthy({latch,onProgress}={}){
  const before=listenerPid();
  if(needsRestart(latch,before)){
    onProgress?.('SENTINEL XPU fault detected. Restarting SENTINEL through Pinokio.');
    await pterm('stop','start.js','--ref',REF);
    await new Promise(resolve=>setTimeout(resolve,1500));
    onProgress?.('SENTINEL stopped cleanly. Starting a fresh XPU session in Pinokio.');
    await pterm('run',REF);
  }
  const current=await waitForReady(needsRestart(latch,before)?before:null,onProgress);
  return current;
}

module.exports={ensureHealthy,isXpuFault,listenerPid,needsRestart,freeRamGiB,requiredRamGiB};
