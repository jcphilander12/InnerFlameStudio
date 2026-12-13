const fs=require('node:fs');
const path=require('node:path');
const store=require('./store.cjs');
const services=require('./local-services.cjs');

const service='http://127.0.0.1:42003';
const starting=new Set();
async function post(endpoint,body,timeout=endpoint==='/release_task'?300000:30000){
  let result;
  try{result=await fetch(service+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});}
  catch(error){throw Error('ACE-Step UI did not answer '+endpoint+' ('+(error.cause?.code||error.name)+'). Check its local engine before retrying.');}
  const data=await result.json();
  if(!result.ok||data.error)throw Error('ACE-Step generation request failed: '+(data.error||data.detail||result.status));
  return data.data??data;
}
function musicFiles(id){
  const job=store.listJobs().find(item=>item.id===id);
  if(!job||!['In production','Needs attention'].includes(job.state))throw Error('Claim an unfinished job before generating music.');
  const folder=path.join(store.jobs,id);
  return {receipt:path.join(folder,'ace-step.json'),audio:path.join(folder,'instrumental.flac')};
}
async function start(id,prompt,duration=35){
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>1200||!Number.isFinite(duration)||duration<8||duration>180)throw Error('Provide an instrumental prompt and a duration from 8 to 180 seconds.');
  const files=musicFiles(id);
  if(fs.existsSync(files.audio))return {status:'Ready',file:files.audio};
  if(starting.has(id))throw Error('ACE-Step is already starting a track for this job.');
  const previous=store.read(files.receipt);
  starting.add(id);
  try{
    await services.ensureAceStep(note=>{try{store.jobProgress(id,'Generating music',note);}catch{}});
    if(previous?.taskId)return {status:'Existing ACE-Step request',taskId:previous.taskId};
    const response=await post('/release_task',{prompt:prompt.trim()+' Instrumental only, no vocals, background music for spoken narration.',lyrics:'[Instrumental]',vocal_language:'unknown',audio_duration:duration,thinking:false,inference_steps:8,batch_size:1,audio_format:'flac',task_type:'text2music'});
    if(!response.task_id)throw Error('ACE-Step did not return a generation ID.');
    store.write(files.receipt,{taskId:response.task_id});
    store.jobProgress(id,'Generating music','ACE-Step accepted the instrumental request.');
    return {status:'Queued',taskId:response.task_id};
  }finally{starting.delete(id);}
}
async function status(id){
  const files=musicFiles(id);
  if(fs.existsSync(files.audio))return {status:'Ready',file:files.audio};
  const task=store.read(files.receipt);
  if(!task?.taskId)throw Error('Start ACE-Step music generation for this job first.');
  await services.ensureAceStep(note=>{try{store.jobProgress(id,'Generating music',note);}catch{}});
  const entries=await post('/query_result',{task_id_list:[task.taskId]});
  const value=entries.find(item=>item.task_id===task.taskId);
  if(value?.status===2)throw Error('ACE-Step reported a failed generation. Check the ACE-Step UI job queue.');
  if(value?.status!==1)return {status:'Generating'};
  const outputs=typeof value.result==='string'?JSON.parse(value.result):value.result;
  const file=outputs?.find(item=>typeof item.file==='string'&&item.file)?.file;
  if(!file)throw Error('ACE-Step completed without a downloadable track.');
  const source=new URL(file,service);
  const endpoint=source.origin===service&&source.pathname==='/v1/audio'?source.href:service+'/v1/audio?'+new URLSearchParams({path:file});
  const result=await fetch(endpoint,{signal:AbortSignal.timeout(20000)});
  if(!result.ok)throw Error('ACE-Step could not return its generated audio.');
  const data=Buffer.from(await result.arrayBuffer());
  if(data.subarray(0,4).toString()!=='fLaC')throw Error('ACE-Step returned a format other than FLAC.');
  const scratch=files.audio+'.'+process.pid+'.tmp';
  fs.writeFileSync(scratch,data);
  fs.renameSync(scratch,files.audio);
  return {status:'Ready',file:files.audio};
}
module.exports={start,status};
