"""Run one InnerFlame assignment using Brahma Evo's local brain and MCP client."""

import json
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen
from uuid import uuid4

BRAHMA_DATA = Path(os.environ['LOCALAPPDATA']) / 'BrahmaAI'
sys.path.append(str(BRAHMA_DATA.parent / 'Brahma_Evo' / '_internal'))
from core.local_brain import LocalBrain
from core.mcp_manager import MCPServerInstance

SENTINEL = 'http://127.0.0.1:42005'
MUSIC = {
    'Mindset': 'Warm piano, subdued strings and soft room tone, reflective and reassuring.',
    'Motivation': 'A steadily building rhythmic piano and muted percussion, quietly energetic.',
    'Wisdom': 'Sparse felt piano with a gentle cello drone, space between phrases.',
    'Focus': 'A restrained repeating plucked motif, light pulse, and soft ambient texture.',
    'Growth': 'Warm acoustic guitar, soft piano and an understated upward progression.',
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write(path, value):
    scratch = path.with_suffix(path.suffix + '.tmp')
    scratch.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    scratch.replace(path)


def brief_quotes(brief):
    section = re.search(r'(?:^|\n)\s*quotes\s*:\s*(.*)$', brief, flags=re.I | re.S)
    if not section:
        return []
    found = {}
    for line in section.group(1).splitlines():
        match = re.match(r'^\s*(\d+)[.)]\s*["“]?(.+?)["”]?\s*$', line)
        if match:
            found[int(match.group(1))] = match.group(2).strip()
        elif found and line.strip():
            break
    return [found[i] for i in range(1, 8)] if len(found) == 7 and set(found) == set(range(1, 8)) else []


def normalize_quote(value):
    if isinstance(value, dict):
        value = value.get('quote') or value.get('text') or value.get('line') or ''
    value = re.sub(r'^\s*(?:\d+[.)]|[-*])\s*', '', str(value))
    value = ' '.join(value.strip().strip('"“”').split())
    if not value:
        return 'A small choice can still matter when you pause and choose your next step.'
    words = value.split()
    if len(words) < 10:
        lowered = value.casefold()
        if any(word in lowered for word in ('shadow', 'light', 'clarity')):
            addition = 'when you pause and listen to what experience reveals'
        elif any(word in lowered for word in ('strength', 'resilience', 'fear')):
            addition = 'as you keep taking one honest step forward'
        elif any(word in lowered for word in ('moment', 'quiet', 'simple')):
            addition = 'when you notice what this moment is teaching you'
        else:
            addition = 'when you choose the next small step with care'
        value = value.rstrip(' .!?;:,') + ' ' + addition
        words = value.split()
    if len(words) > 22:
        value = ' '.join(words[:22]).rstrip(' ,;:')
    if value and value[-1] not in '.!?':
        value += '.'
    return value


def repaired_quotes(client, endpoint, model, category, brief, invalid):
    system = ('Return JSON only in the form {"quotes":["...", ...]}. Provide exactly seven distinct original quotes, '
              'each 10–22 words. Make every line concrete, natural aloud, emotionally accurate, and non-attributed. '
              'If repairing supplied lines, preserve their meaning and expand short ones with a specific, natural clause.')
    prompt = f'Category: {category}\nCreative brief and source material:\n{brief}\n\nPrevious quote output that needs repair:\n{json.dumps(invalid, ensure_ascii=False)}'
    result = client.chat_complete([{'role': 'system', 'content': system}, {'role': 'user', 'content': prompt}],
                                  model=model, temperature=.25)
    content = re.sub(r'<think>.*?</think>', '', result['choices'][0]['message']['content'], flags=re.S)
    source = content[content.find('{'):content.rfind('}') + 1]
    return json.loads(source).get('quotes', [])


def api(route, payload=None):
    request = Request(SENTINEL + route, None if payload is None else json.dumps(payload).encode(),
                      {'Content-Type': 'application/json'})
    with urlopen(request, timeout=45) as response:
        return json.load(response)


def release_local_llm(provider, model):
    """Unload Ollama's llama.cpp runner after planning to free accelerator memory.

    Ollama keeps its lightweight API daemon available; the next model request
    loads the selected model again automatically. Never block the production
    if the local model service does not support or answer this optional unload.
    """
    if provider != 'ollama' or not model:
        return False
    request = Request('http://127.0.0.1:11434/api/generate',
                      json.dumps({'model': model, 'prompt': '', 'keep_alive': 0, 'stream': False}).encode(),
                      {'Content-Type': 'application/json'})
    try:
        with urlopen(request, timeout=15):
            return True
    except Exception:
        return False


def call(client, name, timeout=70, **args):
    result = client.call_tool(name, args, timeout=timeout)
    if not result['success']:
        raise RuntimeError(result.get('error') or result.get('output') or name + ' failed.')
    return json.loads(result['output'])


def sentinel_listener_pid():
    result = subprocess.run(['netstat.exe', '-ano', '-p', 'tcp'], text=True, capture_output=True, check=False)
    for line in result.stdout.splitlines():
        fields = line.split()
        if len(fields) >= 5 and fields[0].upper() == 'TCP' and fields[1].endswith(':42005') and fields[3].upper() == 'LISTENING':
            try:
                return int(fields[-1])
            except ValueError:
                pass
    return None


def ensure_sentinel_runtime(folder):
    latch = folder.parent / 'sentinel-xpu-runtime.json'
    pid = sentinel_listener_pid()
    if latch.exists():
        failed = read(latch)
        if not pid:
            raise RuntimeError('A prior SENTINEL XPU failure is latched. Restart SENTINEL in Pinokio, then retry; the new runtime could not yet be verified.')
        if pid == failed.get('pid'):
            raise RuntimeError(f"SENTINEL XPU is still faulted in process {pid}. Do not resend to this session; restart SENTINEL in Pinokio before retrying.")
        latch.unlink(missing_ok=True)
    stats = api('/api/v1/system-stats')
    # System RAM is monitored but never blocks starting a generation. The
    # user's Intel XPU is the generation device; SENTINEL handles its memory
    # allocation and returns the actual device/OOM error if VRAM is exhausted.


def production_plan(assignment, folder, revision, issues):
    file = folder / (revision + 'plan.json')
    pref = assignment['preferences']
    target = int(pref.get('durationSeconds', 60))
    if not 30 <= target <= 120:
        raise ValueError('Choose a complete video length from 30 to 120 seconds.')
    if file.exists():
        cached = read(file)
        if isinstance(cached.get('quotes'), list) and len(cached['quotes']) == 7 and all(
            isinstance(item, str) and 10 <= len(item.split()) <= 22 for item in cached['quotes']
        ):
            return cached
    endpoint = 'http://127.0.0.1:1234/v1' if pref.get('provider') == 'lmstudio' else 'http://127.0.0.1:11434/v1'
    model = pref.get('model') or 'qwen2.5:7b-instruct'
    skill = BRAHMA_DATA / 'community_skills' / 'innerflamequotes-production' / 'SKILL.md'
    system = (
        f'Write a production plan for one complete {target}-second InnerFlameQuotes video (the final render must be 30–120 seconds). '
        'The video must contain a narrated explainer/story followed by a distinct on-screen, narrated collection of exactly seven original quotes, all combined in this single MP4. '
        'Each quote must be 10 to 22 words, specific, natural aloud, original, and tied to the story/category. Do not attribute quotes. '
        'Return one JSON object with title, description, '
        'tags (array), hook (3 to 6 short words), music (instrumental sound and pacing) and scenes (array). '
        'Each scene has narration, heading (up to 4 words), visual (a standalone photorealistic image prompt '
        'with concrete subjects, location, framing and lighting), and motion (subtle camera or subject movement). '
        f'Target about {max(10, round(target*1.95)-88)} story narration words across 2 to 8 scenes, then the seven quotes; keep combined spoken text near {round(target*1.95)} words so the complete video fits the selected runtime. Keep most quotes near 11–14 words while respecting the 10–22 word limit. '
        'Use plain spoken language, a concrete everyday example, and an actionable ending before the quote collection. Keep titles under 90 '
        'characters, make visuals vertical, and exclude visible writing or graphics from the imagery. '
        'Use these exact JSON keys: {"title":"...","description":"...","tags":["..."],"hook":"...",'
        '"music":"...","scenes":[{"narration":"...","heading":"...","visual":"...","motion":"..."}],'
        '"quotes":["original quote 1", "... exactly 7 quotes, each 10–22 words ..."]}. '
        'Apply the editorial guidance in this installed skill:\n' + skill.read_text(encoding='utf-8')
    )
    prompt = f"Category: {assignment['category']}\nCreative brief:\n{assignment['brief']}"
    if assignment.get('customPrompt'):
        prompt += '\nOwner instructions:\n' + assignment['customPrompt']
    prompt += '\nAvoid repeating topics in these recent titles:\n' + '\n'.join(assignment['prior'][:24])
    if issues:
        prompt += '\nRevise this same concept to address these prior review findings:\n' + '\n'.join(
            f"{item['observation']} Repair: {item['fix']}" for item in issues)
    brain = LocalBrain(endpoint=endpoint)
    result = brain.chat_complete(
        [{'role': 'system', 'content': system}, {'role': 'user', 'content': prompt}], model=model, temperature=.55)
    text = result['choices'][0]['message']['content']
    text = re.sub(r'<think>.*?</think>', '', text, flags=re.S)
    source = text[text.find('{'):text.rfind('}') + 1]
    plan = json.loads(source)
    for key in ('title', 'description', 'hook'):
        if not isinstance(plan.get(key), str) or not plan[key].strip():
            raise ValueError(f'The local model did not produce a usable {key}.')
    related = assignment.get('relatedVideos') or []
    if related and isinstance(related[0].get('url'), str):
        link = related[0]['url']
        if link not in plan['description']:
            plan['description'] = plan['description'].rstrip() + '\n\nWatch the previous ' + assignment['category'] + ' video: ' + link
    if not 1 <= len(plan['scenes']) <= 10 or not all(
        isinstance(scene, dict) and all(isinstance(scene.get(key), str) and scene[key].strip()
                                       for key in ('narration', 'visual', 'motion')) for scene in plan['scenes']
    ):
        raise ValueError('The local model did not produce usable scenes.')
    quotes = brief_quotes(assignment['brief']) or plan.get('quotes') or []
    if not isinstance(quotes, list):
        quotes = []
    quotes = [normalize_quote(item) for item in quotes]
    if len(quotes) != 7:
        repaired = repaired_quotes(brain, endpoint, model, assignment['category'], assignment['brief'], plan.get('quotes'))
        quotes = [normalize_quote(item) for item in repaired] if isinstance(repaired, list) else []
    if len(quotes) != 7 or not all(10 <= len(item.split()) <= 22 for item in quotes):
        raise ValueError('Could not repair the model output into seven 10–22 word quotes. Resend to try quote repair again.')
    plan['quotes'] = quotes
    if sum(len(scene['narration'].split()) for scene in plan['scenes']) + sum(len(item.split()) for item in quotes) > 250:
        raise ValueError('The generated script is too long for a 30–120 second complete video. Regenerate the brief and retry.')
    if not isinstance(plan.get('tags'), list) or not all(isinstance(tag, str) and tag.strip() for tag in plan['tags']):
        raise ValueError('The local model did not produce usable YouTube tags.')
    if not isinstance(plan.get('music'), str) or not plan['music'].strip():
        plan['music'] = MUSIC[assignment['category']]
    write(file, plan)
    return plan


def ffmpeg(folder, *args):
    run = subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-y','-filter_threads','2',*map(str,args)], cwd=folder,
                         text=True, capture_output=True, check=False)
    if run.returncode:
        raise RuntimeError(run.stderr.strip() or 'FFmpeg could not process the production media.')


def generated_asset(folder, target, payload, notify):
    if target.exists():
        return
    ensure_sentinel_runtime(folder)
    receipt = target.with_suffix('.submission.json')
    key = read(receipt) if receipt.exists() else str(uuid4())
    write(receipt, key)
    route = '/api/v1/jobs/by-submission/' + key
    try:
        status = api(route)
    except HTTPError as error:
        if error.code != 404:
            raise
        status = api('/api/v1/generate', {**payload, '_client_submission_id': key,
                                        '_queue_mode': 'now', '_enhance_on_generation': False})
    started = time.monotonic()
    while status['status'] in ('held', 'queued', 'running'):
        if time.monotonic() - started > 3600:
            raise TimeoutError('SENTINEL is still processing this asset. Resend to resume checking the same submission.')
        phase = str(status.get('phase') or status.get('status') or 'Processing').strip()
        if status.get('total_steps'):
            phase += f" ({status.get('step', 0)}/{status['total_steps']})"
        notify(phase)
        time.sleep(6)
        status = api(route)
    if status['status'] != 'completed' or not status.get('output_files'):
        failure = str(status.get('error') or status.get('message') or status['status'])
        if re.search(r'(device[_ -]?lost|ur_result_error_device_lost|level_zero backend failed)', failure, re.I):
            pid = sentinel_listener_pid()
            log_pid = re.search(r'failure-\d{8}-\d{6}-(\d+)\.log', failure)
            write(folder.parent / 'sentinel-xpu-runtime.json', {
                'pid': pid or (int(log_pid.group(1)) if log_pid else None),
                'at': time.time(), 'error': failure[:1200]
            })
            receipt.unlink(missing_ok=True)
            raise RuntimeError('SENTINEL reported an Intel XPU device loss. The current SENTINEL process is now blocked from further image/video requests. Restart SENTINEL in Pinokio before retrying.')
        receipt.unlink(missing_ok=True)
        raise RuntimeError('SENTINEL ' + failure)
    output = status['output_files'][-1]
    suffix = Path(output).suffix.lower()
    if suffix not in ('.png', '.jpg', '.jpeg', '.webp', '.mp4', '.webm', '.mov'):
        raise ValueError('SENTINEL returned an unsupported file type.')
    download = target.with_name(target.stem + '-source' + suffix)
    with urlopen(SENTINEL + '/api/v1/file/' + quote(output, safe=''), timeout=120) as response, download.open('wb') as stream:
        shutil.copyfileobj(response, stream)
    scratch = target.with_name(target.stem + '-writing' + target.suffix)
    if target.suffix == '.png':
        ffmpeg(folder, '-i', download.name, '-frames:v', '1', scratch.name)
    elif suffix == '.mp4':
        download.replace(scratch)
    else:
        ffmpeg(folder, '-i', download.name, '-an', '-c:v','libx264', scratch.name)
    scratch.replace(target)
    download.unlink(missing_ok=True)


def cover(folder, image, hook):
    from textwrap import fill
    text = folder / 'cover-title.txt'
    text.write_text(fill(hook.upper()[:76], width=19, break_long_words=False), encoding='utf-8')
    font = "fontfile='" + str(Path(os.environ['WINDIR']) / 'Fonts' / 'arialbd.ttf').replace('\\','/').replace(':',r'\:') + "'"
    filters = ('scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,'
               'drawbox=x=0:y=1070:w=iw:h=560:color=0x151016@0.84:t=fill,'
               'drawbox=x=104:y=1130:w=116:h=8:color=0xFFA260:t=fill,'
               f'drawtext={font}:text=INNERFLAMEQUOTES:fontsize=37:fontcolor=0xFFA260:x=104:y=1165,'
               f'drawtext={font}:textfile=cover-title.txt:expansion=none:fontsize=82:line_spacing=13:fontcolor=0xFFF3E3:x=104:y=1250')
    ffmpeg(folder, '-i', image, '-vf', filters, '-frames:v', '1', '-threads', '1', '-q:v', '2', 'cover.jpg')


def produce(client, id):
    assignment = call(client, 'studio_claim', id=id)
    pref = assignment['preferences']
    folder = Path(assignment['folder'])
    def store_cancelled(job_id):
        return (folder/'cancelled.json').exists()

    def progress(stage, note, *assets):
        if store_cancelled(id):
            raise InterruptedError('Production stopped by the owner.')
        call(client, 'studio_job_progress', id=id, stage=stage, note=str(note)[:550], artifacts=list(assets))

    def media(scene_number, kind, filename, payload):
        message = f'Scene {scene_number} · {kind}'
        progress('Generating visuals', message + ' requested from SENTINEL.')
        generated_asset(folder, folder / filename, payload,
                        lambda phase: progress('Generating visuals', message + ' · ' + phase))
        progress('Generating visuals', message + ' ready.', filename)

    try:
        previous = read(folder/'qa.json') if (folder/'qa.json').exists() else {}
        if previous.get('status')=='blocked' and (folder/'video.mp4').exists() and (folder/'cover.jpg').exists():
            call(client,'studio_finish',id=id)
            return
        issues = previous.get('issues',[]) if previous.get('status')=='failed' else []
        revision = ('fix-'+hashlib.sha256(previous['at'].encode()).hexdigest()[:8]+'-') if previous.get('status')=='failed' else ''
        progress('Planning', 'Brahma is developing the script, shot plan, thumbnail hook, and YouTube metadata.')
        plan = production_plan(assignment, folder, revision, issues)
        if release_local_llm(pref.get('provider'), pref.get('model')):
            progress('Planning', 'Released the local LLM runner after planning; Ollama will reload it automatically if another brief needs it.')
        image_model = pref.get('imageModel') or 'qwen_image_21_7B'
        image_options = api('/api/v1/model-options/' + quote(image_model, safe=''))
        animate = pref.get('mode') == 'sentinel' or bool(re.search(r'\b(image.to.video|animate.{0,45}sentinel)\b', assignment['brief'], re.I))
        if animate:
            video_model = pref.get('videoModel') or 'minimax_h3_ref2va_lightx2v_8step'
            options = api('/api/v1/model-options/' + quote(video_model, safe=''))
            if not options.get('i2v_class') and not options.get('omni_reference'):
                raise ValueError('Choose a SENTINEL model that supports an image reference for video.')
        scenes = []
        for index, scene in enumerate(plan['scenes'], 1):
            image, video = f'{revision}scene-{index:02d}.png', f'{revision}scene-{index:02d}.mp4'
            visual = 'Photorealistic vertical 9:16 editorial photography. ' + scene['visual'] + ' No typography or graphic overlays.'
            image_steps = 16 if image_model == 'qwen_image_21_7B' else image_options.get('default_num_inference_steps') or 4
            media(index, 'image', image, {'model_type': image_model, 'generation_mode': 'image',
                  'prompt': visual, 'resolution': '512x896', 'num_inference_steps': image_steps})
            saved = {'image': image, 'narration': scene['narration'], 'heading': str(scene.get('heading') or '')[:30]}
            if animate:
                payload = {'model_type': video_model, 'generation_mode': 'video', 'resolution': '480x864',
                           'video_length': options.get('frames_minimum') or 81,
                           'num_inference_steps': options.get('default_num_inference_steps') or 8}
                if not (folder / video).exists():
                    if options.get('omni_reference') and video_model.startswith('minimax_h3'):
                        upload = subprocess.check_output(['curl.exe','-fsS','-F','file=@'+image,SENTINEL+'/api/v1/upload?reuse_identical=true'],cwd=folder)
                        ref = json.loads(upload)['path']
                        payload.update(_studio_video_workflow='references', minimax_h3_references=[
                            {'role':'visual reference','image_intent':'identity','path':ref,'type':'image'}],
                            prompt='Use @image1 as the visual reference. ' + scene['motion'] + ' No speech or on-screen text.')
                    else:
                        upload = subprocess.check_output(['curl.exe','-fsS','-F','file=@'+image,SENTINEL+'/api/v1/upload?reuse_identical=true'],cwd=folder)
                        payload.update(image_start=json.loads(upload)['path'], image_prompt_type='S',
                                       prompt=scene['motion'] + ' Preserve the starting frame composition. No on-screen text.')
                media(index, 'video', video, payload)
                saved['video'] = video
            scenes.append(saved)
        cover(folder, scenes[0]['image'], plan['hook'])
        progress('Generating visuals', 'Branded thumbnail ready.', 'cover.jpg')
        quotes = plan['quotes']
        (folder / 'original-quotes.txt').write_text('\n'.join(f'{i}. {quote}' for i, quote in enumerate(quotes, 1)), encoding='utf-8')
        words = sum(len(scene['narration'].split()) for scene in scenes) + sum(len(item.split()) for item in quotes)
        progress('Generating music', 'Generating an instrumental bed with ACE-Step UI.')
        call(client, 'studio_music_start', timeout=360, id=id, prompt=plan['music'][:1000], duration=min(180,max(12,words/2.25+6)))
        for _ in range(160):
            music = call(client, 'studio_music_status', id=id)
            if music['status'] == 'Ready':
                break
            time.sleep(5)
        else:
            raise TimeoutError('ACE-Step is still generating the score. Resend to check the existing request.')
        write(folder / 'render.json', {'instrumental': music['file'], 'voice':'bm_george', 'duration_seconds':int(pref.get('durationSeconds',60)), 'scenes':scenes, 'quotes':quotes})
        tags = list(dict.fromkeys([assignment['category'], 'InnerFlameQuotes'] + [tag.strip()[:70] for tag in plan['tags'] if tag.strip()]))[:8]
        write(folder / 'metadata.json', {'title':plan['title'].strip()[:100], 'description':plan['description'].strip().encode()[:4900].decode('utf-8','ignore'),
              'tags':tags or [assignment['category']], 'playlist':assignment['contract']['metadata']['playlist'],
              'madeForKids':False, 'containsSyntheticMedia':True})
        progress('Recording narration', 'Docker Kokoro is preparing narration and timed captions.')
        call(client, 'studio_kokoro_acquire', id=id)
        kokoro_deadline = time.monotonic() + 300
        while True:
            kokoro = call(client, 'studio_kokoro_status', id=id)
            if kokoro.get('status') == 'ready':
                break
            if kokoro.get('status') == 'failed':
                raise RuntimeError('Docker Kokoro could not start: ' + kokoro.get('error', 'unknown startup error'))
            if time.monotonic() >= kokoro_deadline:
                raise TimeoutError('Docker Kokoro CPU did not become ready within five minutes. Resend to resume from saved assets.')
            time.sleep(3)
        try:
            with subprocess.Popen([sys.executable,assignment['renderer'],str(folder),'--progress'],
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8') as render:
                messages = []
                for line in render.stdout:
                    message = line.strip()
                    messages.append(message)
                    if message.startswith('Kokoro'):
                        progress('Recording narration', message)
                    elif message.startswith('FFmpeg'):
                        progress('Editing', message)
                if render.wait():
                    errors = [line for line in messages if line.startswith('[')]
                    raise RuntimeError('Render failed: ' + ' '.join(errors[:2] or messages[-2:]))
        finally:
            try:
                call(client, 'studio_kokoro_release', id=id)
            except Exception as release_error:
                print(f'Kokoro idle cleanup will retry in InnerFlame Studio: {release_error}', flush=True)
        call(client, 'studio_finish', id=id)
    except Exception as error:
        if isinstance(error, URLError) and not isinstance(error, HTTPError):
            message = f'A local generation service could not be reached ({error.reason}). Check SENTINEL and the selected local model.'
        else:
            message = str(error)
        progress('Failed', message)
        raise


def main():
    config = read(BRAHMA_DATA / 'config' / 'mcp_servers.json')['mcpServers']['innerflame']
    client = MCPServerInstance('innerflame', config)
    try:
        if not client.start():
            raise RuntimeError(client.error or 'Brahma Evo could not start the MCP server.')
        if sys.argv[1] == '--check':
            names = {tool['name'] for tool in client.tools}
            if not {'studio_claim','studio_job_progress','studio_finish'}.issubset(names):
                raise RuntimeError('The InnerFlame MCP server is missing production tools.')
            print(f'Brahma Evo connected to InnerFlame MCP. {len(names)} tools available.')
        else:
            produce(client, sys.argv[1])
    finally:
        client.stop()


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(str(exc),file=sys.stderr)
        sys.exit(1)
