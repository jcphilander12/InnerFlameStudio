const path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
function interact(action,payload) {
  const visible=n=>n?.isConnected&&n.getClientRects().length>0&&getComputedStyle(n).visibility!=='hidden';
  const text=n=>(n?.getAttribute('aria-label')||n?.innerText||n?.textContent||'').replace(/\s+/g,' ').trim();
  const clickable=()=>[...document.querySelectorAll('button,[role=button],ytcp-button,tp-yt-paper-radio-button,[role=radio],[role=checkbox]')].filter(visible);
  const point=(label)=>clickable().filter(n=>text(n)===label).at(-1);
  const active=[...document.querySelectorAll('[role=dialog],tp-yt-paper-dialog')].filter(visible);
  const field=(phrase)=>[...document.querySelectorAll('[contenteditable=true],textarea,input[type=text]')].filter(visible).find(n=>{
    const label=(n.getAttribute('aria-label')||'')+' '+(n.getAttribute('placeholder')||'');
    return label.toLowerCase().includes(phrase);
  });
  function insert(node,value){
    if(!node)return false;
    node.focus();
    if(node.isContentEditable) {
      const selection=window.getSelection(),range=document.createRange();
      range.selectNodeContents(node);selection.removeAllRanges();selection.addRange(range);
      if(!document.execCommand('insertText',false,value))return false;
    }else{
      const setter=Object.getOwnPropertyDescriptor(node instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;
      setter.call(node,value);
      node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));
    }
    return true;
  }
  if(action==='start'){
    if(active.length)return false;
    const button=document.querySelector('#upload-icon')||point('Upload videos');
    if(!visible(button))return false;
    button.click();return true;
  }
  if(action==='details'){
    const title=field('add a title');const description=field('tell viewers');
    if(!title||!description)return false;
    const titleSet=insert(title,payload.title),descriptionSet=insert(description,payload.description);
    const audience=point(payload.madeForKids?"Yes, it's made for kids":"No, it's not made for kids")||
      clickable().find(n=>n.getAttribute('role')==='radio'&&text(n).startsWith(payload.madeForKids?"Yes, it's made for kids":"No, it's not made for kids"));
    if(audience&&audience.getAttribute('aria-checked')!=='true')audience.click();
    return {title:titleSet,description:descriptionSet,audience:!!audience};
  }
  if(action==='playlist-open'){
    const button=point('Select playlists');
    if(!button)return false;
    button.click();return true;
  }
  if(action==='playlist'){
    let matches=clickable().filter(n=>n.getAttribute('role')==='checkbox'&&text(n)===payload.playlist);
    if(matches.length>1&&payload.playlistId)matches=matches.filter(n=>n.closest('[test-id]')?.getAttribute('test-id')===payload.playlistId);
    if(matches.length!==1)return false;
    if(matches[0].getAttribute('aria-checked')!=='true')matches[0].click();
    const done=point('Done');
    done?.click();return !!done;
  }
  if(action==='advance'){
    const dialog=active.at(-1);
    const buttons=dialog?[...dialog.querySelectorAll('button,[role=button],ytcp-button')].filter(visible):[];
    const next=buttons.filter(node=>text(node)==='Next').at(-1);
    if(!next||next.getAttribute('aria-disabled')==='true'||next.disabled)return false;
    next.click();return true;
  }
  if(action==='public-option'){
    const selected=point('Public');
    if(!selected)return false;
    if(selected.getAttribute('aria-checked')!=='true')selected.click();
    return true;
  }
  if(action==='advanced-open'){
    const button=point('Show advanced settings')||point('Show more');
    button?.click();return !!button;
  }
  if(action==='thumbnail')return !!point('Upload file');
  if(action==='ai'){
    const control=point(payload?'Yes, AI was used':'No, AI wasn’t used')||
      clickable().filter(n=>n.getAttribute('role')==='radio').find(n=>text(n).startsWith(payload?'Yes, AI was used':'No, AI'));
    if(!control)return false;
    if(control.getAttribute('aria-checked')!=='true')control.click();
    return true;
  }
  if(action==='tags'){
    const tags=field('add tag')||field('tags');
    if(!tags)return false;
    tags.focus();return true;
  }
  if(action==='video-link'){
    const links=active.flatMap(d=>[...d.querySelectorAll('a[href]')]).filter(visible);
    return links.map(a=>a.href).find(s=>/^https:\/\/(?:www\.)?(?:youtube\.com\/shorts\/|youtu\.be\/)[\w-]{11}(?:[?&#]|$)/.test(s))||null;
  }
  if(action==='published'){
    const dialog=active.find(d=>[...d.querySelectorAll('h1,h2')].some(h=>text(h)==='Video published'));
    if(!dialog)return false;
    return [...dialog.querySelectorAll('a[href]')].some(a=>a.href.includes(payload));
  }
  return false;
}
async function prepare(contents,item) {
  const run=(action,payload)=>contents.executeJavaScriptInIsolatedWorld(108,[{code:'('+interact.toString()+')('+JSON.stringify(action)+','+JSON.stringify(payload??null)+')'}],true);
  const until=async(fn,wait=11000)=>{
    const end=Date.now()+wait;
    do{const result=await fn();if(result)return result;await delay(260);}while(Date.now()<end);
    return null;
  };
  if(!(await until(()=>run('start'),9000)))throw Error('On the linked channel, open the Studio dashboard and close any active dialog before preparing this upload.');
  async function setFile(file,selector,wait=2500){
    const debug=contents.debugger;
    debug.attach('1.3');
    try {
      const node=await until(async()=>{
        const {root}=await debug.sendCommand('DOM.getDocument');
        const result=await debug.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector});
        return result.nodeId;
      },wait);
      if(!node)return false;
      await debug.sendCommand('DOM.setFileInputFiles',{nodeId:node,files:[path.resolve(file)]});
      return true;
    }finally{if(debug.isAttached())debug.detach();}
  }
  if(!await setFile(item.file,'input[type="file"]',9000))throw Error('Studio did not open its video upload picker.');
  const details=await until(()=>run('details',item),20000);
  if(!details)throw Error('The media was submitted; the Studio details form did not become available. Check the open draft before retrying.');
  const missing=[];
  if(!details.title||!details.description)missing.push('title or description');
  if(!details.audience)missing.push('audience');
  if(await run('playlist-open')){
    await delay(450);
    const playlistId=item.channelId==='UCRhBEuELkQBfOBhGTPQj46g'&&item.playlist==='Growth'?'PLSzvffnScGYQ':null;
    if(!await run('playlist',{playlist:item.playlist,playlistId}))missing.push('pick one matching playlist in Studio');
  }else missing.push('playlist');
  if(!missing.some(x=>x.startsWith('pick one'))){
    await run('advanced-open');
    if(!await until(()=>run('ai',item.containsSyntheticMedia),3000))missing.push('AI disclosure');
    if(await until(()=>run('tags'),3000)){
      for(const tag of item.tags){
        await contents.insertText(tag);
        contents.sendInputEvent({type:'keyDown',keyCode:'Enter'});
        contents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
      }
    }else missing.push('tags');
  }
  if(item.cover&&(!await run('thumbnail')||!await setFile(item.cover,'input[type="file"][accept*="image"]')))missing.push('upload the thumbnail in Studio');
  const url=await until(()=>run('video-link'),14000);
  const videoId=url?.match(/(?:shorts\/|youtu\.be\/)([\w-]{11})/)?.[1]||null;
  return {videoId,url,missing};
}
async function stagePublic(contents) {
  for(let step=0;step<3;step++){
    const advanced=await contents.executeJavaScriptInIsolatedWorld(108,[{code:'('+interact.toString()+')("advance")'}]);
    if(!advanced)throw Error('Studio needs your review before it can advance.');
    await delay(420);
  }
  return contents.executeJavaScriptInIsolatedWorld(108,[{code:'('+interact.toString()+')("public-option")'}]);
}
function verified(contents,id) {
  return contents.executeJavaScriptInIsolatedWorld(108,[{code:'('+interact.toString()+')("published",'+JSON.stringify(id)+')'}]);
}
module.exports={prepare,stagePublic,verified};
