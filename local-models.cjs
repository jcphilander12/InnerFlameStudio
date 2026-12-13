const path=require('node:path');
const store=require('./store.cjs');
const ollama='http://127.0.0.1:11434';
const lmstudio='http://127.0.0.1:1234';
const sentinel='http://127.0.0.1:42005';
const settingsFile=path.join(store.jobs,'preferences.json');
const historyFile=path.join(store.jobs,'creative-briefs.json');
const defaults={provider:'ollama',model:'qwen2.5:7b-instruct',mode:'skill',imageModel:'qwen_image_21_7B',videoModel:'minimax_h3_ref2va_lightx2v_8step'};
const themes={
  Mindset:'self-talk, perspective, identity, and emotional resilience',
  Motivation:'practical actions that make it easier to follow through',
  Wisdom:'judgment, perspective, and relationships in everyday situations',
  Focus:'intentional attention, boundaries, and managing distractions',
  Growth:'learning, practice, and acting on evidence of progress',
};
let catalog, catalogAt=0;
const settings=()=>({...defaults,...store.read(settingsFile,{})});
async function request(url,options={},timeout=9000) {
  let res;
  try{res=await fetch(url,{...options,signal:AbortSignal.timeout(timeout)});}
  catch(error){throw Error('Could not reach '+new URL(url).origin+' ('+error.message+').');}
  if(!res.ok)throw Error('The local service returned HTTP '+res.status+'.');
  let data=await res.json();
  if(typeof data==='string')data=JSON.parse(data);
  return data;
}
async function llmModels(provider) {
  if(provider==='ollama') {
    const list=await request(ollama+'/api/tags');
    return (list.models||[]).map(m=>({id:m.name,name:m.name}));
  }
  if(provider==='lmstudio'){
    try{
      const list=await request(lmstudio+'/api/v1/models');
      return (list.models||[]).filter(m=>m.type==='llm').map(m=>({id:m.loaded_instances?.[0]?.id||m.key,name:m.display_name||m.key}));
    }catch{
      const list=await request(lmstudio+'/v1/models').catch(()=>{throw Error('Start the local server in LM Studio, load a chat model, then refresh the model list.');});
      return (list.data||[]).filter(m=>!/embed/i.test(m.id)).map(m=>({id:m.id,name:m.id}));
    }
  }
  throw Error('Choose Ollama or LM Studio.');
}
async function sentinelModels(force=false) {
  if(catalog&&!force&&Date.now()-catalogAt<35000)return catalog;
  const live=await request(sentinel+'/api/v1/models').catch(()=>{throw Error('Start SENTINEL in Pinokio, then refresh the model catalog.');});
  const installed=(live.models||[]).filter(x=>x.is_downloaded===true && x.family!=='tts');
  const byId=new Map(live.families?.map(f=>[f.id,f.label])||[]);
  const inspected=await Promise.all(installed.map(async row=>{
    const options=await request(sentinel+'/api/v1/model-options/'+encodeURIComponent(row.model_type)).catch(()=>({}));
    const audio=options.audio_only===true || /voice.audio/i.test(row.model_type);
    const image=row.director?.image?.compatible===true||options.image_outputs===true;
    const ref=row.is_i2v||options.i2v_class||row.supports_ref_images||options.max_image_refs>0||/i2v|ti2v|ltx/.test(row.model_type);
    return {id:row.model_type,name:row.name,family:byId.get(row.family)||row.family,type:audio?'audio':image?'image':'video',supportsReference:!!ref};
  }));
  catalog={image:inspected.filter(x=>x.type==='image'),video:inspected.filter(x=>x.type==='video'),endpoint:sentinel};
  catalogAt=Date.now();return catalog;
}
async function save(value) {
  if(!['ollama','lmstudio'].includes(value?.provider)||!['skill','sentinel'].includes(value?.mode))throw Error('Choose a local brief provider and a scene workflow.');
  for(const name of ['model','imageModel','videoModel'])if(typeof value[name]!=='string'||value[name].length>200)throw Error('Invalid model selection.');
  if(value.mode==='sentinel'){
    const available=await sentinelModels();
    if(!available.image.some(x=>x.id===value.imageModel)||!available.video.some(x=>x.id===value.videoModel))throw Error('Select two models from the installed SENTINEL catalog.');
  }
  const valueToSave={provider:value.provider,model:value.model,mode:value.mode,imageModel:value.imageModel,videoModel:value.videoModel};
  store.write(settingsFile,valueToSave);return valueToSave;
}
async function brief(category,durationSeconds=60) {
  if(!Object.hasOwn(themes,category))throw Error('Choose a category.');
  durationSeconds=Number(durationSeconds);
  if(!Number.isInteger(durationSeconds)||durationSeconds<30||durationSeconds>120)throw Error('Choose a video length from 30 to 120 seconds.');
  const value=settings();
  if(!value.model)throw Error('Select a brief model in Settings.');
  const history=store.read(historyFile,[]);
  const prior=[
    ...history.filter(x=>x.category===category).slice(-12).map(x=>x.text),
    ...store.listJobs().filter(x=>x.category===category).slice(0,10).map(x=>x.brief),
    ...store.entries().map(x=>x.title)
  ];
  const system='Write a fresh production brief for one complete InnerFlameQuotes video. Avoid recycled examples, slogans, shaming and false attributions. Return plain text only, 90–150 words, with a concrete hook, connected story beats, a grounded closing action, and a clear direction for a final segment containing seven distinct, original, memorable quotes related to the story and category. The story and all seven quotes will be included together in the same finished video. Make the beats and quote segment suitable for the requested runtime. Do not write the seven finished quotes here; Brahma will create them during production. Do not generate YouTube metadata or explain your answer.';
  const prompt='Category: '+category+'. Target complete runtime: '+durationSeconds+' seconds. Editorial territory: '+themes[category]+'.\nExisting ideas and titles to avoid:\n'+prior.map(x=>x.slice(0,550)).slice(0,32).join('\n');
  const messages=[{role:'system',content:system},{role:'user',content:prompt}];
  const config={method:'POST',headers:{'Content-Type':'application/json'}};
  let result;
  if(value.provider==='ollama'){
    const data=await request(ollama+'/api/chat',{...config,body:JSON.stringify({model:value.model,messages,stream:false,think:false,keep_alive:0,options:{temperature:.87,num_predict:350}})},120000);
    result=data.message?.content;
  }else{
    const data=await request(lmstudio+'/v1/chat/completions',{...config,body:JSON.stringify({model:value.model,messages,stream:false,temperature:.87,max_tokens:450})},120000);
    result=data.choices?.[0]?.message?.content;
  }
  const text=typeof result==='string'?result.replace(/<think>[\s\S]*?<\/think>/gi,'').replaceAll('**','').trim():'';
  if(text.length<80||text.length>5000)throw Error('The model did not return a usable creative brief. Try again or select another model.');
  if(prior.some(x=>x.trim().toLowerCase()===text.toLowerCase()))throw Error('The model repeated an existing brief. Try generating another.');
  const latest=store.read(historyFile,[]);
  store.write(historyFile,[...latest,{category,text,model:value.model}].slice(-90));
  return text;
}
module.exports={settings,save,brief,llmModels,sentinelModels,sentinel};
