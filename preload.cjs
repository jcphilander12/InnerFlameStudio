const {contextBridge,ipcRenderer}=require('electron');
const invoke=(name,...args)=>ipcRenderer.invoke(name,...args);
contextBridge.exposeInMainWorld('studio',{
  snapshot:()=>invoke('snapshot'),resources:()=>invoke('resources'), job:(category,brief,durationSeconds)=>invoke('job',category,brief,durationSeconds),
  updateJob:(...args)=>invoke('update-job',...args),cancelJob:id=>invoke('cancel-job',id),deleteJobs:ids=>invoke('delete-jobs',ids),restoreJobs:ids=>invoke('restore-jobs',ids),copyJobs:ids=>invoke('copy-jobs',ids),
  brahma:id=>invoke('brahma',id),copy:text=>invoke('copy',text),folder:()=>invoke('folder'),browserShow:()=>invoke('browser-show'),browserHide:()=>invoke('browser-hide'),browserLayout:rect=>invoke('browser-layout',rect),
  browserAction:action=>invoke('browser-action',action),browserChannel:()=>invoke('browser-channel'),cloudConsole:()=>invoke('cloud-console'),
  browserPrepare:id=>invoke('browser-prepare',id),browserPublished:callback=>ipcRenderer.on('studio-browser-published',(_,message)=>callback(message)),
  browserState:callback=>ipcRenderer.on('studio-browser-state',(_,state)=>callback(state)),browserOpen:callback=>ipcRenderer.on('studio-browser-open',()=>callback()),
  credentials:()=>invoke('credentials'),connect:()=>invoke('connect'),select:id=>invoke('select',id),disconnect:id=>invoke('disconnect',id),
  settings:()=>invoke('settings'),saveSettings:value=>invoke('save-settings',value),setBrand:brand=>invoke('set-brand',brand),llmModels:provider=>invoke('llm-models',provider),sentinelModels:()=>invoke('sentinel-models'),creativeBrief:(category,durationSeconds)=>invoke('creative-brief',category,durationSeconds),
  listSkills:()=>invoke('list-skills'),uploadSkill:mode=>invoke('upload-skill',mode),deploySkill:name=>invoke('deploy-skill',name),
  connectBrahma:()=>invoke('connect-brahma'),
  qualityAlert:callback=>ipcRenderer.on('quality-alert',(_,message)=>callback(message)),
  openJobChat:callback=>ipcRenderer.on('open-job-chat',(_,id)=>callback(id)),
  metrics:()=>invoke('metrics'),studioViews:()=>invoke('studio-views'),deploySkills:()=>invoke('deploy-skills'),publish:(id,channel)=>invoke('publish',id,channel),watch:id=>invoke('watch',id),
  publishBatch:(ids,channel)=>invoke('publish-batch',ids,channel),discardVideos:ids=>invoke('discard-videos',ids),restoreVideos:ids=>invoke('restore-videos',ids),
  phase:callback=>ipcRenderer.on('phase',(_event,data)=>callback(data))
});
