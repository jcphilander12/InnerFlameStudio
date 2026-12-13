const {app,BrowserWindow,Notification,ipcMain,dialog,clipboard,safeStorage,shell,protocol,net,screen}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const store=require('./store.cjs');
const youtube=require('./youtube.cjs');
const embeddedStudio=require('./studio-browser.cjs');
const {syncBrowserViews}=require('./studio-metrics.cjs');
const {deploy}=require('./brahma-skills.cjs');
const {library:skillLibrary}=require('./skill-library.cjs');
const production=require('./brahma-production.cjs');
const models=require('./local-models.cjs');
const localServices=require('./local-services.cjs');
const resourceMonitor=require('./resource-monitor.cjs');
app.setName('InnerFlame Studio');
protocol.registerSchemesAsPrivileged([{scheme:'ifq-media',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
let main, browser, service;
const screenshot = process.argv.includes('--studio-screenshot');
if(screenshot) app.setPath('userData',path.join(app.getPath('temp'),'innerflame-studio-preview'));
if(!screenshot&&!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance',()=>{if(main){if(main.isMinimized())main.restore();main.show();main.focus();}});
const opts=preload=>({preload:path.join(__dirname,preload),contextIsolation:true,nodeIntegration:false,sandbox:true});
function showLinks(entry) {
  const {file,md,cover,...result}=entry;
  return {...result,hasCover:!!cover,release:service.receipt(entry.id).public?'verified':service.receipt(entry.id).videoId?'resumable':'',
    video:'ifq-media://asset/video/'+encodeURIComponent(entry.id),
    cover:cover?'ifq-media://asset/cover/'+encodeURIComponent(entry.id):null};
}
app.whenReady().then(()=>{
  if(!screenshot&&!app.hasSingleInstanceLock()) return;
  if(!screenshot){
    const idleServices=setInterval(()=>localServices.cleanupIdle().catch(error=>console.warn('Local service idle cleanup:',error.message)),15000);
    idleServices.unref?.();
    app.once('before-quit',()=>clearInterval(idleServices));
  }
  service=youtube({safeStorage,shell,dir:app.getPath('userData'),store});
  protocol.handle('ifq-media',request=>{
    const u=new URL(request.url), [,kind,id,relative]=u.pathname.split('/');
    if(u.hostname!=='asset'||!id)return new Response('',{status:404});
    if(kind==='job'){
      try{
        const asset=store.jobMedia(decodeURIComponent(id),decodeURIComponent(relative));
        return asset?net.fetch(pathToFileURL(asset).href,{headers:request.headers}):new Response('',{status:404});
      }catch{return new Response('',{status:404});}
    }
    const item=store.entries().find(x=>x.id===decodeURIComponent(id));
    const asset=kind==='cover'?item?.cover:kind==='video'?item?.file:null;
    if(!asset)return new Response('',{status:404});
    return net.fetch(pathToFileURL(asset).href,{headers:request.headers});
  });
  const handle=(name,fn)=>ipcMain.handle(name,async(event,...args)=>{
    if(event.sender!==main?.webContents)throw Error('Unknown app window.');
    try{return {ok:true,value:await fn(...args)};}
    catch(error){return {ok:false,error:error.message};}
  });
  handle('resources',()=>resourceMonitor.snapshot());
  handle('snapshot',()=>({jobs:store.listJobs(),items:store.entries().map(showLinks),connection:service.summary(),browserChannel:store.read(browserChannelFile),metrics:store.read(channelSnapshot),project:store.root}));
  handle('job',(category,brief,durationSeconds)=>store.newJob(category,brief,{...models.settings(),sentinel:models.sentinel,durationSeconds}));
  handle('update-job',store.updateJob);
  handle('cancel-job',async id=>{
    const job=store.listJobs().find(item=>item.id===id);
    if(!job||job.state!=='In production')throw Error('This job is not actively generating.');
    const consent=await dialog.showMessageBox(main,{type:'question',title:'Stop production',message:'Stop this video job?',detail:job.category+' · '+job.brief.slice(0,180),buttons:['Keep generating','Stop job'],defaultId:0,cancelId:0,noLink:true});
    return consent.response===1?store.cancelJob(id):null;
  });
  handle('delete-jobs',async ids=>{
    if(!Array.isArray(ids)||!ids.length)throw Error('Select one or more prompts.');
    const count=new Set(ids).size;
    const consent=await dialog.showMessageBox(main,{type:'question',title:'Delete Brahma prompts',
      message:count===1?'Delete this prompt?':'Delete '+count+' selected prompts?',
      detail:'You can undo this from Production.',buttons:['Cancel','Delete'],defaultId:0,cancelId:0});
    return consent.response===1?store.deleteJobs(ids):null;
  });
  handle('restore-jobs',store.restoreJobs);
  handle('copy-jobs',ids=>{
    if(!Array.isArray(ids)||!ids.length)throw Error('Select one or more prompts.');
    const wanted=new Set(ids);
    const selected=store.listJobs().filter(job=>wanted.has(job.id)&&job.state==='Waiting for Brahma');
    if(selected.length!==wanted.size)throw Error('One or more prompts are no longer waiting for Brahma.');
    clipboard.writeText(selected.map(job=>job.prompt).join('\n\n'));
    return selected.length;
  });
  handle('settings',models.settings);
  handle('set-brand',brand=>{
    const config={bringideas:{title:'Bring Ideas To Life by JC Phil · Creator Studio',background:'#030512'},innerflame:{title:'InnerFlame Studio · Creator Studio',background:'#151217'}}[brand];
    if(!config)throw Error('Choose one of the available application brands.');
    main?.setTitle(config.title);main?.setBackgroundColor(config.background);
    return {title:config.title};
  });
  handle('deploy-skills',()=>deploy(store.root));
  handle('connect-brahma',production.testConnection);
  const skills=skillLibrary(path.join(app.getPath('userData'),'skill-uploads'),
    path.join(process.env.LOCALAPPDATA||app.getPath('home'),'BrahmaAI','community_skills'));
  handle('list-skills',skills.list);
  handle('upload-skill',async mode=>{
    if(!['file','folder'].includes(mode))throw Error('Choose a skill file or folder.');
    const folder=mode==='folder';
    const result=await dialog.showOpenDialog(main,{
      title:folder?'Upload a skill folder':'Upload a skill file',properties:[folder?'openDirectory':'openFile'],
      ...(folder?{}:{filters:[{name:'Markdown skill',extensions:['md']}]})
    });
    return result.canceled?null:skills.upload(result.filePaths[0],mode);
  });
  handle('deploy-skill',skills.deploy);
  handle('save-settings',models.save);
  handle('llm-models',models.llmModels);
  handle('sentinel-models',()=>models.sentinelModels(true));
  handle('creative-brief',models.brief);
  let sendingBrahma=false;
  handle('brahma',async id=>{
    let job=store.listJobs().find(j=>j.id===id);
    if(!job)throw Error('Unknown production job.');
    if(!['Waiting for Brahma','Needs attention'].includes(job.state))throw Error('Brahma has already accepted this job.');
    if(job.delivery?.awaiting)throw Error('Brahma Evo is still confirming the last submission.');
    if(sendingBrahma)throw Error('Another prompt is being sent to Brahma Evo.');
    sendingBrahma=true;
    try{
      try{
        if(job.state==='Needs attention'){
          const imageModel='qwen_image_21_7B';
          await models.save({...models.settings(),imageModel});
          store.prepareFailedJobRetry(id,imageModel);
        }
        store.markDelivered(id,'submitted');
        await production.start(id);
      }catch(error){
        store.markDelivered(id,'failed',error.message);
        throw error;
      }
      return 'Sent to Brahma Evo. Job Chat will show when Brahma accepts it.';
    }finally{sendingBrahma=false;}
  });
  handle('copy',text=>{if(typeof text!=='string'||text.length>7000)throw Error('Invalid clipboard text.');clipboard.writeText(text);});
  handle('folder',()=>shell.openPath(store.root));
  handle('browser-show',()=>browser.show());
  handle('browser-hide',()=>browser.hide());
  handle('browser-layout',rect=>{if(rect&&['x','y','width','height'].every(key=>Number.isFinite(rect[key])))browser.layout(rect);});
  handle('browser-action',action=>browser.action(action));
  const browserChannelFile=path.join(app.getPath('userData'),'browser-channel.json');
  handle('browser-channel',async()=>{
    const info=await browser.inspect();
    if(!info.channelId||!info.channelName)throw Error('Sign in and open your channel dashboard in Studio first.');
    const active={id:info.channelId,name:info.channelName};
    store.write(browserChannelFile,active);browser.remember(active);return active;
  });
  handle('cloud-console',()=>shell.openExternal('https://console.cloud.google.com/apis/credentials'));
  handle('credentials',async()=>{
    const result=await dialog.showOpenDialog(main,{title:'Import Desktop OAuth client',properties:['openFile'],filters:[{name:'Google OAuth JSON',extensions:['json']}]});
    if(result.canceled)return service.summary();
    const file=result.filePaths[0];
    if(fs.statSync(file).size>1000000)throw Error('The credentials file is unexpectedly large.');
    return service.configure(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')));
  });
  handle('connect',()=>service.connect());
  handle('select',id=>service.select(id));
  handle('disconnect',id=>service.disconnect(id));
  const channelSnapshot=path.join(store.root,'Studio Jobs','channel-snapshot.json');
  let studioSync;
  function refreshStudioViews(){
    if(studioSync)return studioSync;
    studioSync=readStudioViews().finally(()=>{studioSync=null;});
    return studioSync;
  }
  async function readStudioViews(){
    const selected=store.read(browserChannelFile);
    const value=await syncBrowserViews(selected?.id,store.entries());
    const previous=store.read(channelSnapshot);
    const metrics=previous?.channelId===value.channelId?{...previous,...value,videos:{...previous.videos,...value.videos}}:value;
    store.write(channelSnapshot,{...metrics,selected});
    return metrics;
  }
  handle('studio-views',refreshStudioViews);
  const browserDraft=path.join(app.getPath('userData'),'browser-draft.json');
  const publicationInProgress=new Set();
  const autoViews=setInterval(()=>{
    if(store.read(browserChannelFile)?.id)refreshStudioViews().catch(error=>console.warn('Studio views:',error.message));
  },5*60*1000);
  app.once('before-quit',()=>clearInterval(autoViews));
  handle('discard-videos',async ids=>{
    const selected=store.queuedItems(ids);
    const count=selected.length;
    const check=()=>{
      const draft=store.read(browserDraft);
      if(selected.some(item=>publicationInProgress.has(item.id)||draft?.id===item.id||service.receipt(item.id).videoId))throw Error('Finish or review the selected uploads in YouTube Studio before removing them.');
    };
    check();
    const consent=await dialog.showMessageBox(main,{type:'question',title:'Remove ready videos',
      message:count===1?'Remove this video from the queue?':'Remove '+count+' videos from the queue?',
      detail:'You can undo this from Ready to publish.',buttons:['Cancel','Remove'],defaultId:0,cancelId:0});
    if(consent.response!==1)return null;
    check();return store.discardVideos(ids);
  });
  handle('restore-videos',store.restoreVideos);
  let preparingBrowser=false;
  async function prepareBrowser(id) {
    const item=store.entries().find(x=>x.id===id&&!x.published);
    const selected=store.read(browserChannelFile);
    if(!item||!selected||!item.audienceSet||!item.aiSet)throw Error('Link your Studio channel and complete the video metadata first.');
    if(!item.cover)throw Error('Add this video’s JPEG thumbnail before preparing the upload.');
    store.validateCover(item.cover);
    if(preparingBrowser||store.read(browserDraft))throw Error('Finish the open browser upload before starting another.');
    store.validate(item);
    if(publicationInProgress.has(item.id))throw Error('An upload is already in progress for this video.');
    preparingBrowser=true;publicationInProgress.add(item.id);
    try {
      const consent=await dialog.showMessageBox(main,{type:'question',title:'Prepare upload in Studio',message:'Have you approved this video and thumbnail?',detail:item.title+'\nChannel: '+selected.name,buttons:['Cancel','Approved · Prepare upload'],defaultId:0,cancelId:0});
      if(consent.response!==1)return null;
      main.webContents.send('studio-browser-open');browser.show();
      const result=await browser.prepare(item);
      if(result.videoId)store.write(browserDraft,{id,videoId:result.videoId,channelId:selected.id});
      if(result.missing.length===0&&!await browser.stagePublic())result.missing.push('select Public in Studio');
      return result;
    }finally{preparingBrowser=false;publicationInProgress.delete(item.id);}
  }
  handle('browser-prepare',prepareBrowser);
  handle('metrics',async()=>{
    const value=await service.metrics(store.entries());
    const selected=service.summary().accounts.find(c=>c.id===value.channelId);
    store.write(channelSnapshot,{...value,selected});
    return value;
  });
  const rpcDir=path.join(store.jobs,'browser-bridge');
  fs.mkdirSync(rpcDir,{recursive:true});
  let bridgeBusy=false;
  const browserBridge=setInterval(async()=>{
    if(bridgeBusy||!browser)return;
    bridgeBusy=true;
    try {
      for(const name of fs.readdirSync(rpcDir).filter(name=>/^[a-f0-9-]{36}\.request$/.test(name))){
        const input=path.join(rpcDir,name);
        let request,answer;
        try {
          request=store.read(input);
          if(Date.now()-request.at>30000){fs.unlinkSync(input);continue;}
          if(request.operation==='open'){
            main.show();main.webContents.send('studio-browser-open');browser.show();
            answer={status:'Studio Browser opened inside Bring Ideas To Life by JC Phil.'};
          } else if(request.operation==='inspect') answer=await browser.inspect();
          else if(request.operation==='navigate')answer=await browser.go(request.destination);
          else if(request.operation==='prepare')answer=await prepareBrowser(request.destination);
          else if(request.operation==='sync-views'){
            if(!store.read(browserChannelFile)?.id)throw Error('Link a channel in Studio Browser first.');
            refreshStudioViews().catch(error=>console.warn('Studio views:',error.message));
            answer={status:'Studio sync started. Read studio_channel_snapshot for the latest successful result.'};
          }
          else throw Error('Unsupported Studio browser operation.');
          store.write(input+'.response',{answer});
        }catch(error){store.write(input+'.response',{error:error.message});}
        finally {if(fs.existsSync(input))fs.unlinkSync(input);}
      }
      for(const name of fs.readdirSync(rpcDir).filter(name=>name.endsWith('.response'))){
        const file=path.join(rpcDir,name);
        if(Date.now()-fs.statSync(file).mtimeMs>60000)fs.unlinkSync(file);
      }
      const draft=store.read(browserDraft);
      if(draft&&await browser.verify(draft.videoId,draft.channelId)){
        const queued=store.entries().find(item=>!item.published&&item.id===draft.id);
        if(queued)store.published(queued,draft.videoId,draft.channelId);
        fs.unlinkSync(browserDraft);
        main.webContents.send('studio-browser-published','Public on YouTube. The video and metadata were archived.');
      }
    } catch(error){console.error('Brahma browser bridge:',error.message);}
    finally{bridgeBusy=false;}
  },700);
  app.once('before-quit',()=>clearInterval(browserBridge));
  async function publishVideos(ids,channelId){
    const selected=store.queuedItems(ids);
    const channel=service.summary().accounts.find(x=>x.id===channelId);
    if(!channel||channelId!==service.summary().selected)throw Error('Choose an active YouTube channel.');
    const draft=store.read(browserDraft);
    if(selected.some(item=>publicationInProgress.has(item.id)||draft?.id===item.id||!item.cover||!item.audienceSet||!item.aiSet))throw Error('Check cover, audience and AI disclosure for all selected videos, and finish active uploads.');
    for(const item of selected)publicationInProgress.add(item.id);
    try{
      const consent=await dialog.showMessageBox(main,{type:'question',title:'Publish to YouTube',message:selected.length===1?'Make this video public?':'Make '+selected.length+' videos public?',
        detail:'Channel: '+channel.name+' '+channel.handle+'\n\n'+selected.map(item=>item.title+' · '+item.playlist).join('\n'),
        buttons:['Cancel','Publish Publicly'],defaultId:0,cancelId:0,noLink:true});
      if(consent.response!==1)return null;
      const results=[];
      for(const item of selected){
        try{results.push({id:item.id,...await service.publish(item,channel.id,status=>main.webContents.send('phase',{id:item.id,status}))});}
        catch(error){results.push({id:item.id,title:item.title,error:error.message});}
      }
      return results;
    }finally{for(const item of selected)publicationInProgress.delete(item.id);}
  }
  handle('publish-batch',publishVideos);
  handle('publish',async(id,channelId)=>{
    const result=(await publishVideos([id],channelId))?.[0];
    if(result?.error)throw Error(result.error);
    return result||null;
  });
  handle('watch',(id,remote)=>{
    const item=store.entries().find(x=>x.id===id&&x.published&&x.videoId);
    if(item)return shell.openExternal('https://www.youtube.com/shorts/'+item.videoId);
    if(remote===true&&/^[A-Za-z0-9_-]{11}$/.test(id))return shell.openExternal('https://www.youtube.com/watch?v='+id);
  });
  const area=screen.getPrimaryDisplay().workAreaSize;
  main=new BrowserWindow({width:Math.min(1440,area.width),height:Math.min(920,area.height),minWidth:930,minHeight:640,show:!screenshot,title:'Bring Ideas To Life by JC Phil · Creator Studio',icon:path.join(__dirname,'bring-ideas-logo.png'),backgroundColor:'#030512',webPreferences:opts('preload.cjs')});
  browser=embeddedStudio(main,()=>service.summary().selected);
  browser.remember(store.read(browserChannelFile));
  main.removeMenu();
  main.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  main.webContents.on('will-navigate',event=>event.preventDefault());
  main.loadFile('index.html');
  if(!screenshot){
    const notified=new Map();
    const reviewWatcher=fs.watch(store.jobs,{recursive:true},(_event,file)=>{
      if(path.basename(file||'')!=='qa.json')return;
      const id=path.dirname(file);
      const job=store.listJobs().find(item=>item.id===id);
      if(!job?.qa||job.qa.status==='passed'||notified.get(id)===job.qa.at)return;
      notified.set(id,job.qa.at);
      const message={id,text:job.category+' video needs attention: '+job.qa.summary};
      main?.webContents.send('quality-alert',message);
      if(Notification.isSupported()){
        const alert=new Notification({title:'Bring Ideas To Life · Quality review',body:message.text});
        alert.on('click',()=>{main.show();main.focus();main.webContents.send('open-job-chat',id);});
        alert.show();
      }
    });
    reviewWatcher.on('error',error=>console.warn('Quality notifications:',error.message));
    app.once('before-quit',()=>reviewWatcher.close());
  }
  if(!screenshot&&store.read(browserChannelFile)?.id)refreshStudioViews().catch(error=>console.warn('Studio views:',error.message));
  if(screenshot)main.webContents.once('did-finish-load',()=>setTimeout(async()=>{
    try{fs.writeFileSync(path.join(app.getPath('temp'),'innerflame-studio-preview.png'),(await main.webContents.capturePage()).toPNG());}
    finally{app.quit();}
  },1500));
});
app.on('window-all-closed',()=>app.quit());
