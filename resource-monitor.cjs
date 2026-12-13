const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const store=require('./store.cjs');

const execFileAsync=promisify(execFile);
const stateFile=path.join(store.jobs,'resource-monitor.json');
const powershellScript=`
$ErrorActionPreference='SilentlyContinue'
$ram=@(Get-Process | ForEach-Object { [pscustomobject]@{id=[int]$_.Id;name=[string]$_.ProcessName;ramBytes=[long]$_.WorkingSet64} })
$adapter=@(Get-CimInstance -Namespace root\\CIMV2 -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | Group-Object { $_.Name -replace '_phys_\\d+$','' } | ForEach-Object {
  [pscustomobject]@{name=$_.Name;dedicatedBytes=[long](($_.Group | Measure-Object -Property DedicatedUsage -Sum).Sum);sharedBytes=[long](($_.Group | Measure-Object -Property SharedUsage -Sum).Sum);committedBytes=[long](($_.Group | Measure-Object -Property TotalCommitted -Sum).Sum)}
} | Sort-Object dedicatedBytes -Descending | Select-Object -First 1)
[pscustomobject]@{processes=@($ram | Sort-Object ramBytes -Descending | Select-Object -First 8);adapter=@($adapter)} | ConvertTo-Json -Compress -Depth 4
`;
let previousCpu=null,cached=null,cacheAt=0,inflight=null;

function cpuPercent(){
  const values=os.cpus().map(core=>core.times);
  const current={idle:values.reduce((sum,t)=>sum+t.idle,0),total:values.reduce((sum,t)=>sum+Object.values(t).reduce((a,b)=>a+b,0),0)};
  let result=null;
  if(previousCpu){const idle=current.idle-previousCpu.idle,total=current.total-previousCpu.total;if(total>0)result=Math.max(0,Math.min(100,100*(1-idle/total)));}
  previousCpu=current;return result;
}
function gb(bytes){return Number(bytes||0)/1024**3;}
function memoryUsers(processes){
  return (processes||[]).map(item=>({id:Number(item.id),name:String(item.name||'Process'),ramBytes:Number(item.ramBytes)||0}))
    .sort((a,b)=>b.ramBytes-a.ramBytes).slice(0,8);
}
async function queryWindows(){
  const {stdout}=await execFileAsync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',powershellScript],{windowsHide:true,timeout:15000,maxBuffer:2*1024*1024});
  return JSON.parse(stdout.trim()||'{}');
}
async function sentinelStats(){
  try{const response=await fetch('http://127.0.0.1:42005/api/v1/system-stats',{signal:AbortSignal.timeout(2200)});return response.ok?response.json():null;}catch{return null;}
}
async function snapshot(force=false){
  if(!force&&cached&&Date.now()-cacheAt<5000)return cached;
  if(inflight)return inflight;
  inflight=(async()=>{
    const [windows,accelerator]=await Promise.all([queryWindows().catch(()=>({})),sentinelStats()]);
    const state=store.read(stateFile,{}),previousTotal=Number(state.vramTotalGb)||0;
    const apiGpu=accelerator?.gpu;
    const adapter=windows.adapter?.[0]||null;
    const vramTotal=Number(apiGpu?.vram_total_gb)||previousTotal;
    if(vramTotal>0)store.write(stateFile,{vramTotalGb:vramTotal,adapterName:apiGpu?.name||state.adapterName||adapter?.name||'GPU'});
    const processes=memoryUsers(windows.processes);
    const totalRam=os.totalmem(),freeRam=os.freemem(),usedRam=Math.max(0,totalRam-freeRam);
    const vramUsed=apiGpu?.vram_used_gb>0?Number(apiGpu.vram_used_gb):gb(adapter?.dedicatedBytes);
    const cpu=cpuPercent();
    cached={at:Date.now(),cpuPercent:cpu==null?null:Math.round(cpu*10)/10,
      ram:{usedGb:gb(usedRam),totalGb:gb(totalRam),percent:totalRam?usedRam/totalRam*100:0},
      vram:{usedGb:vramUsed,totalGb:vramTotal||null,percent:vramTotal?vramUsed/vramTotal*100:null,name:apiGpu?.name||state.adapterName||adapter?.name||null,
        source:apiGpu?'SENTINEL system stats':'Windows GPU memory counters'},
      memoryUsers:processes};
    cacheAt=Date.now();return cached;
  })().finally(()=>{inflight=null;});
  return inflight;
}

module.exports={snapshot,memoryUsers,gb};
