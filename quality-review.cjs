const path=require('node:path');
const fs=require('node:fs');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const store=require('./store.cjs');

const run=promisify(execFile);
async function review(id){
  const job=store.listJobs().find(item=>item.id===id);
  if(job?.state!=='In production')throw Error('Claim this job before submitting its video for review.');
  const folder=path.join(store.jobs,id);
  store.jobProgress(id,'Reviewing','Checking the export, audio levels, captions, and thumbnail.');
  let report;
  try{
    const result=await run('python.exe',[path.join(__dirname,'video-review.py'),folder],{windowsHide:true,timeout:200000});
    report=JSON.parse(result.stdout);
  }catch(error){
    report={status:'blocked',summary:error.killed?'The local vision model timed out. Retry the review.':'Automatic review could not start. Check Python, FFmpeg, and the local vision model.',issues:[]};
  }
  store.write(path.join(folder,'qa.json'),{...report,at:new Date().toISOString()});
  const previews=['video.mp4','cover.jpg'].filter(file=>fs.existsSync(path.join(folder,file)));
  store.jobProgress(id,report.status==='passed'?'Reviewing':'Failed',report.summary.slice(0,550),previews);
  return report;
}

module.exports={review};
