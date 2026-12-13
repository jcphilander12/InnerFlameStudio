const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(process.env.IFQ_PROJECT || path.join(__dirname, '..', 'output', 'InnerFlameQuotes'));
const jobs = path.join(root, 'Studio Jobs');
const queue = path.join(root, 'YouTube');
const archive = path.join(root, 'Youtube Done Published to Youtube');
const discardedFile=path.join(jobs,'discarded-releases.json');
const categories = ['Mindset', 'Motivation', 'Wisdom', 'Focus', 'Growth'];
const productionStages=['Planning','Generating visuals','Generating music','Recording narration','Editing','Reviewing'];
for (const folder of [jobs, queue, archive]) fs.mkdirSync(folder, {recursive:true});
const read = (file, fallback = null) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : fallback;
function write(file,data) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  fs.writeFileSync(tmp,JSON.stringify(data,null,2));
  fs.renameSync(tmp,file);
}
function inside(folder,file) {
  const relative = path.relative(folder,file);
  return relative !== '..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative);
}
function jobPath(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid job ID.');
  return path.join(jobs,id);
}
function jobPrompt(job) {
  const base=job.customPrompt || "Use the innerflamequotes-production skill and service files returned by the Brahma Studio MCP. Claim job " + job.id +
    " and apply its brief. Update the Job Tracker with studio_job_progress as each stage starts. Generate background music in ACE-Step UI.";
  return base+"\nMandatory output: honor the selected runtime of "+(job.preferences?.durationSeconds||60)+" seconds (overall video must be 30–120 seconds). Produce one complete vertical MP4 that combines the narrated story with exactly seven original 10–22 word quotes as narrated, readable quote cards. Save the branded cover.jpg, original-quotes.txt and metadata.json alongside video.mp4. Include category tags and link the latest published video in this category in the description when supplied. Call studio_finish to place the complete video and thumbnail in Ready to publish for owner review.";
}
function validateBrief(category,brief) {
  if (!categories.includes(category) || typeof brief !== 'string' || !brief.trim() || brief.length > 5000) throw Error('Choose a category and enter a brief of up to 5,000 characters.');
}
function newJob(category,brief,preferences={mode:"skill"}) {
  validateBrief(category,brief);
  const durationSeconds=Number(preferences.durationSeconds??60);
  if(!Number.isInteger(durationSeconds)||durationSeconds<30||durationSeconds>120)throw Error('Choose a complete video length from 30 to 120 seconds.');
  preferences={...preferences,durationSeconds};
  const id = crypto.randomUUID(), folder = jobPath(id);
  fs.mkdirSync(folder);
  const job = {id,category,brief:brief.trim(),preferences,created:new Date().toISOString()};
  write(path.join(folder,'job.json'),job);
  return {...job,prompt:jobPrompt(job)};
}
function listJobs() {
  return fs.readdirSync(jobs,{withFileTypes:true}).filter(x=>x.isDirectory() && /^[a-f0-9-]{36}$/.test(x.name)).flatMap(({name})=>{
    const folder=jobPath(name), job=read(path.join(folder,'job.json'));
    if (!job || fs.existsSync(path.join(folder,'deleted.json'))) return [];
    const result=read(path.join(folder,'ready.json'));
    const progress=read(path.join(folder,'progress.json'));
    const receipt=read(path.join(folder,'receipt.json'));
    const delivery=read(path.join(folder,'delivery.json'));
    const qa=read(path.join(folder,'qa.json'));
    if(delivery)delivery.awaiting=delivery.status==='submitted'&&Date.now()-Date.parse(delivery.at)<45000;
    return [{...job,prompt:jobPrompt(job),state:result?'Ready':progress?.stage==='Failed'?'Needs attention':fs.existsSync(path.join(folder,'claimed'))?'In production':'Waiting for Brahma',result,progress,delivery,receipt,qa}];
  }).sort((a,b)=>b.created.localeCompare(a.created));
}
function withJobLocks(ids,action) {
  const acquired=[];
  try {
    const folders=[...new Set(ids)].sort().map(id=>[id,jobPath(id)]);
    for (const [,folder] of folders) {
      if(!fs.existsSync(folder))throw Error('A selected production job no longer exists.');
      const lock=path.join(folder,'editing');
      try{fs.mkdirSync(lock);}catch(error){if(error.code==='EEXIST')throw Error('A selected job is changing. Try again.');throw error;}
      acquired.push(lock);
    }
    return action(folders);
  }finally{for(const lock of acquired)fs.rmdirSync(lock);}
}
function editableJob(folder) {
  const job=read(path.join(folder,'job.json'));
  if(!job||fs.existsSync(path.join(folder,'deleted.json')))throw Error('A selected prompt is no longer available.');
  if(fs.existsSync(path.join(folder,'ready.json')))throw Error('Ready videos cannot be deleted from the prompt list.');
  if(fs.existsSync(path.join(folder,'claimed'))){
    if(!fs.existsSync(path.join(folder,'cancelled.json'))&&read(path.join(folder,'progress.json'))?.stage!=='Failed')throw Error('Stop an active job before deleting it.');
  }
  return job;
}
function updateJob(id,category,brief,prompt,expected) {
  validateBrief(category,brief);
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>5000)throw Error('Enter a Brahma prompt of up to 5,000 characters.');
  return withJobLocks([id],()=>{
    const folder=jobPath(id);
    const job=editableJob(folder);
    if((job.revision||job.created)!==expected)throw Error('This prompt was updated elsewhere. Reopen Edit to see the latest version.');
    job.category=category;
    job.brief=brief.trim();
    job.customPrompt=prompt.trim();
    job.revision=crypto.randomUUID();
    write(path.join(folder,'job.json'),job);
    const delivery=path.join(folder,'delivery.json');
    if(fs.existsSync(delivery))fs.unlinkSync(delivery);
    return {...job,prompt:jobPrompt(job)};
  });
}
function deleteJobs(ids) {
  if(!Array.isArray(ids)||!ids.length)throw Error('Select one or more prompts.');
  return withJobLocks(ids,folders=>{
    for(const [,folder] of folders)editableJob(folder);
    const deleted=[];
    try{
      for(const [id,folder] of folders){
        write(path.join(folder,'deleted.json'),{at:new Date().toISOString()});
        deleted.push(id);
      }
      return deleted;
    }catch(error){
      for(const id of deleted)fs.unlinkSync(path.join(jobPath(id),'deleted.json'));
      throw error;
    }
  });
}
function restoreJobs(ids) {
  if(!Array.isArray(ids)||!ids.length)throw Error('There are no prompts to restore.');
  return withJobLocks(ids,folders=>{
    for(const [,folder] of folders){const marker=path.join(folder,'deleted.json');if(fs.existsSync(marker))fs.unlinkSync(marker);}
  });
}
function prepareFailedJobRetry(id,imageModel='qwen_image_21_7B') {
  if(typeof imageModel!=='string'||!imageModel||imageModel.length>200)throw Error('Choose an installed SENTINEL image model.');
  return withJobLocks([id],()=>{
    const folder=jobPath(id),job=read(path.join(folder,'job.json'));
    if(!job||fs.existsSync(path.join(folder,'deleted.json'))||fs.existsSync(path.join(folder,'ready.json')))throw Error('This production job is unavailable.');
    if(read(path.join(folder,'progress.json'))?.stage!=='Failed')throw Error('Only a failed production job can be regenerated.');
    job.preferences={...job.preferences,imageModel};
    write(path.join(folder,'job.json'),job);
    const progress=read(path.join(folder,'progress.json'));
    const previousStage=[...(progress?.history||[])].reverse().find(item=>item.stage!=='Failed')?.stage;
    if(previousStage==='Generating visuals'){
      const sceneAsset=/^(?:fix-[a-f0-9]+-)?scene-\d{2}(?:-(?:source|writing))?\.(?:png|jpe?g|webp|mp4)(?:\.submission\.json)?$/i;
      for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
        if(entry.isFile()&&sceneAsset.test(entry.name))fs.unlinkSync(path.join(folder,entry.name));
      }
    }
    const cancelled=path.join(folder,'cancelled.json');
    if(fs.existsSync(cancelled))fs.unlinkSync(cancelled);
    return {...job,prompt:jobPrompt(job)};
  });
}
function claim(id) {
  const folder=jobPath(id);
  const job=withJobLocks([id],()=>{
    const record=read(path.join(folder,'job.json'));
    if(!record||['deleted.json','ready.json'].some(name=>fs.existsSync(path.join(folder,name))))throw Error('This job is unavailable.');
    const claimed=path.join(folder,'claimed');
    if(!fs.existsSync(claimed))fs.mkdirSync(claimed);
    const receipt=path.join(folder,'receipt.json');
    if(!fs.existsSync(receipt))write(receipt,{at:new Date().toISOString()});
    const progressFile=path.join(folder,'progress.json');
    const previous=read(progressFile);
    if(!previous||previous.stage==='Failed')saveProgress(progressFile,previous,'Planning',previous?'Brahma resumed this production.':'Brahma claimed the brief.');
    return record;
  });
  const kit=path.join(root,'Brahma Skills');
  const skills=Object.fromEntries(['innerflamequotes-production','innerflamequotes-youtube-publish'].map(name=>[name,path.join(kit,name,'SKILL.md')]));
  const prior = entries().map(x=>x.title);
  const playlist=job.category==='Motivation'?'Motivational':job.category;
  const relatedVideos=entries().filter(x=>x.published&&x.videoId&&x.playlist===playlist).slice(0,1).map(x=>({title:x.title,url:'https://www.youtube.com/watch?v='+x.videoId}));
  return {...job,prompt:jobPrompt(job),folder,project:root,skills,prior,relatedVideos,renderer:path.join(__dirname,"render.py"),contract:{
    files:['video.mp4','cover.jpg','original-quotes.txt','metadata.json'],
    thumbnail:'Create a dedicated branded JPEG cover for this video. Use a readable vertical design for Shorts and include it in the opener. The owner reviews the JPEG with the video before starting an upload.',
    metadata:{title:'up to 100 characters',description:'up to 5000 bytes',tags:['individual tags'],playlist:job.category==='Motivation'?'Motivational':job.category,madeForKids:false,containsSyntheticMedia:true},
    rendering:'1080x1920, H.264 video, AAC speech and ACE-Step music. One 30–120 second complete MP4 with the explainer, seven original 10–22 word narrated quote cards, timing-tested captions, and the cover at the front.',
    scenes:job.preferences?.mode==='sentinel'?{
      provider:'SENTINEL',baseUrl:job.preferences.sentinel,imageModel:job.preferences.imageModel,videoModel:job.preferences.videoModel,
      skill:'C:/pinokio/api/SENTINEL.git/.pinokio-skill/SKILL.md',
      instruction:'Generate scene stills with the selected image model. Animate each still with the selected video model and its supported reference workflow. Use exact model IDs and keep the per-scene source files. Pass the generated source clip as each scene video in render.json. If either model fails, report the failed scene instead of silently substituting.'
    }:{provider:'InnerFlameQuotes production skill',instruction:'Follow the default still-image production skill; animate with the existing local editor unless the brief requests SENTINEL.'},
    progress:{tool:'mcp_innerflame_studio_job_progress',stages:productionStages,instruction:'Report each new stage and a concise status note. Set Failed with the specific blocker if work cannot continue.'},
    music:{provider:'ACE-Step UI',url:'http://127.0.0.1:42004',instruction:'Generate a new instrumental for this job with studio_music_start and studio_music_status. InnerFlame Studio opens ACE-Step UI on demand and closes it after the track is saved and no production is using it. Do not start a second ACE-Step instance.'},
    return:'Call studio_finish when video.mp4, cover.jpg, and metadata.json are complete. The finished video goes to Ready to publish for the owner.'
  }};
}
function markDelivered(id,status,message=''){
  return withJobLocks([id],()=>{
    const folder=jobPath(id);
    if(!fs.existsSync(path.join(folder,'job.json'))||['deleted.json','ready.json'].some(name=>fs.existsSync(path.join(folder,name))))throw Error('This prompt is no longer available.');
    const file=path.join(folder,'delivery.json');
    const update={at:new Date().toISOString(),attempts:(read(file)?.attempts||0)+1,status,message};
    write(file,update);
    return update;
  });
}
function cancelJob(id,reason='Stopped by the owner.'){
  const folder=jobPath(id);
  if(!fs.existsSync(path.join(folder,'claimed'))||fs.existsSync(path.join(folder,'ready.json')))throw Error('Only an active, unfinished job can be stopped.');
  write(path.join(folder,'cancelled.json'),{at:new Date().toISOString(),reason});
  const progress=read(path.join(folder,'progress.json'));
  saveProgress(path.join(folder,'progress.json'),progress,'Failed',reason);
  return {id,cancelled:true};
}
function isCancelled(id){return fs.existsSync(path.join(jobPath(id),'cancelled.json'));}
function progressEntry(stage,note){
  const index=productionStages.indexOf(stage);
  return {stage,note,step:index+1,total:productionStages.length,at:new Date().toISOString()};
}
function saveProgress(file,previous,stage,note,artifacts=[]){
  const entry={...progressEntry(stage,note),artifacts};
  const history=previous?.history|| (previous?[previous]:[]);
  if(previous?.stage===stage&&previous.note===note&&JSON.stringify(previous.artifacts||[])===JSON.stringify(artifacts))return previous;
  const updated={...entry,history:[...history,entry]};
  write(file,updated);
  return updated;
}
function resolveJobMedia(folder,relative){
  if(typeof relative!=='string'||!relative||path.isAbsolute(relative))throw Error('Use a media path relative to the job folder.');
  const candidate=path.resolve(folder,relative);
  if(!inside(folder,candidate)||!fs.existsSync(candidate))throw Error('Job media must exist in its assigned folder.');
  const file=fs.realpathSync(candidate);
  if(!inside(fs.realpathSync(folder),file)||!fs.statSync(file).isFile())throw Error('Job media must exist in its assigned folder.');
  const ext=path.extname(file).toLowerCase();
  const kind=['.mp4','.webm'].includes(ext)?'video':['.png','.jpg','.jpeg','.webp'].includes(ext)?'image':null;
  if(!kind)throw Error('Use a JPG, PNG, WebP, MP4 or WebM preview.');
  return {file,kind,path:path.relative(folder,candidate).split(path.sep).join('/')};
}
function jobMedia(id,relative){
  const folder=jobPath(id), progress=read(path.join(folder,'progress.json'));
  if(fs.existsSync(path.join(folder,'deleted.json'))||!progress?.history?.some(entry=>entry.artifacts?.some(asset=>asset.path===relative)))return null;
  return resolveJobMedia(folder,relative).file;
}
function jobProgress(id,stage,note='',artifacts=[]){
  if(![...productionStages,'Failed'].includes(stage)||typeof note!=='string'||note.length>600||!Array.isArray(artifacts))throw Error('Choose a production stage and a status note of up to 600 characters.');
  return withJobLocks([id],()=>{
    const folder=jobPath(id);
    if(!fs.existsSync(path.join(folder,'claimed'))||['deleted.json','ready.json'].some(name=>fs.existsSync(path.join(folder,name))))throw Error('Claim an unfinished production job first.');
    const file=path.join(folder,'progress.json');
    const previews=artifacts.map(relative=>{
      const {kind,path:previewPath}=resolveJobMedia(folder,relative);
      return {kind,path:previewPath};
    });
    return saveProgress(file,read(file),stage,note.trim(),previews);
  });
}
function checkedFile(folder, name) {
  const file=path.join(folder,name);
  if (!fs.existsSync(file) || !inside(folder,fs.realpathSync(file)) || !fs.statSync(file).isFile()) throw Error('Missing job artifact: '+name);
  return file;
}
function validateCover(file){
  const result=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name,width,height','-of','json',file],{windowsHide:true,encoding:'utf8',timeout:10000});
  const image=result.status===0?JSON.parse(result.stdout).streams?.[0]:null;
  if(image?.codec_name!=='mjpeg'||!image.width||!image.height)throw Error('Provide a valid JPEG thumbnail as cover.jpg.');
}
function mediaHash(file){
  const handle=fs.openSync(file,'r');
  try{
    const hash=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024);
    let length;
    while((length=fs.readSync(handle,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,length));
    return hash.digest('hex');
  }finally{fs.closeSync(handle);}
}
function validate(meta) {
  const fields=[['title',100],['description',5000],['playlist',150]];
  for (const [key,max] of fields) {
    if (typeof meta[key]!=='string' || !meta[key].trim() || (key==='description'?Buffer.byteLength(meta[key]):meta[key].length)>max) throw Error('Invalid '+key+'.');
  }
  if (!Array.isArray(meta.tags) || !meta.tags.length || meta.tags.some(t=>typeof t!=='string'||!t.trim()) || meta.tags.join(', ').length>470) throw Error('Provide usable YouTube tags (up to 470 characters combined).');
  if (typeof meta.madeForKids!=='boolean' || typeof meta.containsSyntheticMedia!=='boolean') throw Error('Explicit audience and AI disclosure are required.');
  return meta;
}
function finish(id) {
  const folder=jobPath(id), job=read(path.join(folder,'job.json'));
  if (!job || !fs.existsSync(path.join(folder,'claimed'))) throw Error('Claim this job first.');
  const record=path.join(folder,'ready.json');
  if(fs.existsSync(record)) return read(record);
  const lock=path.join(folder,'finishing');
  try { fs.mkdirSync(lock); } catch { throw Error('This job is being staged.'); }
  try {
    const video=checkedFile(folder,'video.mp4'), cover=checkedFile(folder,'cover.jpg');
    const quoteLines=fs.readFileSync(checkedFile(folder,'original-quotes.txt'),'utf8').trim().split(/\r?\n/);
    if(quoteLines.length!==7||quoteLines.some((line,index)=>{
      const match=line.match(new RegExp('^'+(index+1)+'\\.\\s+(.+)$'));
      return !match||match[1].trim().split(/\s+/u).length<10||match[1].trim().split(/\s+/u).length>22;
    }))throw Error('Ready videos must include exactly seven original quotes of 10–22 words each.');
    validateCover(cover);
    const meta=validate(read(checkedFile(folder,'metadata.json')));
    const check=spawnSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',video],{windowsHide:true,encoding:'utf8',timeout:20000});
    if(check.status!==0) throw Error('FFprobe could not validate the MP4.');
    const s=JSON.parse(check.stdout).streams, picture=s.find(x=>x.codec_type==='video');
    if(picture?.width!==1080||picture.height!==1920||picture.codec_name!=='h264'||!s.some(x=>x.codec_type==='audio'&&x.codec_name==='aac')) throw Error('Expected a 1080×1920 H.264 MP4 with AAC audio.');
    const duration=Number(JSON.parse(check.stdout).format?.duration);
    if(!Number.isFinite(duration)||duration<30||duration>120)throw Error('Ready videos must be between 30 and 120 seconds long.');
    const stem='InnerFlameQuotes-'+job.category+'-'+meta.title.split('|')[0].replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,65)+'-'+id.slice(0,8);
    const coverFolder=path.join(root,job.category==='Motivation'?'Motivational':job.category,'YouTube Covers');
    fs.mkdirSync(coverFolder,{recursive:true});
    const coverPath=path.join(coverFolder,stem+'.jpg'), file=path.join(queue,stem+'.mp4');
    fs.copyFileSync(cover,coverPath);
    const link=path.relative(queue,coverPath).replaceAll('\\','/').split('/').map(encodeURIComponent).join('/');
    const md='# YouTube upload metadata\n\n## Title\n\n'+meta.title+'\n\n## Meta description\n\n'+meta.description+'\n\n## Tags\n\n'+meta.tags.join(', ')+'\n\n## Playlist\n\n'+meta.playlist+'\n\n## Thumbnail\n\n[Cover]('+link+')\n\n## Studio settings\n\n- Audience: '+(meta.madeForKids?'Made for kids':'General audience')+'\n- AI use: '+(meta.containsSyntheticMedia?'Yes':'No')+'\n- Visibility: Public\n';
    const temp=file+'.rendering';
    fs.writeFileSync(path.join(queue,stem+'.md'),md);
    fs.copyFileSync(video,temp);
    fs.renameSync(temp,file);
    const result={stem,title:meta.title};
    write(record,result);
    return result;
  } finally { fs.rmdirSync(lock); }
}
function sections(markdown) {
  return Object.fromEntries([...markdown.matchAll(/^## ([^\r\n]+)\r?\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)].map(x=>[x[1],x[2].trim()]));
}
function entries() {
  const discarded=new Set(read(discardedFile,[]));
  return [queue,archive].flatMap(folder=>fs.readdirSync(folder,{withFileTypes:true}).filter(ent=>ent.isFile() && ent.name.endsWith('.mp4')&&(folder!==queue||!discarded.has(ent.name.slice(0,-4)))).map(ent=>{
    const stem=ent.name.slice(0,-4), file=path.join(folder,ent.name), md=path.join(folder,stem+'.md');
    const data=sections(fs.existsSync(md)?fs.readFileSync(md,'utf8'):'');
    const thumb=data.Thumbnail?.match(/\]\(([^)]+)\)/)?.[1];
    let cover;
    if (thumb) {
      try {
        const p=path.resolve(folder,decodeURIComponent(thumb));
        if (inside(root,p)&&fs.existsSync(p)&&inside(root,fs.realpathSync(p))) cover=p;
      } catch {}
    }
    const videoId=data.Publication?.match(/(?:shorts\/|v=)([A-Za-z0-9_-]{11})/)?.[1];
    const publishedDate=data.Publication?.match(/Published:\s*(\d{4}-\d{2}-\d{2})/)?.[1];
    const channelId=data.Publication?.match(/Channel ID:\s*(UC[A-Za-z0-9_-]{22})/)?.[1];
    return {id:stem,title:data.Title||stem,description:data['Meta description']||'',tags:(data.Tags||'').split(',').map(x=>x.trim()).filter(Boolean),
      playlist:data.Playlist||'',madeForKids:/(?:Audience: Made for kids|Audience: Yes)/i.test(data['Studio settings']||''),
      audienceSet:/Audience:\s*(?:General audience|Made for kids|Yes)/i.test(data['Studio settings']||''),
      containsSyntheticMedia:/AI use:\s*Yes/i.test(data['Studio settings']||''),aiSet:/AI use:\s*(?:Yes|No)/i.test(data['Studio settings']||''),
      published:folder===archive,videoId,publishedDate,channelId,cover,file,md,updated:fs.statSync(file).mtime.toISOString()};
  })).sort((a,b)=>b.updated.localeCompare(a.updated));
}
function queuedItems(ids){
  if(!Array.isArray(ids)||!ids.length)throw Error('Select one or more ready videos.');
  const wanted=new Set(ids);
  const selected=entries().filter(item=>!item.published&&wanted.has(item.id));
  if(selected.length!==wanted.size)throw Error('One or more selected videos are no longer in the ready queue.');
  return selected;
}
function discardVideos(ids){
  const selected=queuedItems(ids).map(item=>item.id);
  write(discardedFile,[...new Set([...read(discardedFile,[]),...selected])]);
  return selected;
}
function restoreVideos(ids){
  const selected=new Set(ids);
  write(discardedFile,read(discardedFile,[]).filter(id=>!selected.has(id)));
}
function published(item, videoId,channelId) {
  if (!/^[\w-]{11}$/.test(videoId)) throw Error('Invalid YouTube video ID.');
  const dest=path.join(archive,item.id+'.mp4'), md=path.join(archive,item.id+'.md');
  if(fs.existsSync(dest)) throw Error('A file with this name is already in the published archive.');
  const before=fs.readFileSync(item.md,'utf8').trimEnd();
  const stamp=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  fs.writeFileSync(md,before+'\n\n## Publication\n\n- Status: Public\n- Published: '+stamp+(channelId?'\n- Channel ID: '+channelId:'')+'\n- URL: https://www.youtube.com/shorts/'+videoId+'\n');
  fs.renameSync(item.file,dest);
  fs.unlinkSync(item.md);
}
module.exports={root,jobs,queue,archive,read,write,newJob,listJobs,updateJob,deleteJobs,restoreJobs,prepareFailedJobRetry,claim,jobProgress,jobMedia,markDelivered,cancelJob,isCancelled,finish,entries,queuedItems,discardVideos,restoreVideos,validate,validateCover,published,categories,sections};
