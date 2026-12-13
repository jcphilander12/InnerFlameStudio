const {WebContentsView,shell}=require('electron');
const uploader=require('./studio-upload.cjs');

const HOME='https://studio.youtube.com/';
const SIGN_IN='https://accounts.google.com/ServiceLogin?service=youtube&continue='+encodeURIComponent(HOME);
const channelPath=/^\/channel\/(UC[A-Za-z0-9_-]{22})(?:\/|$)/;
const destinations={dashboard:'',content:'/videos/upload',shorts:'/videos/short',playlists:'/content/playlists',analytics:'/analytics/tab-overview/period-default'};
const allowedHosts=new Set(['studio.youtube.com','youtube.com','www.youtube.com','accounts.youtube.com','accounts.google.com','myaccount.google.com','support.google.com','consent.youtube.com','consent.google.com']);

function allowed(url) {
  try {
    const candidate=new URL(url);
    return candidate.protocol==='https:'&&!candidate.username&&!candidate.password&&allowedHosts.has(candidate.hostname);
  } catch {return false;}
}
function visibleStudio() {
  const visible=node=>!!node.getClientRects().length && getComputedStyle(node).visibility!=='hidden';
  const clean=value=>(value||'').replace(/\s+/g,' ').trim().slice(0,220);
  const name=clean(document.querySelector('#entity-label-container img')?.alt ||
    document.querySelector('#entity-label-container')?.textContent?.replace(/Your channel/gi,'') ||
    document.querySelector('#left-nav img[alt]')?.alt ||
    document.querySelector('ytcp-navigation-drawer img[alt]')?.alt);
  const headings=[...document.querySelectorAll('main h1,main h2,[role=main] h1,#main h1,#main h2')].filter(visible).slice(0,12).map(node=>clean(node.textContent));
  const rows=[...document.querySelectorAll('ytcp-video-row,ytcp-playlist-row')].filter(visible).slice(0,12).map(row=>{
    const a=row.querySelector('a#video-title,a[href*="/edit"]');
    return {title:clean(a?.getAttribute('aria-label')||a?.textContent), href:a?.getAttribute('href')||'', details:clean(row.innerText)};
  });
  const activeDialog=[...document.querySelectorAll('[role=dialog],tp-yt-paper-dialog')].filter(visible).map(node=>clean(node.getAttribute('aria-label')||node.querySelector('h1,h2')?.textContent)).filter(Boolean).slice(0,4);
  return {title:document.title,channelName:name,headings,rows,activeDialog};
}
module.exports=function embeddedStudio(window,chosen) {
  let view, shown=false, bounds, remembered=null, painted=false, failure='', checking=0, redirected=false, failedOrigin='';
  const send=(key,value)=>{if(!window.isDestroyed())window.webContents.send(key,value);};
  const current=()=>view?.webContents.getURL()||'';
  const target=()=>{
    const id=chosen()||remembered?.id;
    return /^UC[A-Za-z0-9_-]{22}$/.test(id||'')?HOME+'channel/'+id:HOME;
  };
  async function navigate(url) {
    failure='';painted=false;update();layout(bounds);
    try{await view.webContents.loadURL(url);}
    catch(error){
      const code=String(error.message).match(/ERR_[A-Z_]+/)?.[0];
      if(process.env.IFQ_NAV_TRACE)console.error('Studio navigation result',new URL(url).hostname,code);
      if(code!=='ERR_ABORTED')failed(code);
    }
  }
  function failed(code){
    if(!redirected&&code==='ERR_FAILED'&&(!current()||new URL(current()).hostname==='studio.youtube.com')){
      redirected=true;
      void navigate(SIGN_IN);
      return;
    }
    painted=false;
    failure='YouTube Studio could not load'+(failedOrigin?' '+failedOrigin:'')+(code?' ('+code+')':'')+'. Try again or open it in your system browser.';
    update();layout(bounds);
  }
  function currentChannel() {
    const match=new URL(current()||HOME).hostname==='studio.youtube.com' && new URL(current()||HOME).pathname.match(channelPath);
    return match?match[1]:null;
  }
  function update() {
    const raw=current();
    let address='';
    try {const url=new URL(raw);address=url.origin+url.pathname;}catch{}
    send('studio-browser-state',{url:address,channel:painted?currentChannel():null,loading:!failure&&!painted,visible:painted,error:failure});
  }
  async function checkPage() {
    const ticket=++checking;
    for(let attempt=0;attempt<10;attempt++){
      if(ticket!==checking||failure)return;
      const visible=await view.webContents.executeJavaScriptInIsolatedWorld(108,[{code:'Boolean(document.body?.innerText.trim() || document.querySelector("iframe, video, canvas"))'}]).catch(()=>false);
      if(ticket!==checking||failure)return;
      if(visible){painted=true;update();layout(bounds);return;}
      await new Promise(resolve=>setTimeout(resolve,450));
    }
    if(ticket!==checking||failure)return;
    if(!redirected&&!currentChannel()&&new URL(current()||HOME).hostname==='studio.youtube.com'){
      redirected=true;await navigate(SIGN_IN);return;
    }
    failed();
  }
  function ensure() {
    if(view)return;
    view=new WebContentsView({webPreferences:{
      partition:'persist:innerflame-studio-browser',nodeIntegration:false,sandbox:true,contextIsolation:true
    }});
    window.contentView.addChildView(view);
    view.setVisible(false);
    const contents=view.webContents;
    const strict=(event,details)=>{
      if((event.isMainFrame??details?.isMainFrame)===false)return;
      const url=event.url||(typeof details==='string'?details:details?.url);
      if(process.env.IFQ_NAV_TRACE&&url){try{console.error('Studio navigation',new URL(url).hostname,allowed(url));}catch{}}
      if(!allowed(url)){
        event.preventDefault();
        if(url){try{console.warn('Studio blocked unexpected navigation to',new URL(url).hostname);}catch{}}
      }
    };
    contents.on('will-navigate',strict);
    contents.on('will-redirect',strict);
    contents.setWindowOpenHandler(({url})=>{if(allowed(url))navigate(url);return {action:'deny'};});
    contents.on('did-start-navigation',(event)=>{if(event.isMainFrame===false||event.isSameDocument)return;checking++;painted=false;failure='';update();layout(bounds);});
    contents.on('did-stop-loading',()=>{update();checkPage();});
    contents.on('did-navigate-in-page',update);
    contents.on('did-fail-load',(_event,code,description,url,isMainFrame)=>{
      if(!isMainFrame||code===-3)return;
      try{failedOrigin=new URL(url).hostname;}catch{failedOrigin='';}
      failed(description);
    });
    contents.on('render-process-gone',()=>failed('Browser process stopped'));
    window.once('closed',()=>{if(!contents.isDestroyed())contents.close();});
    navigate(target());
  }
  function layout(rect) {
    bounds=rect;
    if(!view||!shown||!bounds)return;
    const [width,height]=window.getContentSize();
    const x=Math.max(0,Math.round(bounds.x)),y=Math.max(0,Math.round(bounds.y));
    const w=Math.max(0,Math.min(Math.round(bounds.width),width-x));
    const h=Math.max(0,Math.min(Math.round(bounds.height),height-y));
    view.setBounds({x,y,width:w,height:h});
    view.setVisible(painted&&w>0&&h>0);
  }
  function show() {
    ensure();shown=true;layout(bounds);update();
  }
  function hide() {shown=false;view?.setVisible(false);}
  async function action(name) {
    if(name==='system')return shell.openExternal(target());
    show();
    if(name==='back'&&view.webContents.navigationHistory.canGoBack())view.webContents.navigationHistory.goBack();
    if(name==='reload')await navigate(allowed(current())?current():target());
    if(name==='home'){redirected=false;await navigate(target());}
    if(name==='signin'){redirected=true;await navigate(SIGN_IN);}
  }
  async function inspect() {
    if(!view||!shown)return {status:'Studio Browser is closed. Use studio_open_browser first.'};
    const url=new URL(current()||HOME);
    if(url.hostname!=='studio.youtube.com'||!currentChannel())return {status:failure||'Awaiting manual sign-in or a Studio channel dashboard.',origin:url.origin,visible:painted};
    const data=await view.webContents.executeJavaScriptInIsolatedWorld(108,[{code:'('+visibleStudio.toString()+')()'}]);
    return {channelId:currentChannel(),url:url.origin+url.pathname,...data,loading:view.webContents.isLoading()};
  }
  async function go(destination) {
    if(!Object.hasOwn(destinations,destination))throw Error('Choose dashboard, content, shorts, playlists, or analytics.');
    if(!view||!shown)throw Error('Open Studio Browser first.');
    const id=currentChannel();
    if(!id)throw Error('Sign in and select a channel in Studio first.');
    if(chosen()&&id!==chosen())throw Error('Studio is on a different channel than the application selection.');
    const snapshot=await inspect();
    if(snapshot.activeDialog?.length)throw Error('Close the active Studio dialog before navigating.');
    await navigate(HOME+'channel/'+id+destinations[destination]);
    return inspect();
  }
  async function prepare(item) {
    if(!shown||!view||!remembered?.id||currentChannel()!==remembered.id)throw Error('Link this channel in Studio Browser before preparing an upload.');
    if((await inspect()).activeDialog?.length)throw Error('Close the current Studio dialog before starting a new upload.');
    await navigate(HOME+'channel/'+remembered.id);
    if(!shown||currentChannel()!==remembered.id)throw Error('The signed-in channel does not match your linked Studio channel.');
    return uploader.prepare(view.webContents,{...item,channelId:remembered.id});
  }
  async function verify(id,channelId){
    return !!(shown&&view&&currentChannel()===channelId&&await uploader.verified(view.webContents,id));
  }
  return {show,hide,layout,action,inspect,go,prepare,verify,stagePublic:()=>uploader.stagePublic(view.webContents),remember:channel=>{remembered=channel;}};
};
