# Bring Ideas To Life by JC Phil · Creator Studio

Open **Launch InnerFlame Studio.cmd** to launch Bring Ideas To Life by JC Phil. The app uses a local Electron window and an embedded browser with a dedicated profile for YouTube Studio. The main workspace reads the existing InnerFlameQuotes folders. The history starts with the previously archived videos.

Switch the app's logo, title and visual theme from Settings → Application branding. The selection is saved locally on this PC.

## Production in Brahma

The production and publishing skills are installed under the local BrahmaAI community_skills directory. The InnerFlame Studio MCP server is registered in Brahma's local MCP configuration. If Brahma was already open before installation, restart it once so its running agent loads the connector.

1. Choose Production, select a category, set a 30–120 second runtime, and enter a brief. Generated briefs explicitly plan one complete video containing the story plus seven original quotes.
2. Create the job. The app opens Brahma and copies that job's prompt. Paste it into Brahma once to start the job. The installed Brahma build has a local tool interface, and the desktop chat is the prompt entry point.
3. Send or resend a job directly to the local Brahma Evo production worker. Open Job Chat to see the MCP acceptance, stage updates, and generated image and clip previews. Use Skills → Connect and test to configure and verify the MCP connection.

The renderer uses Kokoro Docker CPU, FFmpeg and a background instrumental from the local engine used by ACE-Step UI. It places the seven narrated quotes as readable cards in the same video and checks the final duration before staging. Settings includes a one-click update for the installed Brahma production and publishing skills.

MCP job claims give Brahma an assigned folder and a local renderer. The expected completed assets are video.mp4, cover.jpg, original-quotes.txt, and metadata.json. The handoff prompt and connector deliberately stop at staging.

## Connect YouTube once

1. In a Google Cloud project enable YouTube Data API v3. Create an OAuth client ID of type Desktop app and download its JSON. If the OAuth consent screen is in testing, add the Google account as a test user.
2. Open Channels → Import client JSON in InnerFlame Studio. Choose Connect with Google. Sign in and select the YouTube channel in the system browser. The workspace displays the signed-in channel name and handle. Add other channels the same way and choose the active channel in the app.
3. Use Sync views to refresh counts and playlist memberships. A linked Studio Browser session can also read them directly from YouTube Studio at startup and every five minutes while the app is open. The last successful sync stays available offline.

The app uses Google's supported system-browser sign-in, keeps OAuth secrets and tokens encrypted with Windows storage, and never asks for a Google password in the app. The Studio Browser tab embeds YouTube Studio in the app and uses an isolated persistent profile. Use Link this channel after signing in and choosing your channel. Brahma can open the tab, inspect visible Studio content, and navigate Dashboard, Content, Shorts, Playlists, and Analytics. An existing browser sign-in and authorization for the YouTube Data API are separate.

## Release

Review the MP4 and its metadata in Ready to publish. Select one or more videos to publish or remove them from the queue. Choose Publish and confirm the displayed channel, titles, and playlists. With Studio Browser, review each draft and click Publish yourself, then prepare the next video. The app moves a video and its Markdown into the published folder after it verifies Public status.

YouTube publishing and live counts use Google over the internet. App files, job state, rendering, and browser profile stay on this PC. Google controls account authorization, processing, quota and API permissions.

## Local checks

The installed Brahma skill loader and tool router were exercised directly. The local render and queue/archive transition were tested in a temporary project. The public release path was tested with simulated YouTube responses. A real OAuth session and upload from this new app require your Desktop client and channel sign-in.
