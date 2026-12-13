const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('browserBar',{send:action=>ipcRenderer.send('browser-action',action),location:callback=>ipcRenderer.on('browser-location',(_,url)=>callback(url))});
