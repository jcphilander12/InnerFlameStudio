const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');

const updates={
  'brahma-emotional-voice-intelligence':[
    'For spoken responses, use the local Microsoft VibeVoice Realtime service at http://127.0.0.1:42006 when available. Discover voices from its /config endpoint and use the returned default voice unless the owner selects another. Keep conversation text and audio local.',
    'Use natural, warm, professional, context-aware delivery. Choose calm delivery for troubleshooting, focused delivery for technical work, empathy when the owner is frustrated, and celebratory delivery only for verified success. Never claim to experience human emotions.',
    'Treat emotion tags and pause markers as synthesis metadata, never spoken words. Strip unsupported tags before synthesis. Add requested pauses in the playback pipeline and cap them at five seconds. Do not claim acoustic emotion effects until audio is actually tested.',
    'Respect voice and delivery settings selected by the owner. Allow interruption and cancellation when the voice interface supports them. If VibeVoice is offline, report that clearly and respect the configured local fallback.',
  ],
  'innerflamequotes-production':[
    'When the owner asks to open or run InnerFlame Studio, call mcp_innerflame_studio_launch. The Windows launcher is C:/Users/Veronique/Downloads/ZackDFilms/InnerFlame Studio/Launch InnerFlame Studio.cmd.',
    'For a new video requested in Brahma chat, call mcp_innerflame_studio_create_job with the category and brief, then claim the returned job ID. When the owner specifies an existing job, claim that job directly.',
    'Production briefs and handoff prompts are managed in InnerFlame Studio. Claim each selected job using its exact ID and use the current brief and model settings returned by MCP.',
    'For multiple copied prompts, handle each job separately. Stage each result with mcp_innerflame_studio_finish so it can be reviewed in the app.',
    'Before each phase, call mcp_innerflame_studio_job_progress with the job ID, phase and current task. Report a concrete blocker with stage Failed when you cannot proceed.',
    'Post updates in Job Chat before starting a scene image or animation and when it completes. Include the scene number, what you are generating, and any completed JPG, PNG, WebP, MP4 or WebM paths in the artifacts field of mcp_innerflame_studio_job_progress. Paths are relative to the claimed job folder.',
    'Use mcp_innerflame_studio_music_start and mcp_innerflame_studio_music_status to generate and retrieve the instrumental through the local ACE-Step engine used by ACE-Step UI. Keep captions and narration separate from the music.',
    'Create a dedicated branded JPEG thumbnail for every video. Save it as cover.jpg and use it in the opener. Stage the MP4, JPEG, and metadata together and wait for review.',
    'Make one complete vertical video between 30 and 120 seconds using the requested runtime. Include the connected explainer/story followed in the same MP4 by exactly seven narrated original quote cards; each quote is 10–22 words and must remain readable on a phone. Save the seven quote texts in original-quotes.txt.',
    'When a brief includes its own seven numbered quotes, preserve their meaning and use them as the quote-card source. Count whitespace-separated words; expand any short line naturally to at least 10 words, and shorten any line over 22 words. If a generated quote array is missing or malformed, repair it with a focused local-model retry instead of failing the whole job.',
    'Apply the generated metadata tags automatically during the upload, assign the category playlist, and include a link to the latest published video in that same category in the new video description when one exists. Stage for review; use the app’s Publish action to complete the public upload.',
    'When video.mp4, cover.jpg, and metadata.json are complete, call mcp_innerflame_studio_finish to place the finished video in Ready to publish for the owner.',
  ],
  'innerflamequotes-youtube-publish':[
    'Use mcp_innerflame_studio_sync_views for the linked channel’s archived video view counts from the signed-in Studio Browser. Use mcp_innerflame_studio_channel_snapshot for the latest saved analytics.',
    'For ranking improvements, treat views as an outcome. Use retention and traffic evidence from YouTube Studio before attributing performance to an opening, title, or thumbnail. Give concrete experiments for the next video.',
    'After the owner approves the completed video and thumbnail and asks to publish, use mcp_innerflame_studio_browser_prepare for the exact job in the linked Studio Browser. Attach its JPEG thumbnail and category playlist. Leave the final Publish click to the owner.',
  ],
};
function deploy(project,localAppData=process.env.LOCALAPPDATA||os.homedir()) {
  const installed=path.join(localAppData,'BrahmaAI','community_skills');
  const kit=path.join(project,'Brahma Skills');
  const start='<!-- InnerFlame Studio managed instructions -->';
  const end='<!-- End InnerFlame Studio managed instructions -->';
  const files=Object.entries(updates).map(([skill,lines])=>{
    const file=path.join(installed,skill,'SKILL.md');
    const source=fs.existsSync(file)?file:path.join(kit,skill,'SKILL.md');
    let before=fs.existsSync(source)?fs.readFileSync(source,'utf8'):'---\nname: '+skill+'\ndescription: '+lines[0].slice(0,150)+'\n---\n\n';
    if(skill==='innerflamequotes-youtube-publish'){
      before=before.replace(/^4\. Select Public and publish\.[^\r\n]*/m,'4. Select Public after Studio completes its checks, then leave the final Publish click to the owner. An interim save remains an unfinished upload until Studio verifies Public visibility.');
    }
    const section=start+'\n\n## InnerFlame Studio prompt and analytics workflow\n\n'+lines.map(line=>'- '+line).join('\n')+'\n\n'+end;
    const first=before.indexOf(start),last=before.indexOf(end);
    if((first>=0)!==(last>=first&&last>=0))throw Error('The managed section in '+skill+' is incomplete.');
    const after=first>=0?before.slice(0,first)+section+before.slice(last+end.length):before.trimEnd()+'\n\n'+section+'\n';
    return {file,after};
  });
  for(const {file,after} of files){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const temp=file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp,after);
    fs.renameSync(temp,file);
  }
  return files.length;
}
module.exports={deploy};
