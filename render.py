from pathlib import Path
from urllib.request import Request,urlopen
from urllib.parse import quote
import json
import math
import subprocess
import sys
import wave

FPS=30
COVER=54
OUTRO=75
HEAD=10
STYLE="""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Heading,Arial,66,&H00FFF6ED,&H00FFFFFF,&H001B1115,&H00000000,-1,0,0,0,100,100,0,0,1,4,1,8,126,126,250,1
Style: Voice,Arial,62,&H00FFF6ED,&H00FFFFFF,&H001B1115,&H00000000,-1,0,0,0,100,100,0,0,1,5,1,2,126,126,421,1
Style: Quote,Arial,64,&H00FFF6ED,&H00FFFFFF,&H001B1115,&HAA151016,-1,0,0,0,100,100,0,0,3,2,0,5,150,150,0,1
Style: QuoteLabel,Arial,36,&H0060A2FF,&H00FFFFFF,&H001B1115,&H00000000,-1,0,0,0,100,100,0,0,1,3,0,8,126,126,260,1

[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
"""

def stamp(seconds):
    minutes,ticks=divmod(round(seconds*100),6000)
    seconds,centiseconds=divmod(ticks,100)
    return f"0:{minutes:02d}:{seconds:02d}.{centiseconds:02d}"

def line(style,start,end,text):
    clean=text.replace("{","(").replace("}",")").replace(chr(92),"/").replace(chr(10)," ")
    return f"Dialogue: 0,{stamp(start)},{stamp(end)},{style},,0,0,0,,{clean}"

def narrate(index, text, voice):
    api="http://127.0.0.1:8880"
    filename=f"studio-voice-{index}.wav"
    request=Request(api+"/dev/captioned_speech",json.dumps({"model":"kokoro","input":text,"voice":voice,
                    "speed":.94,"response_format":"wav","return_timestamps":True}).encode(),{"Content-Type":"application/json"})
    with urlopen(request,timeout=120) as response:
        Path(filename).write_bytes(response.read())
        key=response.headers["X-Timestamps-Path"].rsplit("/",1)[-1]
    with urlopen(api+"/dev/timestamps/"+quote(key),timeout=25) as response:
        marks=json.load(response)
    with wave.open(filename) as audio:
        duration=audio.getnframes()/audio.getframerate()
    return filename,marks,duration

def titles(filename,heading,marks,frames):
    duration=frames/FPS
    events=[line("Heading",.12,min(1.7,duration),heading)] if heading else []
    words=[]
    for mark in marks:
        value=mark["word"]
        if value in {"?",".",",","!",";",":"} and words:
            words[-1]["word"]+=value
            words[-1]["end_time"]=mark["end_time"]
        elif value.strip():
            words.append(mark.copy())
    if not words: raise ValueError("Kokoro generated no caption timestamps.")
    for start in range(0,len(words),4):
        group=words[start:start+4]
        first=HEAD/FPS+group[0]["start_time"]
        last=min(duration,HEAD/FPS+group[-1]["end_time"])
        if last>first: events.append(line("Voice",first,last," ".join(w["word"] for w in group)))
    Path(filename).write_text(STYLE+"\n".join(events),encoding="utf-8")

def render(directory, report=False):
    import os
    os.chdir(directory)
    spec=json.loads(Path("render.json").read_text(encoding="utf-8-sig"))
    scenes=spec["scenes"]
    quotes=spec.get("quotes",[])
    if not 1<=len(scenes)<=10: raise ValueError("Provide 1 to 10 narrated scenes.")
    if len(quotes)!=7 or not all(isinstance(q,str) and 10<=len(q.split())<=22 for q in quotes): raise ValueError("The complete video needs seven original quotes, each 10–22 words.")
    thumb=Path("cover.jpg")
    outro=Path("outro.jpg") if Path("outro.jpg").is_file() else thumb
    music=Path(spec["instrumental"])
    if not thumb.is_file() or not music.is_file(): raise ValueError("Provide cover.jpg and the ACE-Step instrumental.")
    inputs=[]; graph=[]; sequence=[]
    def card(idx,image,frames):
        inputs.extend(["-threads","1","-loop","1","-framerate","30","-i",str(image)])
        graph.append(f"[{idx}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,format=yuv420p,trim=end_frame={frames},setpts=PTS-STARTPTS[v{idx}]")
        graph.append(f"anullsrc=r=48000:cl=mono,atrim=end_sample={frames*1600}[a{idx}]")
        sequence.append(f"[v{idx}][a{idx}]")
    card(0,thumb,COVER)
    total=COVER+OUTRO
    for i,scene in enumerate(scenes,1):
        video_idx=i*2-1
        speech_idx=i*2
        if report: print(f"Kokoro narration and captions · scene {i} of {len(scenes)}",flush=True)
        audio,marks,duration=narrate(i,scene["narration"],spec.get("voice","bm_george"))
        frames=math.ceil(duration*FPS)+HEAD+8
        if frames>2400: raise ValueError("Use shorter narration per scene.")
        total+=frames
        caption=f"studio-scene-{i}.ass"
        titles(caption,scene.get("heading",""),marks,frames)
        if scene.get("video"):
            if not Path(scene["video"]).is_file(): raise ValueError("Missing SENTINEL scene video.")
            inputs.extend(["-threads","2","-stream_loop","-1","-i",scene["video"],"-threads","1","-i",audio])
            framing="fps=30,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920"
            motion=f"trim=end_frame={frames},setpts=PTS-STARTPTS"
        else:
            inputs.extend(["-threads","1","-i",scene["image"],"-threads","1","-i",audio])
            framing="scale=1350:2400:force_original_aspect_ratio=increase,crop=1350:2400"
            motion=f"zoompan=z='1+0.065*on/{frames}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d={frames}:s=1080x1920:fps=30"
        graph.append(f"[{video_idx}:v]{framing},{motion},setsar=1,format=yuv420p,ass={caption}[v{video_idx}]")
        graph.append(f"[{speech_idx}:a]aresample=48000,aformat=channel_layouts=mono,adelay={HEAD*1600}S:all=1,apad,atrim=end_sample={frames*1600},asetpts=PTS-STARTPTS[a{video_idx}]")
        sequence.append(f"[v{video_idx}][a{video_idx}]")
    quote_start=len(scenes)*2+1
    for offset,quote in enumerate(quotes):
        qnum=offset+1
        image=Path(scenes[offset%len(scenes)]['image'])
        if report: print(f"Kokoro narration and quote card · {qnum} of 7",flush=True)
        audio,_,duration=narrate(100+qnum,quote,spec.get("voice","bm_george"))
        frames=math.ceil(duration*FPS)+HEAD+8
        if frames>2400: raise ValueError("A quote needs shorter narration.")
        total+=frames
        caption=f"studio-quote-{qnum}.ass"
        import textwrap
        wrapped="\\N".join(textwrap.wrap(quote,width=22,break_long_words=False,break_on_hyphens=False))
        quote_end=min(duration+.25,frames/FPS)
        safe_quote=wrapped.replace("{","(").replace("}",")").replace("\r","").replace("\n",r"\N")
        events=[line("QuoteLabel",.4,quote_end,f"ORIGINAL QUOTE {qnum} OF 7"),
                f"Dialogue: 0,{stamp(.4)},{stamp(quote_end)},Quote,,0,0,0,,{safe_quote}"]
        Path(caption).write_text(STYLE+"\n".join(events),encoding="utf-8")
        video_idx=quote_start+offset*2
        speech_idx=video_idx+1
        inputs.extend(["-threads","1","-i",str(image),"-threads","1","-i",audio])
        framing="scale=1350:2400:force_original_aspect_ratio=increase,crop=1350:2400"
        motion=f"zoompan=z='1+0.04*on/{frames}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d={frames}:s=1080x1920:fps=30"
        graph.append(f"[{video_idx}:v]{framing},{motion},setsar=1,format=yuv420p,ass={caption}[v{video_idx}]")
        graph.append(f"[{speech_idx}:a]aresample=48000,aformat=channel_layouts=mono,adelay={HEAD*1600}S:all=1,apad,atrim=end_sample={frames*1600},asetpts=PTS-STARTPTS[a{video_idx}]")
        sequence.append(f"[v{video_idx}][a{video_idx}]")
    target=int(spec.get("duration_seconds",60))
    desired=max(OUTRO,round(target*FPS)-(total-OUTRO))
    if total+desired-OUTRO>120*FPS: raise ValueError("The narration and quote collection exceed 120 seconds. Shorten the brief and regenerate.")
    total+=desired-OUTRO
    card_idx=quote_start+len(quotes)*2
    card(card_idx,outro,desired)
    inputs.extend(["-threads","1","-stream_loop","-1","-i",str(music)])
    duration=total/FPS
    graph += [
        "".join(sequence)+f"concat=n={len(sequence)}:v=1:a=1[v][narration]",
        "[narration]loudnorm=I=-16:TP=-1.5:LRA=8,aresample=48000,aformat=channel_layouts=stereo,volume=-1dB,asplit=2[voice][control]",
        f"[{card_idx+1}:a]atrim=duration={duration:.6f},aresample=48000,loudnorm=I=-21:TP=-2:LRA=6,aresample=48000,aformat=channel_layouts=stereo,volume=-8dB,afade=d=0.45,afade=t=out:st={duration-1.25:.6f}:d=1.25[music]",
        "[music][control]sidechaincompress=threshold=0.039:ratio=3.5:attack=30:release=420[ducked]",
        "[voice][ducked]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=0:latency=1[audio]",
    ]
    task=["ffmpeg","-v","error","-y","-filter_complex_threads","2",*inputs,"-filter_complex",";".join(graph),
          "-map","[v]","-map","[audio]","-r","30","-fps_mode","cfr","-c:v","libx264","-pix_fmt","yuv420p","-preset","veryfast",
          "-crf","18","-threads:v","4","-c:a","aac","-b:a","192k","-movflags","+faststart","-t",str(duration),"studio-render.mp4"]
    if report: print("FFmpeg is assembling the scenes, captions, cover and audio mix.",flush=True)
    subprocess.run(task,check=True)
    subprocess.run(["ffmpeg","-v","error","-xerror","-threads","2","-i","studio-render.mp4","-f","null","-"],check=True)
    Path("studio-render.mp4").replace("video.mp4")
    print(f"video.mp4 verified ({duration:.2f} seconds)")

if __name__=="__main__":
    render(Path(sys.argv[1]).resolve(), '--progress' in sys.argv[2:])
