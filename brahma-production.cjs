const fs=require('node:fs');
const path=require('node:path');
const {execFile,spawn,spawnSync}=require('node:child_process');
const {deploy}=require('./brahma-skills.cjs');
const store=require('./store.cjs');
const sentinel=require('./sentinel-control.cjs');

const local=process.env.LOCALAPPDATA||'';
const brahmaHome=path.join(local,'Brahma_Evo','_internal');
const configFile=path.join(local,'BrahmaAI','config','mcp_servers.json');
const runner=path.join(__dirname,'brahma-production.py');
const serverFile=path.join(__dirname,'mcp.cjs');
const launcher={windowsHide:true,env:{...process.env,IFQ_PROJECT:store.root,PYTHONUTF8:'1'}};
const recoveryFile=path.join(store.root,'Studio Jobs','sentinel-xpu-runtime.json');
const recoveryInProgress=new Set();

function configure(){
  if(!fs.existsSync(path.join(brahmaHome,'core','mcp_manager.py')))throw Error('Install Brahma Evo to connect its local production tools.');
  const node=['C:/pinokio/bin/miniforge/node.exe',...(spawnSync('where.exe',['node.exe'],{windowsHide:true,encoding:'utf8'}).stdout||'').trim().split(/\r?\n/)]
    .find(file=>file&&fs.existsSync(file));
  if(!node)throw Error('Install Node.js or start Pinokio to set up InnerFlame MCP.');
  const config=store.read(configFile,{});
  const entry={command:path.normalize(node),args:[serverFile]};
  config.mcpServers??={};
  if(JSON.stringify(config.mcpServers.innerflame)!==JSON.stringify(entry)){
    fs.mkdirSync(path.dirname(configFile),{recursive:true});
    store.write(configFile,config);
  }
  return entry;
}

function testConnection(){
  configure();
  deploy(store.root);
  return new Promise((resolve,reject)=>{
    execFile('python.exe',[runner,'--check'],{...launcher,timeout:30000},(error,stdout,stderr)=>{
      if(error)return reject(Error(stderr.trim()||'Brahma Evo could not verify the InnerFlame MCP connection. Check that Python is installed.'));
      resolve(stdout.trim());
    });
  });
}

function start(id,{recoverXpu=true}={}){
  configure();
  if(!fs.existsSync(path.join(local,'BrahmaAI','community_skills','innerflamequotes-production','SKILL.md')))deploy(store.root);
  return new Promise((resolve,reject)=>{
      const launch=async()=>{
        let log;
        try{
        const before=store.listJobs().find(item=>item.id===id);
        const latch=store.read(recoveryFile);
        if(recoverXpu&&before?.state==='Needs attention'&&(sentinel.isXpuFault(before.progress?.note)||sentinel.isXpuFault(latch?.error))){
          const progress=note=>{try{store.jobProgress(id,'Planning',String(note).slice(0,550));}catch{}};
          progress('SENTINEL XPU fault detected. Restarting the XPU runtime before resuming.');
          try{await sentinel.ensureHealthy({latch,onProgress:progress});}
          catch(error){try{store.jobProgress(id,'Failed',`SENTINEL recovery is waiting: ${error.message}`);}catch{};throw error;}
        }
        log=fs.openSync(path.join(store.jobs,id,'production.log'),'a');
        const child=spawn('python.exe',[runner,id],{...launcher,detached:true,stdio:['ignore',log,log]});
        fs.closeSync(log);log=undefined;
        child.once('error',()=>reject(Error('Could not start Brahma’s production worker. Check that Python is installed.')));
        child.once('spawn',()=>{child.unref();resolve(child.pid);});
        child.once('exit',code=>{
        if(code===0)return;
        const job=store.listJobs().find(item=>item.id===id);
        if(job?.state==='In production'){
          try{store.jobProgress(id,'Failed','Brahma’s production worker stopped. Resend the job to resume from its saved assets.');}catch{}
        }
        const failed=store.listJobs().find(item=>item.id===id);
        const reason=failed?.progress?.note||'';
        const latch=store.read(recoveryFile);
        if(recoverXpu&&!recoveryInProgress.has(id)&&(sentinel.isXpuFault(reason)||sentinel.isXpuFault(latch?.error))){
          recoveryInProgress.add(id);
          void recoverAndContinue(id,latch).catch(error=>{
            const latest=store.listJobs().find(item=>item.id===id);
            if(latest?.state==='In production'){
              try{store.jobProgress(id,'Failed',`Automatic SENTINEL recovery could not continue: ${error.message}`);}catch{}
            }else if(latest?.state==='Needs attention'){
              try{store.jobProgress(id,'Failed',`Automatic SENTINEL recovery could not continue: ${error.message}`);}catch{}
            }
          }).finally(()=>recoveryInProgress.delete(id));
        }
        if(!job?.receipt&&job?.state==='Waiting for Brahma'){
          try{store.markDelivered(id,'failed','Brahma could not connect to the local production tools. Check the connection and resend.');}catch{}
        }
        });
        }catch(error){if(log!==undefined)fs.closeSync(log);throw error;}
      };
      void launch().catch(reject);
    });
}

async function recoverAndContinue(id,latch){
  const job=store.listJobs().find(item=>item.id===id);
  if(!job||job.state!=='Needs attention')return;
  store.prepareFailedJobRetry(id,job.preferences?.imageModel||'qwen_image_21_7B');
  const progress=note=>{
    try{store.jobProgress(id,'Planning',String(note).slice(0,550));}catch(error){console.warn('SENTINEL recovery status:',error.message);}
  };
  progress('SENTINEL XPU fault detected. Brahma is restarting SENTINEL through Pinokio before continuing this production.');
  const current=await sentinel.ensureHealthy({latch,onProgress:progress});
  progress(`SENTINEL is ready on ${current.gpu.name}. Regenerating and continuing from the saved plan.`);
  store.markDelivered(id,'submitted');
  await start(id,{recoverXpu:false});
}

module.exports={start,testConnection};
