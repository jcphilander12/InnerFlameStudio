const $=id=>document.getElementById(id);
const api=window.studio;
let state={items:[],jobs:[],connection:{accounts:[]}},stats=null,page='overview',toastTimer,working=new Map(),syncing=false;
let selectedCategory='';
const selectedJobs=new Set();
const selectedVideos=new Set();
let removedVideos=[],browserBatch=[];
let renderedJobs='',editingJob=null,lastDeletedJobs=[];
let chatJobId='',chatFeedKey='',chatListKey='',sendingJob='';
const hiddenChatJobs=new Set(JSON.parse(localStorage.getItem('innerflame-hidden-chat-jobs')||'[]'));
const clearedChats=new Set(JSON.parse(localStorage.getItem('innerflame-cleared-chats')||'[]'));
const titles={overview:'Overview',production:'Production',jobChat:'Job Chat',queue:'Ready to publish',published:'Published',analytics:'Analytics',connection:'Channels',studio:'Studio Browser',settings:'Settings',skills:'Skills'};
const brandPresets={
  bringideas:{title:'Bring Ideas To Life by JC Phil · Creator Studio',name:'Bring Ideas',subtitle:'TO LIFE · BY JC PHIL',workspace:'BRING IDEAS TO LIFE · BY JC PHIL',heroEyebrow:'CREATIVE STUDIO · JC PHIL',headline:'Bring ideas',accent:'to life.',tagline:'Where Imagination Becomes Reality.',description:'Build, produce and publish standout video content with your connected creative workflow.',action:'✧  Start creating'},
  innerflame:{title:'InnerFlame Studio · Creator Studio',name:'InnerFlame',subtitle:'CREATOR STUDIO',workspace:'CREATOR WORKSPACE',heroEyebrow:'INNERFLAMEQUOTES',headline:'Produce and',accent:'publish Shorts.',tagline:'INNERFLAMEQUOTES CREATOR WORKSPACE',description:'Create with Brahma, review each Short, and publish when you’re ready.',action:'✧  New production'}
};
const number=x=>x==null?'—':new Intl.NumberFormat().format(Number(x));
const viewLabel=value=>number(value)+(Number(value)===1?' view':' views');
const publishDate=value=>new Intl.DateTimeFormat('en-ZA',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Johannesburg'}).format(new Date(value));
function formatMemory(bytes){const value=Number(bytes)||0;return value>=1024**3?(value/1024**3).toFixed(1)+' GB':Math.round(value/1024**2)+' MB';}
async function refreshResources(){
  try{
    const value=await call('resources');
    const set=(id,label,percent)=>{
      $(id+'Usage').textContent=label;
      const meter=$(id+'Meter');meter.value=Math.max(0,Math.min(100,Number(percent)||0));
    };
    set('cpu',value.cpuPercent==null?'—':Math.round(value.cpuPercent)+'%',value.cpuPercent);
    set('ram',`${value.ram.usedGb.toFixed(1)} / ${value.ram.totalGb.toFixed(1)} GB`,value.ram.percent);
    set('vram',`${value.vram.usedGb.toFixed(1)}${value.vram.totalGb?` / ${value.vram.totalGb.toFixed(1)}`:''} GB`,value.vram.percent);
    $('resourceUpdated').textContent=new Intl.DateTimeFormat('en-ZA',{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(value.at));
    $('memoryLogSource').textContent=(value.vram.name||'Windows').replace('Intel(R) Arc(TM) Pro ','Intel Arc ').replace(' Graphics','');
    const rows=(value.memoryUsers||[]).map(item=>{
      const li=el('li');
      li.append(el('strong',item.name+' · '+formatMemory(item.ramBytes)+' RAM'));
      return li;
    });
    $('memoryUsers').replaceChildren(...(rows.length?rows:[el('li','No process memory details available.','memory-empty')]));
  }catch(error){
    $('resourceUpdated').textContent='Unavailable';
    $('memoryUsers').replaceChildren(el('li',error.message,'memory-empty'));
  }
}
async function call(method,...args){
  if(typeof api?.[method]!=='function')throw Error('This window is out of date. Close and reopen Bring Ideas To Life by JC Phil.');
  const result=await api[method](...args);
  if(!result.ok)throw Error(result.error);
  return result.value;
}
function applyBranding(id,updateWindow=true){
  const brand=brandPresets[id]||brandPresets.bringideas;
  const innerflame=id==='innerflame';
  document.body.dataset.brand=innerflame?'innerflame':'bringideas';
  document.title=brand.title;
  $('brandLogo').hidden=innerflame;
  $('brandSymbol').hidden=!innerflame;
  $('brandName').textContent=brand.name;
  $('brandSubtitle').textContent=brand.subtitle;
  $('brandWorkspace').textContent=brand.workspace;
  $('heroEyebrow').textContent=brand.heroEyebrow;
  $('heroHeadline').textContent=brand.headline;
  $('heroAccent').textContent=brand.accent;
  $('heroTagline').textContent=brand.tagline;
  $('heroDescription').textContent=brand.description;
  $('heroAction').textContent=brand.action;
  $('brandingSelect').value=innerflame?'innerflame':'bringideas';
  $('brandingStatus').textContent='Applied '+(innerflame?'InnerFlame Studio':'Bring Ideas To Life by JC Phil')+' branding on this device.';
  localStorage.setItem('studio-brand',innerflame?'innerflame':'bringideas');
  if(updateWindow)call('setBrand',innerflame?'innerflame':'bringideas').catch(error=>notice(error.message));
}
function notice(text){
  $('toast').textContent=text;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').textContent='',6200);
}
function on(el,fn){
  el.onclick=async()=>{
    try{await fn();}catch(error){notice(error.message);}
  };
}
function button(label,fn,look='quiet',disabled=false){
  const b=document.createElement('button');
  b.className=look;b.textContent=label;b.disabled=disabled;on(b,fn);return b;
}
function el(name,text,cls){
  const item=document.createElement(name);
  if(text!=null)item.textContent=text;
  if(cls)item.className=cls;
  return item;
}
function go(dest){
  const before=page;
  page=dest;
  document.body.classList.toggle('studio-active',dest==='studio');
  for(const id of Object.keys(titles))$(id).hidden=id!==dest;
  document.querySelectorAll('[data-page]').forEach(b=>{
    b.classList.toggle('current',b.dataset.page===dest);
    if(b.dataset.page===dest)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  $('pageTitle').textContent=titles[dest];
  if(dest==='settings')openSettings().catch(error=>notice(error.message));
  if(dest==='skills')refreshSkills().catch(error=>notice(error.message));
  if(dest==='jobChat')renderJobChat();
  if(dest==='studio')call('browserShow').then(browserBounds).catch(error=>notice(error.message));
  else if(before==='studio')call('browserHide').catch(error=>notice(error.message));
}
const list=(id,items,make,empty)=>$(id).replaceChildren(...(items.length?items.map(make):[el('div',empty,'empty')]));
function preview(item){
  $('previewTitle').textContent=item.title;
  $('previewDescription').textContent=item.description;
  $('previewMetadata').textContent=[item.playlist,...item.tags].filter(Boolean).join(' · ');
  $('media').src=item.video;
  $('media').poster=item.cover||'';
  $('previewCover').hidden=!item.cover;
  if(item.cover)$('previewCoverImage').src=item.cover;
  $('preview').showModal();
}
async function prepareBrowserVideo(id){
  working.set(id,'Preparing');render();
  try{
    const result=await call('browserPrepare',id);
    if(!result)return false;
    const message=result.missing.length?'Review in Studio: '+result.missing.join(', ')+'.':'Review the draft in Studio and click Publish when ready.';
    $('studioMessage').textContent=message;notice(message);
    return true;
  }finally{working.delete(id);render();}
}
function videoRow(item) {
  const row=el('article',null,'row');
  let thumb=el(item.cover?'img':'div',null,'thumb');
  if(item.cover){thumb.src=item.cover;thumb.alt='';}
  const copy=el('div',null,'row-copy');
  const views=stats?.videos[item.videoId]?.views;
  const date=item.publishedDate||(item.remote?item.updated:null);
  copy.append(el('strong',item.title),el('small',[
    item.playlist||'Playlist pending',date?'Published '+publishDate(date):item.published?'Published date unavailable':null,
    views!=null?viewLabel(views):null
  ].filter(Boolean).join(' · ')));
  const actions=el('div',null,'row-action');
  const phase=working.get(item.id);
  if(item.published) {
    actions.append(el('span','Public','badge live'),button('Watch ↗',()=>call('watch',item.id,item.remote===true)));
  } else {
    actions.append(button('Preview',()=>preview(item)));
    const ready=!!state.connection.selected && !!item.hasCover && item.audienceSet && item.aiSet;
    const pub=button(phase|| (item.release==='resumable'?'Resume Publish':'Publish'),async()=>{
      working.set(item.id,'Waiting for approval');render();
      try{
        const answer=await call('publish',item.id,state.connection.selected);
        if(answer)notice('Public on YouTube. The video and metadata were archived.');
      }finally{working.delete(item.id);await refresh();}
    },'primary',!ready||!!phase);
    if(!ready)pub.title='Connect a channel and check the cover, audience and AI disclosure.';
    if(state.browserChannel)actions.append(button(phase||'Prepare in Studio',()=>prepareBrowserVideo(item.id),'primary',!!phase||!item.hasCover||!item.audienceSet||!item.aiSet));
    else actions.append(pub);
  }
  row.append(thumb,copy,actions);return row;
}
function readyRow(item){
  const row=videoRow(item),checkbox=el('input');
  checkbox.type='checkbox';
  checkbox.dataset.videoId=item.id;
  checkbox.disabled=working.has(item.id);
  checkbox.setAttribute('aria-label','Select '+item.title);
  checkbox.onchange=()=>{
    if(checkbox.checked)selectedVideos.add(item.id);else selectedVideos.delete(item.id);
    renderVideoSelection();
  };
  row.prepend(checkbox);
  return row;
}
function renderVideoSelection(){
  const queue=state.items.filter(item=>!item.published);
  const ready=new Set(queue.map(item=>item.id));
  for(const id of selectedVideos)if(!ready.has(id))selectedVideos.delete(id);
  const available=queue.filter(item=>!working.has(item.id));
  const count=selectedVideos.size;
  $('queueToolbar').hidden=!queue.length&&!removedVideos.length;
  $('selectAllVideos').disabled=!available.length;
  const checked=available.filter(item=>selectedVideos.has(item.id)).length;
  $('selectAllVideos').checked=available.length>0&&checked===available.length;
  $('selectAllVideos').indeterminate=checked>0&&checked<available.length;
  $('videoSelection').textContent=count?count+' selected':'';
  const busy=[...selectedVideos].some(id=>working.has(id));
  $('deleteSelectedVideos').disabled=!count||busy;
  $('publishSelectedVideos').disabled=!count||busy||(!state.connection.selected&&!state.browserChannel);
  $('undoDeletedVideos').hidden=!removedVideos.length;
  for(const checkbox of $('queueList').querySelectorAll('input[data-video-id]'))checkbox.checked=selectedVideos.has(checkbox.dataset.videoId);
  $('studioNextUpload').hidden=browserBatch.length===0;
}
async function nextBrowserBatch(){
  while(browserBatch.length&&!state.items.some(item=>item.id===browserBatch[0]&&!item.published))browserBatch.shift();
  if(!browserBatch.length){renderVideoSelection();return;}
  const id=browserBatch[0];
  if(await prepareBrowserVideo(id))browserBatch.shift();
  renderVideoSelection();
}
function jobRow(job) {
  const row=el('article',null,'row job-row');
  const editable=job.state==='Waiting for Brahma';
  const checkbox=el('input');
  checkbox.type='checkbox';
  checkbox.dataset.jobId=job.id;
  checkbox.disabled=!editable;
  checkbox.checked=selectedJobs.has(job.id);
  checkbox.setAttribute('aria-label','Select '+job.category+' prompt: '+job.brief.split('\n')[0].slice(0,85));
  checkbox.onchange=()=>{
    if(checkbox.checked)selectedJobs.add(job.id);else selectedJobs.delete(job.id);
    renderJobSelection();
  };
  const content=el('div',null,'job-content'),header=el('div',null,'job-header');
  header.append(el('strong',job.category),el('span',job.state,job.state==='Ready'?'badge live':'badge'));
  content.append(header,el('p',job.result?.title||job.brief,'job-brief'));
  const tracker=el('div',null,'job-tracker');
  const ready=job.state==='Ready';
  const progress=job.progress;
  const status=ready?'Ready for review':progress?.stage||job.state;
  tracker.append(el('strong',status));
  if(ready||progress?.step){
    const bar=el('progress');bar.max=progress?.total||6;bar.value=ready?bar.max:progress.step;
    bar.setAttribute('aria-label','Brahma production progress');
    tracker.append(bar,el('small',ready?'Video and metadata staged':'Stage '+progress.step+' of '+bar.max));
  }
  if(progress?.note&&!ready)tracker.append(el('p',progress.note,'job-brief'));
  tracker.append(el('small',deliveryLabel(job),'job-receipt'));
  content.append(tracker);
  const actions=el('div',null,'job-actions');
  if(job.state!=='Ready')actions.append(button('Copy Brahma prompt',async()=>{await call('copy',job.prompt);notice('Brahma prompt copied.');}));
  if(editable)actions.append(button('Edit',()=>openJobEditor(job)),button('Delete',()=>removeJobs([job.id]),'quiet destructive'));
  if(job.state==='Needs attention')actions.append(button('Delete failed job',()=>removeJobs([job.id]),'quiet destructive'));
  actions.append(button('Open Job Chat',()=>{chatJobId=job.id;go('jobChat');}));
  if(editable||job.state==='Needs attention')actions.append(button(job.state==='Needs attention'?'Regenerate and continue':job.delivery?'Resend to Brahma':'Send to Brahma',()=>sendJob(job.id),'quiet',job.delivery?.awaiting));
  content.append(actions);
  row.append(checkbox,content);
  return row;
}
function deliveryLabel(job){
  if(job.delivery?.status==='failed')return job.delivery.message;
  if(job.delivery?.awaiting&&(!job.receipt||job.state==='Needs attention'))return 'Submitted to Brahma Evo · waiting for acceptance';
  if(job.receipt||job.state==='Ready')return 'Brahma accepted this job';
  if(job.delivery?.status==='submitted')return 'Brahma Evo hasn’t accepted this submission. You can resend it.';
  return 'Ready to send to Brahma Evo';
}
async function sendJob(id){
  if(sendingJob)return;
  sendingJob=id;
  chatJobId=id;
  go('jobChat');
  try{notice(await call('brahma',id));}
  finally{sendingJob='';await refresh();}
}
function chatEntry(author,heading,body,at,artifacts=[],id=''){
  const entry=el('article',null,'chat-entry'+(author==='You'?' chat-entry-owner':''));
  const meta=el('div',null,'chat-entry-meta');
  meta.append(el('strong',author));
  if(at)meta.append(el('small',new Date(at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})));
  entry.append(meta);
  if(heading)entry.append(el('h4',heading));
  if(body)entry.append(el('p',body));
  if(artifacts.length){
    const gallery=el('div',null,'chat-artifacts');
    for(const asset of artifacts){
      const card=el('figure');
      const fileName=asset.path.split('/').at(-1);
      const media=el(asset.kind==='video'?'video':'img');
      if(asset.kind==='video'){media.controls=true;media.preload='metadata';media.setAttribute('aria-label',fileName);}
      else{media.alt=fileName;media.loading='lazy';}
      media.src='ifq-media://asset/job/'+encodeURIComponent(id)+'/'+encodeURIComponent(asset.path);
      card.append(media,el('figcaption',fileName));
      gallery.append(card);
    }
    entry.append(gallery);
  }
  return entry;
}
function renderJobChat(){
  const choices=state.jobs.filter(item=>!hiddenChatJobs.has(item.id));
  let job=choices.find(item=>item.id===chatJobId);
  if(!job)job=choices.find(item=>item.state==='In production')||choices[0];
  chatJobId=job?.id||'';
  const listKey=JSON.stringify([chatJobId,choices.map(({id,category,brief,state})=>[id,category,brief,state])]);
  if(listKey!==chatListKey){
    chatListKey=listKey;
    $('chatJobs').replaceChildren(...(choices.length?choices.map(item=>{
      const selected=item.id===chatJobId;
      const choice=button('',()=>{chatJobId=item.id;renderJobChat();},'quiet chat-choice');
      choice.setAttribute('aria-pressed',String(selected));
      choice.append(el('strong',item.category),el('small',item.brief.split('\n')[0]),el('span',item.state,'badge'));
      return choice;
    }):[el('div','Production jobs will appear here.','empty')]));
  }
  const sending=sendingJob&&sendingJob===chatJobId;
  $('chatTitle').textContent=job?job.category+' production':'Select a job';
  $('chatDelivery').textContent=sending?'Sending to Brahma Evo…':job?deliveryLabel(job):'';
  const send=$('chatResend');
  send.hidden=!job||!['Waiting for Brahma','Needs attention'].includes(job.state);
  send.disabled=!!sending||!!job?.delivery?.awaiting;
  send.textContent=job?.state==='Needs attention'?'Regenerate and continue':job?.delivery?'Resend to Brahma':'Send to Brahma';
  $('chatStopJob').hidden=job?.state!=='In production';
  $('chatClear').disabled=!job||clearedChats.has(job.id);
  $('chatRemoveJob').disabled=!job;
  const feedKey=JSON.stringify(job);
  if(feedKey===chatFeedKey)return;
  chatFeedKey=feedKey;
  if(!job){$('chatTimeline').replaceChildren();return;}
  if(clearedChats.has(job.id)){$('chatTimeline').replaceChildren(el('div','Chat cleared. New production updates will appear here.','empty'));return;}
  const log=[{author:'You',heading:'Creative brief',body:job.brief,at:job.created}];
  if(job.delivery?.status==='submitted')log.push({author:'Bring Ideas To Life',body:'Submitted this job to Brahma Evo’s local production connection.',at:job.delivery.at});
  for(const update of job.progress?.history||(job.progress?[job.progress]:[])){
    log.push({author:'Brahma Evo',heading:update.stage,body:update.note,at:update.at,artifacts:update.artifacts});
  }
  if(job.qa){
    const heading=job.qa.status==='passed'?'Quality review passed':job.qa.status==='failed'?'Changes needed':'Automatic review paused';
    const score=Number.isInteger(job.qa.score)?'Visual score '+job.qa.score+'/100\n\n':'';
    const feedback=job.qa.issues.map(issue=>issue.observation+'\nSuggested fix: '+issue.fix).join('\n\n');
    log.push({author:'Automatic review',heading,body:[score+job.qa.summary,feedback].filter(Boolean).join('\n\n'),at:job.qa.at});
  }
  log.sort((a,b)=>a.at.localeCompare(b.at));
  if(job.result)log.push({author:'Bring Ideas To Life',heading:'Ready for review',body:job.result.title});
  const timeline=$('chatTimeline');
  timeline.replaceChildren(...log.map(entry=>chatEntry(entry.author,entry.heading,entry.body,entry.at,entry.artifacts,job.id)));
  timeline.scrollTop=timeline.scrollHeight;
}
on($('chatResend'),()=>sendJob(chatJobId));
on($('chatStopJob'),async()=>{await call('cancelJob',chatJobId);await refresh();notice('Production stopped.');});
on($('chatClear'),()=>{
  if(!chatJobId)return;
  clearedChats.add(chatJobId);localStorage.setItem('innerflame-cleared-chats',JSON.stringify([...clearedChats]));chatFeedKey='';renderJobChat();
});
on($('chatRemoveJob'),()=>{
  if(!chatJobId)return;
  hiddenChatJobs.add(chatJobId);localStorage.setItem('innerflame-hidden-chat-jobs',JSON.stringify([...hiddenChatJobs]));chatJobId='';chatFeedKey='';chatListKey='';renderJobChat();
});
for(const [id,direction] of [['chatJobsBack',-1],['chatJobsForward',1]])on($(id),()=>
  $('chatJobs').scrollBy({left:direction*Math.max(220,$('chatJobs').clientWidth*.8),behavior:'smooth'}));
const jobStrip=$('chatJobs');
jobStrip.addEventListener('wheel',event=>{
  if(Math.abs(event.deltaY)>Math.abs(event.deltaX)){jobStrip.scrollLeft+=event.deltaY;event.preventDefault();}
},{passive:false});
api.qualityAlert(({text})=>{notice(text);refresh().catch(error=>notice(error.message));});
api.openJobChat(id=>{chatJobId=id;go('jobChat');refresh().catch(error=>notice(error.message));});
function renderJobSelection(){
  const available=state.jobs.filter(job=>job.state==='Waiting for Brahma');
  const availableIds=new Set(available.map(job=>job.id));
  for(const id of selectedJobs)if(!availableIds.has(id))selectedJobs.delete(id);
  const count=selectedJobs.size;
  $('jobToolbar').hidden=available.length===0&&lastDeletedJobs.length===0;
  $('selectAllJobs').disabled=available.length===0;
  $('selectAllJobs').checked=count>0&&count===available.length;
  $('selectAllJobs').indeterminate=count>0&&count<available.length;
  $('jobSelection').textContent=count?count+' selected':'';
  $('copySelectedJobs').disabled=!count;
  $('deleteSelectedJobs').disabled=!count;
  $('undoDeletedJobs').hidden=lastDeletedJobs.length===0;
  for(const checkbox of $('jobList').querySelectorAll('input[data-job-id]'))checkbox.checked=selectedJobs.has(checkbox.dataset.jobId);
}
function renderJobs(){
  const incoming=JSON.stringify(state.jobs);
  if(incoming!==renderedJobs){
    renderedJobs=incoming;
    list('jobList',state.jobs,jobRow,'No Brahma prompts yet.');
  }
  renderJobSelection();
}
function openJobEditor(job){
  editingJob=job;
  const form=$('editJobForm');
  form.elements.category.value=job.category;
  form.elements.brief.value=job.brief;
  form.elements.prompt.value=job.prompt;
  $('editJobError').hidden=true;
  $('editJobDialog').showModal();
  form.elements.brief.focus();
}
async function removeJobs(ids){
  const deleted=await call('deleteJobs',ids);
  if(!deleted)return;
  lastDeletedJobs=deleted;
  for(const id of deleted)selectedJobs.delete(id);
  await refresh();
  notice(deleted.length===1?'Prompt deleted.':deleted.length+' prompts deleted.');
}
function channelRow(channel){
  const row=el('article',null,'row'),copy=el('div',null,'row-copy');
  copy.append(el('strong',channel.name),el('small',channel.handle||channel.id));
  row.append(copy);
  if(state.connection.selected===channel.id)row.append(el('span','Selected','badge live'));
  else row.append(button('Select channel',async()=>{await call('select',channel.id);stats=null;await refresh();await metrics();}));
  row.append(button('Disconnect',async()=>{await call('disconnect',channel.id);stats=null;await refresh();}));
  return row;
}
function categoryNames(video){
  const names=video.categories?.length?video.categories:[video.playlist||'Uncategorized'];
  return [...new Set(names.map(name=>/^motivation(?:al)?$/i.test(name)?'Motivation':name))];
}
function renderPublished(videos,remoteCategories,channel){
  const categories=new Map([['',videos]]);
  for(const name of remoteCategories)categories.set(categoryNames({playlist:name})[0],[]);
  for(const video of videos){
    for(const name of categoryNames(video)){
      if(!categories.has(name))categories.set(name,[]);
      categories.get(name).push(video);
    }
  }
  if(!categories.has(selectedCategory))selectedCategory='';
  $('publishedChannel').textContent=channel?.name||'InnerFlameQuotes local archive';
  $('publishedCategories').replaceChildren(...[...categories].map(([name,items])=>{
    const card=button('',()=>{selectedCategory=name;render();},'category-card');
    card.setAttribute('aria-pressed',String(name===selectedCategory));
    card.append(el('strong',name||'All categories'),el('small',items.length+(items.length===1?' video':' videos')));
    return card;
  }));
  $('publishedCategoryTitle').textContent=selectedCategory||'All published videos';
  list('publishedList',categories.get(selectedCategory),videoRow,'No published videos in this category.');
}
function renderAnalytics(published,metrics){
  const sampled=published.flatMap(video=>{
    const count=metrics?.videos?.[video.videoId]?.views;
    return count==null?[]:[{...video,views:Number(count)}];
  }).filter(video=>Number.isFinite(video.views)).sort((a,b)=>b.views-a.views);
  const best=sampled[0];
  const leaders=best?sampled.filter(video=>video.views===best.views):[];
  $('analyticsStatus').textContent=metrics?.at?'Synced '+new Date(metrics.at).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' · '+(metrics.source||'YouTube Data API'):'Sync your linked Studio channel to load view counts.';
  const cards=[['Views on tracked videos',sampled.length?number(sampled.reduce((sum,video)=>sum+video.views,0)):'—'],['Videos with view counts',sampled.length+' of '+published.length],['Top video views',best?number(best.views):'—']];
  $('analyticsTotals').replaceChildren(...cards.map(([label,value])=>{
    const card=el('article');card.append(el('small',label),el('strong',value));return card;
  }));
  list('analyticsVideos',sampled,video=>{
    const row=el('article',null,'row'), copy=el('div',null,'row-copy');
    copy.append(el('strong',video.title),el('small',[video.playlist,video.publishedDate?'Published '+publishDate(video.publishedDate):null].filter(Boolean).join(' · ')));
    row.append(copy,el('strong',viewLabel(video.views),'analytics-view-count'));return row;
  },'View counts will appear here after a successful sync.');
  const tips=[
    ['Test the opening','Put the main idea or visual payoff in the first second. Compare how many viewers chose to watch and the early retention curve against Shorts of a similar length.'],
    ['Make the title more specific','Put the searchable subject near the start of the title. Match the title and cover to what the viewer sees immediately. Check YouTube Search terms before rewriting.'],
    ['Match the comparison window','Compare each Short over the same time since publication and check the traffic source before changing the title or cover. Views alone cannot tell you which change caused a difference.'],
  ];
  if(best){
    const lead=leaders.length===1?'“'+best.title+'” leads with '+number(best.views)+' views.':leaders.map(video=>'“'+video.title+'”').join(', ')+' share the lead with '+number(best.views)+' views each.';
    tips.unshift(['Test a follow-up to a top video',lead+' Try a new example around the same audience need and compare the Shorts at the same age.']);
  }
  list('analyticsSuggestions',tips,([title,body])=>{
    const card=el('article',null,'panel analytics-tip');card.append(el('h4',title),el('p',body));return card;
  },'');
}
function render(){
  const channel=state.connection.accounts.find(c=>c.id===state.connection.selected);
  const activeId=channel?.id||state.browserChannel?.id;
  const matched=stats?.channelId===activeId?stats:null;
  const local=state.items.filter(x=>x.published&&(!activeId||(x.channelId||'UCRhBEuELkQBfOBhGTPQj46g')===activeId));
  const remoteById=new Map((matched?.remote||[]).map(video=>[video.videoId,video]));
  const published=[...local.map(video=>({...video,categories:remoteById.get(video.videoId)?.categories})),
    ...(matched?.remote||[]).filter(video=>!local.some(item=>item.videoId===video.videoId))].sort((a,b)=>(b.publishedDate||b.updated).localeCompare(a.publishedDate||a.updated));
  const queue=state.items.filter(x=>!x.published);
  $('activeChannel').textContent=channel?.name||state.browserChannel?.name||'Connect to channel';
  const sum=published.map(video=>matched?.videos?.[video.videoId]?.views).filter(value=>value!=null);
  const channelViews=matched?.channel?.viewCount;
  $('totalViewsLabel').textContent=channelViews==null&&sum.length?'Tracked public video views':'Channel views';
  $('totalViews').textContent=number(channelViews??(sum.length?sum.reduce((total,value)=>total+Number(value),0):null));
  $('totalPublished').textContent=number(published.length);
  $('totalQueue').textContent=number(queue.length);
  $('totalJobs').textContent=number(state.jobs.length);
  $('queueCount').textContent=queue.length||'';
  $('oauthState').textContent=state.connection.configured?'Desktop client added':'Client required';
  $('connect').disabled=syncing;
  $('connect').textContent=state.connection.configured?'Connect with Google':'Set up Google connection';
  $('browserAccount').textContent=state.browserChannel?'Studio: '+state.browserChannel.name:'No Studio channel linked';
  $('sync').disabled=syncing;
  $('syncStudioViews').disabled=syncing;
  list('recent',published.slice(0,4),videoRow,'Published Shorts will appear here.');
  renderPublished(published,matched?.categories||[],channel||state.browserChannel);
  renderAnalytics(published,matched);
  list('queueList',queue,readyRow,'No work is ready yet. Start a production job or add a compiled video and its Markdown to the YouTube folder.');
  renderVideoSelection();
  renderJobs();
  if(page==='jobChat')renderJobChat();
  list('channels',state.connection.accounts,channelRow,'No authorized YouTube channels.');
}
async function refresh(){
  state=await call('snapshot');
  if(state.metrics?.at&&(!stats||state.metrics.at>=stats.at))stats=state.metrics;
  render();
}
async function metrics(useBrowser=false){
  if(syncing)return;
  syncing=true;render();
  try{stats=await call(useBrowser?'studioViews':'metrics');render();return stats;}
  finally{syncing=false;render();}
}
document.querySelectorAll('[data-page],[data-go]').forEach(b=>on(b,()=>go(b.dataset.page||b.dataset.go)));
$('selectAllJobs').onchange=event=>{
  selectedJobs.clear();
  if(event.currentTarget.checked)for(const job of state.jobs)if(job.state==='Waiting for Brahma')selectedJobs.add(job.id);
  renderJobSelection();
};
on($('copySelectedJobs'),async()=>{
  const count=await call('copyJobs',[...selectedJobs]);
  notice(count===1?'Brahma prompt copied.':count+' Brahma prompts copied.');
});
on($('deleteSelectedJobs'),()=>removeJobs([...selectedJobs]));
on($('undoDeletedJobs'),async()=>{
  await call('restoreJobs',lastDeletedJobs);
  lastDeletedJobs=[];
  await refresh();
  notice('Deleted prompts restored.');
});
on($('closeJobEditor'),()=>$('editJobDialog').close());
on($('cancelJobEditor'),()=>$('editJobDialog').close());
$('editJobForm').onsubmit=async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const submit=form.querySelector('button[type=submit]');
  submit.disabled=true;
  $('editJobError').hidden=true;
  try{
    await call('updateJob',editingJob.id,form.elements.category.value,form.elements.brief.value,form.elements.prompt.value,editingJob.revision||editingJob.created);
    $('editJobDialog').close();
    await refresh();
    notice('Brahma prompt updated.');
  }catch(error){
    $('editJobError').textContent=error.message;
    $('editJobError').hidden=false;
  }finally{submit.disabled=false;}
};
on($('channelButton'),()=>go('connection'));
on($('refreshQueue'),refresh);
$('selectAllVideos').onchange=event=>{
  selectedVideos.clear();
  if(event.currentTarget.checked)for(const item of state.items)if(!item.published&&!working.has(item.id))selectedVideos.add(item.id);
  renderVideoSelection();
};
on($('deleteSelectedVideos'),async()=>{
  const deleted=await call('discardVideos',[...selectedVideos]);
  if(!deleted)return;
  removedVideos=deleted;
  for(const id of deleted)selectedVideos.delete(id);
  await refresh();notice(deleted.length+' removed from Ready to publish.');
});
on($('undoDeletedVideos'),async()=>{
  await call('restoreVideos',removedVideos);removedVideos=[];await refresh();notice('Ready videos restored.');
});
on($('publishSelectedVideos'),async()=>{
  const ids=[...selectedVideos];
  if(state.browserChannel){
    browserBatch=ids;
    await nextBrowserBatch();
    return;
  }
  for(const id of ids)working.set(id,'Queued for publishing');
  render();
  try{
    const results=await call('publishBatch',ids,state.connection.selected);
    if(!results)return;
    const failed=results.filter(result=>result.error);
    for(const result of results)if(!result.error)selectedVideos.delete(result.id);
    notice((results.length-failed.length)+' public on YouTube.'+(failed.length?' '+failed.length+' still in queue. '+failed[0].title+' · '+failed[0].error:''));
  }finally{for(const id of ids)working.delete(id);await refresh();}
});
on($('studioNextUpload'),nextBrowserBatch);
on($('sync'),async()=>{
  if(!state.connection.selected&&!state.browserChannel){go('connection');return;}
  await metrics(!state.connection.selected);notice('YouTube views synced.');
});
on($('syncStudioViews'),async()=>{
  if(!state.browserChannel){go('studio');notice('Link your channel in Studio Browser to sync its views.');return;}
  const result=await metrics(true);
  if(result)notice(Object.keys(result.videos).length+' video view counts synced from Studio.');
});
async function refreshSkills(){
  const skills=await call('listSkills');
  list('skillList',skills,skill=>{
    const row=el('article',null,'row skill-row');
    const info=el('div',null,'row-copy');
    info.append(el('strong',skill.name),el('small',skill.description));
    const actions=el('div',null,'row-action');
    const status=skill.pending?(skill.installed?'Update ready':'Ready to deploy'):'Installed';
    actions.append(el('span',status,skill.pending?'badge':'badge live'));
    if(skill.pending){
      const deploy=button(skill.installed?'Deploy update':'Deploy',()=>skillAction(async()=>{
        const result=await call('deploySkill',skill.name);
        return result.name+' '+(result.updating?'updated':'deployed')+'. Reopen Brahma Evo to load the latest version.';
      }),'primary');
      actions.append(deploy);
    }
    row.append(info,actions);
    return row;
  },'Upload your first Brahma Evo skill.');
}
let changingSkills=false;
async function skillAction(action){
  if(changingSkills)return;
  changingSkills=true;
  const controls=[...$('skills').querySelectorAll('button')];
  for(const control of controls)control.disabled=true;
  try{
    const message=await action();
    if(message){
      $('skillMessage').textContent=message;
      await refreshSkills();
    }
  }finally{
    for(const control of controls)control.disabled=false;
    changingSkills=false;
  }
}
function uploadSkill(mode){
  return skillAction(async()=>{
    const uploaded=await call('uploadSkill',mode);
    return uploaded?uploaded.name+' uploaded. Deploy it from the skill list to make it available to Brahma Evo.':null;
  });
}
on($('uploadSkill'),()=>uploadSkill('file'));
on($('uploadSkillFolder'),()=>uploadSkill('folder'));
on($('deploySkills'),()=>skillAction(async()=>{
  const count=await call('deploySkills');
  return count+' bundled skills updated. Reopen Brahma Evo to load the latest instructions.';
}));
on($('connectBrahma'),()=>skillAction(async()=>{
  $('brahmaConnection').textContent='Checking the local MCP connection…';
  try{$('brahmaConnection').textContent=await call('connectBrahma');}
  catch(error){$('brahmaConnection').textContent=error.message;throw error;}
  return null;
}));
on($('import'),async()=>{await call('credentials');stats=null;await refresh();});
on($('connect'),async()=>{
  if(!state.connection.configured){
    notice('Select the Google Desktop OAuth client JSON. Use Google Cloud Credentials to create one.');
    await call('credentials');await refresh();
    if(!state.connection.configured)return;
  }
  syncing=true;render();
  try{await call('connect');await refresh();}
  finally{syncing=false;render();}
  await metrics();
});
function browserBounds(){
  if(page!=='studio')return;
  const {x,y,width,height}=$('studioViewport').getBoundingClientRect();
  return call('browserLayout',{x,y,width,height});
}
new ResizeObserver(()=>browserBounds()?.catch(()=>{})).observe($('studioViewport'));
window.addEventListener('resize',()=>browserBounds()?.catch(()=>{}));
api.browserOpen(()=>go('studio'));
api.browserPublished(message=>{notice(message);refresh().catch(()=>{});});
api.browserState(info=>{
  $('studioAddress').textContent=info.url||'studio.youtube.com';
  $('studioLink').disabled=!info.channel||!!info.loading;
  $('studioMessage').textContent=info.error||(info.loading?'Loading Studio…':info.channel?
    'Review the signed-in channel, then choose Link this channel.':
    'Sign in, select your YouTube channel, then choose Link this channel.');
  $('studioPlaceholder').hidden=!!info.visible;
  $('studioPlaceholderTitle').textContent=info.error?'Unable to load YouTube Studio':'Opening YouTube Studio';
  $('studioPlaceholderText').textContent=info.error||'The sign-in or channel dashboard will appear here.';
});
on($('browser2'),()=>go('studio'));
on($('studioBack'),()=>call('browserAction','back'));
on($('studioHome'),()=>call('browserAction','home'));
on($('studioReload'),()=>call('browserAction','reload'));
on($('studioRetry'),()=>call('browserAction','home'));
on($('studioSystem'),()=>call('browserAction','system'));
on($('studioSignIn'),()=>call('browserAction','signin'));
on($('studioLink'),async()=>{
  const channel=await call('browserChannel');
  await refresh();go('connection');
  notice('Linked '+channel.name+' for Studio browsing.');
});
on($('cloudConsole'),()=>call('cloudConsole'));
on($('files'),()=>call('folder'));
on($('closePreview'),()=> $('preview').close());
$('preview').onclose=()=>{$('media').pause();$('media').removeAttribute('src');};
$('jobForm').onsubmit=async event=>{
  event.preventDefault();
  const value=new FormData(event.currentTarget);
  const submit=event.currentTarget.querySelector('button[type=submit]');
  submit.disabled=true;
  try{
    const job=await call('job',value.get('category'),value.get('brief'),Number(value.get('durationSeconds')));
    $('jobForm').reset();await refresh();
    await sendJob(job.id);
  }catch(error){notice(error.message);}
  finally{submit.disabled=false;}
};
api.phase(({id,status})=>{working.set(id,status);render();});
let activeSettings, lastProvider;
function options(id,models,chosen){
  const menu=$(id);
  menu.replaceChildren(...(models.length?models.map(model=>new Option(model.name,model.id)):[new Option('No models available','')]));
  if(models.some(model=>model.id===chosen))menu.value=chosen;
}
async function refreshLLM(preferred){
  const provider=$('llmProvider').value;
  lastProvider=provider;
  $('llmStatus').textContent='Checking local models…';
  try {
    const available=await call('llmModels',provider);
    if(lastProvider!==provider)return;
    options('llmModel',available,typeof preferred==='string'?preferred:'');
    $('llmStatus').textContent=available.length?available.length+' models available.':'Load a chat model in the selected server.';
  }catch(error){
    if(lastProvider!==provider)return;
    options('llmModel',typeof preferred==='string'&&preferred?[{id:preferred,name:preferred}]:[],'');
    $('llmStatus').textContent=error.message;
  }
}
async function refreshSentinel(){
  $('sentinelStatus').textContent='Checking installed checkpoints…';
  const selectedImage=$('imageModel').value||activeSettings.imageModel;
  const selectedVideo=$('videoModel').value||activeSettings.videoModel;
  try {
    const catalog=await call('sentinelModels');
    options('imageModel',catalog.image,selectedImage);
    options('videoModel',catalog.video.map(model=>({...model,name:model.name+' · '+model.family})),selectedVideo);
    $('sentinelStatus').textContent=catalog.image.length+' installed image models and '+catalog.video.length+' installed video models.';
  }catch(error){$('sentinelStatus').textContent=error.message;}
}
async function openSettings(){
  if(activeSettings&&$('llmModel').children.length)return;
  activeSettings=await call('settings');
  $('llmProvider').value=activeSettings.provider;
  $('sceneMode').value=activeSettings.mode;
  $('sentinelSettings').hidden=activeSettings.mode!=='sentinel';
  await Promise.all([refreshLLM(activeSettings.model),refreshSentinel()]);
}
$('llmProvider').onchange=()=>refreshLLM();
$('sceneMode').onchange=()=>{const enabled=$('sceneMode').value==='sentinel';$('sentinelSettings').hidden=!enabled;if(enabled&&!$('videoModel').children.length)refreshSentinel();};
on($('refreshLLM'),()=>refreshLLM($('llmModel').value));
on($('refreshSentinel'),refreshSentinel);
$('brandingSelect').onchange=()=>applyBranding($('brandingSelect').value);
$('settingsForm').onsubmit=async event=>{
  event.preventDefault();
  try{
    activeSettings=await call('saveSettings',{provider:$('llmProvider').value,model:$('llmModel').value,mode:$('sceneMode').value,
      imageModel:$('imageModel').value||activeSettings.imageModel,videoModel:$('videoModel').value||activeSettings.videoModel});
    $('briefSource').textContent=activeSettings.model;notice('Production settings saved.');
  }catch(error){notice(error.message);}
};
on($('generateBrief'),async()=>{
  const button=$('generateBrief'), note=$('briefSource'), field=$('creativeBrief');
  const category=$('jobForm').elements.category.value, duration=Number($('durationSeconds').value), before=field.value;
  button.disabled=true;note.textContent='Generating locally…';
  try{
    const brief=await call('creativeBrief',category,duration);
    if(field.value!==before||$('jobForm').elements.category.value!==category||Number($('durationSeconds').value)!==duration){notice('The category, runtime or brief changed while generating. Generate again to use the current selection.');return;}
    field.value=brief;
    const selected=await call('settings');
    note.textContent=selected.model; field.focus();
  }catch(error){note.textContent='Generation incomplete';throw error;}
  finally{button.disabled=false;}
});
applyBranding(localStorage.getItem('studio-brand')||'bringideas');
call('settings').then(settings=>{$('briefSource').textContent=settings.model;}).catch(()=>{});
refresh().then(()=>state.connection.selected?metrics():null).catch(error=>notice(error.message));
refreshResources().catch(()=>{});
setInterval(()=>refreshResources().catch(()=>{}),12000);
setInterval(()=>refresh().catch(()=>{}),6000);
