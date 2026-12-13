# Bring Ideas To Life by JC Phil — Creator Studio

Bring Ideas To Life is a Windows desktop studio for planning, producing, reviewing, and preparing short-form videos with locally hosted creative tools. It brings Brahma Evo, SENTINEL, Kokoro TTS, ACE-Step, FFmpeg, and an optional YouTube connection into one workflow.

![Bring Ideas To Life logo](bring-ideas-logo.png)
https://github.com/jcphilander12/InnerFlameStudio/blob/main/Studio%20Preview.png
## Product walkthrough

[▶ Watch the application walkthrough](docs/outputBringideastolife.mp4) (MP4, approximately 22 minutes).
https://github.com/jcphilander12/InnerFlameStudio/raw/refs/heads/main/docs/outputBringideastolife.mp4
The demo shows an earlier InnerFlame Studio branding state. The current app lets you switch branding in **Settings → Application branding**.

## What the application does

- Creates production jobs from a category and creative brief, or asks a configured local LLM to draft a brief.
- Sends the job to Brahma Evo and shows receipt, stage progress, chat, generated assets, and failure details.
- Uses SENTINEL for image generation and, when enabled, image-to-video scene animation. The default image model is Qwen Image 2.1 7B; the default video model is MiniMax H3 8-step. Installed models and modes can be selected in Settings.
- Generates narration with Kokoro running in Docker on CPU, and can request instrumental background music from ACE-Step UI.
- Renders a complete vertical video with FFmpeg, story, seven original quotes, captions, and a thumbnail.
- Runs a local quality review and places finished videos in **Ready to publish** for the user to review.
- Optionally connects to YouTube to organize and publish videos, sync views, and show published content. Publishing is a user-controlled step.
- Lets you switch between **Bring Ideas To Life by JC Phil** and **InnerFlame Studio** branding.

## How it works

The Electron app is the control room: it saves jobs and settings locally, starts or stops local services when needed, and displays progress and review screens. Brahma Evo receives a job through the local production connection/MCP tools, follows the installed production skill, and writes generated assets into that job's workspace. SENTINEL supplies visuals; Kokoro supplies speech; ACE-Step supplies music; FFmpeg assembles and checks the final file. The app then stages the video and its thumbnail for review. Connecting YouTube is optional and is only needed for channel data or publishing.

The main workflow is:

1. Choose a category and generate or enter a brief.
2. Create the job and send it to Brahma Evo.
3. Follow the job in Production and Job Chat; retry or continue a recoverable job from there.
4. Review the completed video and thumbnail in **Ready to publish**.
5. Publish only when you choose to do so.

## Requirements

- Windows 10 or 11, with a writable folder for the extracted app and its project files.
- `Launch InnerFlame Studio.cmd` and an Electron runtime installed locally (the runtime executable is deliberately not stored in this GitHub repository because it exceeds GitHub's 100 MB per-file limit).
- Brahma Evo installed locally, with Python available as `python.exe` on `PATH` and its local `BrahmaAI` data directory.
- Pinokio for installing and managing SENTINEL and ACE-Step UI.
- Docker Desktop for the Kokoro CPU container.
- FFmpeg and FFprobe available on `PATH` for rendering and media checks.
- A compatible GPU and enough available memory for the selected SENTINEL models. Model requirements vary. Intel Arc XPU support in SENTINEL is experimental; the app cannot guarantee a GPU runtime will remain healthy under every driver, memory, or model combination.

Optional:

- Ollama or LM Studio to generate creative briefs locally.
- A Google Cloud OAuth Desktop client and a YouTube account if you want channel sync or publishing.

## Install and launch the application

### Packaged application

1. Download or clone this repository and place it in a writable folder of your choice, for example `C:\Apps\BringIdeasStudio`. Keep the folder structure intact.
2. Download the matching Windows Electron runtime from the [official Electron releases](https://github.com/electron/electron/releases). Use the version specified in `package.json` and the correct Windows architecture for your PC.
3. Extract the **contents of the complete Electron ZIP** into the app's `runtime` folder. Create `runtime` if needed. It should contain `runtime\electron.exe` plus Electron's companion files and `resources` folder. Do not copy only `electron.exe`; the other runtime files are needed to launch.
4. Double-click **Launch InnerFlame Studio.cmd**. The launcher looks for `runtime\electron.exe` first.
5. Open **Settings** and configure the local services you plan to use. Use the app's service checks before creating a production job.

The Electron runtime is downloaded and kept locally on each user's computer; it is intentionally excluded from Git commits. The launcher does not install the runtime, external services, or model weights. Set those up before using the matching production features.

### Run from source

For development, install a current Node.js LTS release, open PowerShell in the application folder, then run:

```powershell
npm install
npm start
```

`npm install` downloads Electron and the app dependencies into the local, Git-ignored `node_modules` folder. Then `npm start` launches the app. The source launch requires the external local services described below, just like the packaged app.

## Configure local services

### 1. Brahma Evo and its production skill

Install and launch Brahma Evo using its own installer. The production worker expects `python.exe` on `PATH` and Brahma's local data under `%LOCALAPPDATA%\BrahmaAI` and `%LOCALAPPDATA%\Brahma_Evo`.

In Bring Ideas To Life, open **Skills** and use **Connect and test** / the skill deployment control to install or update the production skill and local MCP connection. Restart Brahma Evo after the first deployment so it reloads the MCP configuration. In **Production**, generate a creative brief, choose its category, and use **Create job and send to Brahma**. Watch the job in **Job Chat**.

### 2. SENTINEL through Pinokio

1. Install [Pinokio](https://pinokio.co/) and start it.
2. Install [SENTINEL](https://github.com/gjphilander/SENTINEL) from its Pinokio app page or search for SENTINEL in Pinokio.
3. Start SENTINEL once and allow it to install its Python packages and selected model weights. In SENTINEL, install the image model and, if using animation, a supported video model.
4. Keep SENTINEL's configured local API on `http://127.0.0.1:42005`. The app controls the Pinokio app and checks this endpoint.
5. In Bring Ideas To Life **Settings → Scene generation**, select SENTINEL and choose an installed image/video model.

The defaults in this application are `qwen_image_21_7B` for still images and `minimax_h3_ref2va_lightx2v_8step` for video. The model identifiers must match models actually installed in SENTINEL. First use can take a while because weights need to load. GPU memory limits, driver resets, and model compatibility can still stop generation; close and restart SENTINEL from Pinokio if its GPU runtime reports a lost or faulted device.

Official references: [SENTINEL source and setup notes](https://github.com/gjphilander/SENTINEL) · [Pinokio](https://pinokio.co/).

### 3. Kokoro CPU voices in Docker

Install Docker Desktop, start its Linux container engine, then create the container once from PowerShell:

```powershell
docker run -d --name kokoro-tts-cpu -p 8880:8880 -e USE_GPU=false -e DEVICE=cpu -e DOWNLOAD_MODEL=true ghcr.io/remsky/kokoro-fastapi-cpu:v0.2.2
```

Wait for the image and voice model to download. Verify the service by opening `http://127.0.0.1:8880/docs` or running:

```powershell
Invoke-WebRequest http://127.0.0.1:8880/openapi.json
```

The application expects a container named `kokoro-tts-cpu` and the local service on port `8880`. It starts the container for narration and stops it after it has been idle. Do not create a second container with the same name. For voice options and service details, see [Kokoro FastAPI](https://github.com/remsky/Kokoro-FastAPI).

### 4. ACE-Step UI music generation in Pinokio

1. In Pinokio, install [ACE-Step UI](https://github.com/cocktailpeanut/ace-step-ui.pinokio) from its app page.
2. Start it once through Pinokio and allow its dependencies and model files to finish downloading.
3. Keep its local API on `http://127.0.0.1:42003` and its UI on `http://127.0.0.1:42004` so the app can find it.
4. Enable ACE-Step music in the job or production settings. The app starts ACE-Step when a music task needs it and stops it after idle time when no music job is active.

First startup and music generation can take several minutes depending on model download and available hardware. Check the ACE-Step queue in its UI if a task does not complete.

### 5. Local LLM for creative briefs (optional)

Choose Ollama or LM Studio in the application's brief settings.

- **Ollama:** default endpoint `http://127.0.0.1:11434`; the default model is `qwen2.5:7b-instruct`. Install/pull the model in Ollama first.
- **LM Studio:** default OpenAI-compatible endpoint `http://127.0.0.1:1234`; load a chat model and enable its local server before using it.

The LLM is for brief/script planning. Image, voice, music, and video generation are handled by their configured services.

### 6. FFmpeg and FFprobe

Install [FFmpeg](https://ffmpeg.org/download.html), add the folder containing `ffmpeg.exe` and `ffprobe.exe` to the Windows `PATH`, then reopen the app. Check both commands in PowerShell:

```powershell
ffmpeg -version
ffprobe -version
```

FFmpeg encodes the final video and combines narration, music, captions, and image/video scenes. FFprobe is used for file validation and quality review.

## YouTube connection (optional)

YouTube is not needed to create videos. To use channel sync or publishing:

1. In a Google Cloud project, enable YouTube Data API v3 and create an OAuth client with application type **Desktop app**.
2. Import the OAuth client JSON in **Channels** and choose **Connect with Google**.
3. Sign in in the system browser and select/link the channel. Browser sign-in and Google API authorization are separate connections.
4. Sync channel data when needed. Review the finished video, thumbnail, title, description, tags, and audience in **Ready to publish** before publishing.

The app is designed to leave the final publish decision to you. API access, quota, channel permissions, and YouTube's processing rules are controlled by Google/YouTube.

## Output and project files

By default, jobs and completed assets are stored in `output\InnerFlameQuotes` next to the app's parent workspace. Set the `IFQ_PROJECT` environment variable before launching to use a different project folder. A completed job can include:

- `video.mp4` — rendered vertical video
- `cover.jpg` — thumbnail
- `original-quotes.txt` — generated quotes
- `metadata.json` — title, description, tags, and other publishing metadata
- Job chat, progress, service receipts, and intermediate scene assets

The exact contents depend on the selected workflow and the point at which a job stopped.

## Troubleshooting

| Issue | What to check |
| --- | --- |
| Launcher says Electron runtime is missing | For a packaged install, extract the complete matching Windows Electron release into the app's `runtime` folder so `runtime\electron.exe` exists. For source use, run `npm install` and then `npm start`. |
| Brahma does not receive a job | Open **Skills → Connect and test**, deploy/update the skill, restart Brahma Evo, then resend from the job. |
| SENTINEL is offline | Open Pinokio, start SENTINEL, confirm port `42005`, and verify the selected model is installed. If XPU/CUDA reports device lost, restart SENTINEL before retrying. |
| Kokoro container not found | Create it using the Docker command above; confirm the name is `kokoro-tts-cpu`, Docker Desktop is running, and port `8880` is free. |
| ACE-Step is not ready | Start ACE-Step from Pinokio once, wait for its model initialization, and check the API on port `42003`. |
| Render or media validation fails | Confirm `ffmpeg -version` and `ffprobe -version` work in a newly opened PowerShell and that the output folder is writable. |
| Brief generation fails | Confirm the selected Ollama/LM Studio server is running, the configured model is loaded/installed, and its endpoint is reachable. |
| YouTube sync or publishing fails | Recheck Google OAuth setup, active channel selection, API quota, and account permissions. |

## Preparing a GitHub repository or ZIP

Keep the app source, `README.md`, launcher, logo, and `docs/outputBringideastolife.mp4` in the repository. Do **not** commit `node_modules` or `runtime/electron.exe`; users install Electron locally with `npm install` or download the matching full Electron ZIP and extract it into their own `runtime` folder as described above. Exclude account tokens, OAuth client secrets, local browser profiles, private logs, temporary renders, and personal project output unless you intend to share them. The demo includes application screens and channel content; review it for information you are comfortable making public before publishing the repository.

No license is declared by this README. Add a `LICENSE` file before distributing the application if you want to grant others reuse rights.
