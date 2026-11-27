# GOLIATH Command Deck

**Version 1.2**

A GOLIATH-style Electron dashboard with a switchable AI Console (OpenCode plus custom API, local-server, and remote-server model providers), a local PROJECTS launcher, two-way skill/tool access with OpenCode, a Hermes Agent gateway connector, a two-way Telegram bot bridge, an always-listening voice command layer with a customizable wake word, an interactive local terminal, hardware telemetry, webcam hand-gesture control, a switchable 2D/3D interface with live memory and neural-system visualizations, and secure HTTPS remote access with an optional plain-HTTP listener and per-user logins.

## Quick start

```bash
cd <install-folder>
npm install        # assets (MediaPipe WASM + hand/face models) are prepared automatically
npm start          # production build is already in dist/
```

During development:

```bash
npm run dev        # Vite dev server + Electron with DevTools
```

`npm run build` regenerates `dist/`.

## Windows executable

`npm run package:win` writes the portable **GOLIATH v1.2** Windows build to `C:\GOLIATHv1`:

- `C:\GOLIATHv1\GOLIATH.exe` — the executable; double-click to launch.
- `C:\GOLIATHv1\resources\app\` — the complete source project, including `dist/` and runtime dependencies, so all progress is saved with the executable.
- `%APPDATA%\goliath-dashboard\` — settings, credentials, memory, and session state. Existing data from earlier builds is migrated automatically.

Keep the sibling DLLs, `locales\`, and `resources\` next to `GOLIATH.exe`; the executable is portable but not a single file. To update the app, edit `resources\app`, run `npm run build` there, then re-run `npm run package:win` from the source project.

## Linux builds

Two Linux deliverables are produced from the same source:

- **Portable folder** — `npm run package:linux` writes `C:\GOLIATHv1-linux` on Windows (or `./GOLIATH-linux` on Linux). Run `./GOLIATH` from that folder. If your distribution blocks the Electron sandbox, run `./GOLIATH --no-sandbox` or give `chrome-sandbox` setuid root.
- **Debian/Ubuntu installer** — `npm run package:linux:deb` turns the portable folder into `goliath_1.2.0_amd64.deb`. Install it with `sudo apt install ./goliath_1.2.0_amd64.deb`; it places the app in `/opt/GOLIATH`, adds a `/usr/bin/goliath` command, and registers a desktop launcher. This step needs `dpkg-deb` and must run on Linux (including WSL). Set `GOLIATH_LINUX_DIR` and `GOLIATH_DEB_OUT` to override the input and output paths, and `GOLIATH_ARCH=arm64` for ARM64 builds.

Both builds bundle the Linux `cloudflared` binary and select it automatically instead of the Windows `.exe`. System-installed copies in `/usr/local/bin`, `/usr/bin`, `~/.local/bin`, or on `PATH` are also detected. Settings, credentials, memory, and session state live in `~/.config/goliath-dashboard/` (the XDG application-data directory); no Windows paths or registry access are used. Telemetry temperature uses `systeminformation` with a `/sys/class/thermal` fallback, and terminal/workflow/queue/cron commands run under `/bin/sh` with their own process groups so cancellation cannot signal the app itself.

Required desktop libraries on minimal distributions: `libgtk-3-0`, `libnss3`, `libasound2`, `libgbm1`, `libatk-bridge2.0-0`, `libxkbcommon0`, `libxcomposite1`, `libxdamage1`, `libxfixes3`, `libxrandr2`, `libpango-1.0-0`, `libcairo2`, `libdbus-1-3`.

## OpenCode setup

The dashboard **links to the OpenCode desktop app's own service** — the same version-matched CLI that the desktop app runs (`opencode serve --service`). On startup it calls `Service.discover()` to find that service and its credentials, so there is no version skew and no second database to manage. The header chip will read **OPENCODE ONLINE · linked** when attached this way.

If no service is running, the dashboard starts one itself using the version-matched CLI bundled with the desktop app (`%APPDATA%/ai.opencode.desktop/cli/<version>/opencode-cli.exe` on Windows, `~/.config/ai.opencode.desktop/cli/<version>/opencode-cli` on Linux; `serve --service`). It deliberately does **not** use the `opencode` binary on `PATH`, which is often an older, incompatible version. In this mode the chip reads **OPENCODE ONLINE · local**.

You need at least one working provider/model for OpenCode. The dashboard reuses the model from your most recently active session (so the model you already use in the desktop app just works), and lets you override it with:

```bash
set GOLIATH_MODEL=opencode/big-pickle   # providerID/modelID
```

If no provider/model is usable, the chat panel will start but messages will fail with an authentication/provider error. Fix the provider in the desktop app and press **New session** (or restart the dashboard); the link reconnects automatically.

Tool permission requests from OpenCode appear as a banner in the chat panel with **Allow once / Always / Reject** controls. Nothing is auto-approved.

> The dashboard only attaches to (or starts) OpenCode services — it never terminates the desktop app or an existing service when it exits.

## Model providers

The **AI Console** can be driven by OpenCode or by your own model endpoint. OpenCode remains the default; custom providers are configured in **Settings → Model Providers** and can be selected from the provider picker in the chat header or from the settings pane.

Four provider styles are supported:

| Protocol | Typical use | Auth header |
| --- | --- | --- |
| **OpenAI-compatible** | OpenAI, OpenRouter, Groq, Together, DeepSeek, Mistral, vLLM, llama.cpp, LM Studio, Ollama `/v1` | `Authorization: Bearer <key>` |
| **Anthropic Messages** | Anthropic Claude or an Anthropic-compatible proxy | `x-api-key` |
| **Google Gemini** | Gemini API or a compatible gateway | `x-goog-api-key` |
| **Ollama native** | Local or remote Ollama `/api/chat` | none |

Each provider also has a **Server type** label — **Hosted API**, **Local server**, or **Remote server**. This controls endpoint presets and how the connection is described in the UI; all connections are made from the **desktop host**, not from a remote browser.

For each provider you can set a display name, base URL, API key, model, system prompt, temperature, max tokens, timeout, streaming, and enabled state. **Test connection** calls the provider's model-list endpoint (with a one-token chat probe fallback) and populates the model picker with discovered IDs. **Discover models** refreshes that list without running a full test.

Configuration and keys are stored in `%APPDATA%/<install-folder>/goliath-providers.json` with restrictive file permissions. API keys are never returned in provider snapshots and are never sent to remote browsers; a saved key stays in place when you leave the key field blank. Custom-provider conversations use the same local chat memory, streaming renderer, interrupt button, and session browser as OpenCode.

Switching providers starts a fresh console session. Switching back to OpenCode reuses the existing OpenCode service and model-resolution logic. Remote sessions can view provider metadata but cannot add, edit, test, remove, or switch providers.

## Panels

### System vitals (2-second refresh)

- **CPU temp** — `systeminformation` thermal sensors, then LibreHardwareMonitor/OpenHardwareMonitor WMI, then the Windows ACPI thermal-zone counter. The gauge footer shows which source supplied the reading; it shows `--` only when no sensor is exposed.
- **GPU temp / load / VRAM** — `nvidia-smi` first (when NVIDIA drivers are present), then `systeminformation.graphics()` as a cross-platform fallback.
- **CPU load** — total processor utilization from `systeminformation.currentLoad()`, shown as a gauge with its own history.
- **RAM** — total, used, swap, and usage history via `systeminformation.mem()`.
- **Network** — download/upload speed and session totals from `systeminformation.networkStats()`, aggregated over active, non-virtual adapters. Loopback is excluded; the strip row names the adapter(s) used. The first sample after launch reads zero for speed because the OS counter has no previous value to subtract yet.
- **Domain status** — one tile monitors up to 20 HTTP(S) hosts added in **Settings → Telemetry**, showing UP/DOWN, latency, status/error, and the last check time. Checks run from the desktop on a configurable interval (60 seconds by default, 5-second timeout), with a refresh button for an immediate check. Remote clients can view the tile and its statuses, but cannot add/remove domains or trigger checks; monitoring configuration stays desktop-only.
- Sparklines keep a configurable number of samples (default 42) in memory.
- Refresh interval, temperature unit (°C/°F), and which metrics appear are all adjustable in **Settings → Telemetry**. CPU temperature, CPU load, GPU temperature/load, memory, and network can each be hidden; hiding every metric shows an empty-state hint instead of a blank panel.
- **Thermal alerts** have independent CPU and GPU warning/critical thresholds (75°C/90°C by default), a repeat delay, and an on/off switch per sensor. Thresholds are stored in °C and displayed in the selected unit. When a threshold is crossed, the matching gauge turns amber or red, the status bar shows a thermal warning/critical state, and a toast reports the reading and limit. Sparklines draw dashed warning/critical lines.

### OpenCode chat

- Streaming assistant text and reasoning via OpenCode events (`session.text.delta`, `session.reasoning.delta`).
- Tool activity indicator, interrupt button, new-session button.
- Sessions persist across restarts in `%APPDATA%/<install-folder>/goliath-state.json`.
- **Chat memory** keeps a local, searchable copy of conversations in `%APPDATA%/<install-folder>/goliath-chat-memory.json`, including assistant reasoning and tool-error messages. The history button (clock icon) in the chat header opens the memory browser: search all remembered messages, recall an older session, forget one session, or clear everything.
- Existing OpenCode session history is imported automatically on launch and whenever a remembered session is recalled, so conversations that predate this feature still appear.
- Markdown-lite rendering: bold, inline code, fenced code blocks.
- The provider picker in the chat header switches between OpenCode and configured custom providers without leaving the console.
- **Settings → OpenCode** sets the model override (`providerID/modelID`, blank = reuse your latest session model) and toggles the reasoning trace for OpenCode.
- **Settings → Model Providers** manages custom API/local/remote backends and toggles reasoning for those providers.
- Telegram messages can be relayed into this same agent through a dedicated OpenCode session so desktop and mobile conversations stay independent. Telegram replies follow the dashboard's streaming completion events.

### Terminal

The right-hand console has **AI CONSOLE** (OpenCode or a configured custom provider), **HERMES** (Hermes Agent gateway), **TELEGRAM** (two-way bot bridge), **TERMINAL**, **WORKFLOWS**, **CRON**, **QUEUE**, and **NEURAL** (memory/system visualizer) tabs. Switch with the tabs, the header terminal button, the gesture bindings, or **Ctrl + `**. The terminal runs a real local shell through the Electron main process — no browser sandbox.

Built-in commands:

| Command | Purpose |
| --- | --- |
| `help` | List built-in commands |
| `clear` / `cls` | Clear the screen (also Ctrl+L) |
| `cd <dir>` | Change directory (`cd -` returns to the previous one) |
| `pwd` | Print working directory |
| `history` | Show command history (↑/↓ to recall) |
| `echo <text>` | Print text |
| `goliath status` | Print a live telemetry summary |
| `goliath theme <cyan\|purple\|green\|amber>` | Change the dashboard accent |
| `exit` | Reset the terminal session |

Any other command runs in your system shell (`cmd.exe` on Windows, `/bin/sh` elsewhere) with output streamed back live. **Ctrl+C** cancels a running command. Use the toolbar to clear, cancel, or restart the shell.

> The terminal is a command shell, not a full pseudo-TTY: full-screen programs (editors, interactive installers/prompts) are not supported. **Settings → Terminal** controls access, font size, scrollback, and start directory.

### PROJECTS launcher and agent tools

The **PROJECTS** tab is a local project launcher. Use **Add folder** to pick a directory on the desktop host; each saved card stores the name, full path, notes, linked workflow, and last-opened time in `goliath-settings.json`. Cards can open the folder in Explorer, restart the GOLIATH terminal inside it, or run a linked workflow. Removing a card only removes the shortcut — it never deletes files.

The same tab also manages the two-way OpenCode bridge:

- **Skill Library** lists skills discovered from the OpenCode workspace. **LOAD** activates a skill in the current GOLIATH console session.
- **Tool Servers** lists configured MCP servers and lets you start/stop them from the desktop. **INSTALL GOLIATH** registers GOLIATH's own local MCP server with the running OpenCode service.
- GOLIATH MCP exposes safe tools for status/telemetry, domain checks, project listing/opening, workflow listing/running, terminal control, sanitized settings reads, and a small allowlisted settings patch. It binds only to `127.0.0.1`, uses a fresh random bearer token on every launch, and can be disabled with **Expose GOLIATH tools to OpenCode**.
- OpenCode skill and MCP changes are desktop-only. Remote browsers can view project cards and tool/skill status, but cannot add/remove projects, open local paths, activate skills, connect MCP servers, or change tool settings.

### Remote access (HTTPS and HTTP)

When the desktop app runs, it serves the entire dashboard over HTTPS from the Electron main process. You can also enable a separate plain-HTTP listener for devices that cannot trust the self-signed certificate. Both listeners share the same accounts, sessions, API routes, and authenticated WebSocket link — no separate server or tunnel is required.

1. Open **Settings → Remote** on the desktop and note the **HTTPS** LAN address (for example `https://10.0.0.250:8443`). To use HTTP instead, enable **HTTP access** and use its address (default `http://<host>:8080`).
2. For HTTPS, the self-signed certificate will produce a browser warning the first time. Use **Install certificate** in the Remote settings tab to download the certificate (`.crt`) and trust it on that device, or accept the warning once. HTTP needs no certificate.
3. Sign in with the initial credentials **`admin` / `password`**.
4. **You must set a new password before the dashboard opens.** This forced reset applies to the default admin and to every newly created or reset account.
5. Administrators and full-access users can add, remove, promote/demote, and reset users in **Settings → Remote → User management**. The last administrator cannot be deleted or demoted.

Details:

- The HTTPS listener uses a persistent self-signed TLS certificate stored in `%APPDATA%/<install-folder>/goliath-remote-cert.json`. **New certificate** regenerates it and restarts the listener.
- The HTTP listener is **off by default**. Enable it with **Settings → Remote → HTTP access** and set a separate **HTTP port** (default `8080`). It cannot use the HTTPS port. The status card shows both addresses and their LAN URLs.
- Authentication uses salted `scrypt` password hashes plus random session tokens in an `HttpOnly`, `SameSite=Strict` cookie. The cookie is marked `Secure` on HTTPS and intentionally not marked `Secure` on HTTP so sign-in works. Sessions expire after the configured lifetime (default 12 h); failed logins are rate-limited.
- All dashboard features work remotely over an authenticated WebSocket link — chat streaming, telemetry, terminal, gestures, Face ID, and settings. Commands still execute on the **host** machine. Browsers automatically use `wss://` over HTTPS and `ws://` over HTTP.
- The HTTP login screen shows **HTTP · UNENCRYPTED** instead of the TLS indicator. Treat HTTP as a convenience fallback, not a secure transport.
- Remote clients cannot minimize/close the desktop window, open the host log folder, or reset all settings (which would erase stored credentials). Telegram status and history are view-only; bot tokens, configuration, tests, sends, and history clearing are desktop-only. Model provider metadata is view-only; adding, editing, testing, removing, or switching providers and viewing provider keys are desktop-only. Voice recognition is desktop-only: remote browsers see the configuration but cannot enable it, change the wake word, start the microphone, or receive transcripts/audio. PROJECTS cards and tool status are view-only; opening folders, activating skills, and connecting MCP servers are desktop-only. Permission settings, listener settings, and OpenCode tool-approval mode are desktop-only.
- Remote accounts have three access levels. **user** can use the dashboard, **full access** adds account/certificate management, and **admin** keeps the same dashboard access plus the last-administrator safeguards. Choose the level when adding an account or change it from the user list in **Settings → Remote**.
- **Settings → Remote** controls both listeners: HTTPS on/off, HTTP on/off, LAN vs loopback binding, separate ports (defaults `8443` and `8080`), session lifetime, first-login password policy, certificate regeneration, and users. Changing these restarts the listeners immediately.

> Only expose these services on networks you trust. A remote account with dashboard access can run shell commands on the host through the terminal. Use **LOCAL** binding if you only want `https://127.0.0.1:8443` or `http://127.0.0.1:8080`. Prefer HTTPS whenever possible.

**Mobile browsers:** the remote console adapts to phone and tablet widths. The dashboard stacks into one column, the header status chips and console tabs scroll horizontally, Settings becomes a full-screen panel with a horizontal section bar, and form controls use touch-sized targets. Text fields render at 16 px to prevent iOS zoom-on-focus. Desktop-only boundaries still apply: gestures/Face ID, voice, provider credentials, local folders, tunnel controls, and host window actions remain unavailable from a phone; the terminal and chat still run on the host.

### Cloudflare Tunnel (public access)

GOLIATH bundles `cloudflared` and can create an outbound tunnel to a public URL — no inbound firewall rule, port forwarding, or static IP is needed. Everything is managed from **Settings → Cloudflare Tunnel**.

1. Enable **Settings → Remote → HTTP access** (default port `8080`). The tunnel connects to this local listener.
2. Open **Settings → Cloudflare Tunnel** and choose a mode:
   - **QUICK** — no account needed. Start the tunnel and copy the temporary `https://*.trycloudflare.com` address. The URL changes on every restart.
   - **TOKEN** — paste a tunnel token created in the Cloudflare dashboard (Zero Trust → Networks → Tunnels). Best for named tunnels with dashboard-managed ingress.
   - **FILE** — paste the tunnel credentials JSON (`AccountTag`, `TunnelSecret`, `TunnelID`) from a locally managed tunnel.
3. Click **START**. The status card shows the public URL, mode, local target, binary version, and the most recent error if the tunnel failed.
4. **STOP**, **RESTART**, and **OPEN** control the tunnel. **Auto-start** launches it with GOLIATH.

Details:

- The binary is bundled at `bin/cloudflared.exe` in the packaged app. If missing, GOLIATH falls back to a system install (`C:\Program Files (x86)\cloudflared\cloudflared.exe`) or `cloudflared` on `PATH`.
- Tokens and credentials are stored separately from normal settings in `%APPDATA%\goliath-dashboard\goliath-cloudflare.json`. They are never sent to remote browsers and cannot be read, changed, or used to start/stop the tunnel from a remote session — remote clients see status only.
- For TOKEN and FILE modes, set **Public hostname** to the DNS name routed to the tunnel and configure ingress in Cloudflare so the hostname forwards to `http://127.0.0.1:8080`. Quick tunnels ignore the hostname field and use **Target port** directly.
- WebSockets work through the tunnel without extra configuration. The browser always sees HTTPS, so the login indicator shows the TLS state; the Cloudflare-to-host leg runs inside the encrypted tunnel.
- A tunnel makes the dashboard publicly reachable. Enable **Cloudflare Access** with email OTP or another identity rule, change the default `admin / password` credentials immediately, and prefer the least-privileged remote roles.

> Shell access is exposed through the terminal. Treat a public tunnel like any other remote administration endpoint.

### Gesture interface

Powered by MediaPipe Hand Landmarker running locally (model + WASM are bundled in `dist/`). Click **Enable camera** to start tracking.

If more than one camera is connected, use the **camera source selector** in the top-right of the camera stage (or **Settings → Gestures → Camera source**) to choose which feed drives gestures and Face ID. The selection is remembered. Browser camera labels are hidden until permission is granted — click the refresh icon after the first camera start to reveal friendly names. Switching sources while the camera is live restarts the feed automatically.

| Gesture | Action |
| --- | --- |
| ✋ Open palm | System sweep / overview toast |
| ✊ Fist | Toggle **Air control** |
| ☝️ Point | Focus the chat composer |
| ✌️ Peace | Cycle focus between panels |
| 👍 Thumbs up | Send the current draft message |
| 🤏 Pinch | Select / click (when Air control is on) |

The table above shows the default bindings. Every gesture can be rebound in **Settings → Gestures → Action bindings**: choose a different action, rename the label shown on the gesture deck, and, where applicable, store a custom value. Available actions include focusing any panel, cycling focus, sending the current chat draft, clearing it, sending a preset OpenCode prompt, running a stored terminal command on the host, showing a custom toast, toggling Settings, cycling the accent theme, and air selection. Each binding has a **Test action** button and a **Reset binding** button.

**Air control** maps your index fingertip to an on-screen reticle; pinch to click the highlighted control. Sensitivity adjusts the pinch threshold. The **Peace** gesture cycles focus through vitals, chat, terminal, and the gesture deck.

Gesture detection requires same-gesture stability (default 5 frames) and a configurable cooldown (default 1.1 s) to prevent accidental repeats. **Settings → Gestures** controls the camera source, master switch, sensitivity, cooldown, stability frames, which gestures are active, per-gesture actions, and whether Air control starts with the camera.

### Voice commands (always listening)

Voice control is **off by default** and must be enabled explicitly in **Settings → Voice**. When enabled, the renderer keeps a continuous `SpeechRecognition` session alive, automatically restarting it if the browser pauses it. A visible **VOICE** chip in the header shows `LISTENING`, `WAKE`, `COMMAND`, or `ERROR` whenever voice is active, and a mic button in the chat composer can pause/resume it instantly.

Set any **wake word** you like (single words such as `goliath` or phrases such as `hey computer`) and tune sensitivity so close phonetic matches are accepted or rejected. Wake-word matching and the command parser run locally in the renderer. After the wake word, say a phrase such as:

- `open chat`, `open vitals`, `open terminal`, `open neural`, or `open telegram`
- `next panel`
- `send status report` or `ask what is my CPU temperature`
- `run goliath status` (when the terminal is enabled)
- `clear draft`, `send draft`, `open settings`, or `cycle theme`

Recognized phrases that are not built-in commands are sent to the AI Console as chat text (or placed in the draft if **Auto-send transcript** is off). Voice commands bypass the gesture-only master switch and Face ID gesture gate; normal panel and terminal permission checks still apply.

> **Privacy:** dictation uses the browser's Web Speech API. Wake-word detection is local, but the speech service may process audio off-machine while the listener is active. Use the header chip or composer mic button to stop listening. Voice settings and state are never available to remote browsers, and no audio or transcript is sent through the remote WebSocket.

### Text to speech (spoken output)

GOLIATH can read dashboard events aloud through a provider-agnostic `speak()` layer in `src/voice/speak.js`. Configure it in **Settings → Voice → Text to speech**. No API keys are stored, and every provider is free to use:

| Provider | Requirements | Notes |
| --- | --- | --- |
| **Browser voices** (default) | None | Web Speech API using installed system voices. Works offline; local voices never send text off-machine. Voice picker, language, rate, pitch and volume are supported. |
| **Puter.js neural voices** | Internet | Loads Puter.js on demand and calls `puter.ai.txt2speech()` — no API key. Puter uses a user-pays model. Choose Standard/Neural/Generative and an optional named voice/provider. |
| **Custom HTTP endpoint** | Your own server | POSTs `{ text, voice, language, rate, pitch, volume }` as JSON and plays the returned audio. Use it with a local edge-tts, Kokoro, or Piper server. |

If a non-browser provider fails, playback automatically falls back to local browser voices (configurable). Markdown and URLs are stripped before synthesis, and long replies are capped to keep speech responsive.

Spoken events are independently toggleable: **AI console replies**, **dashboard action confirmations**, **voice command acknowledgements**, and **thermal alerts** (off by default). Use **Test voice** / **Stop speech** in Settings to preview the current configuration.

> **Privacy:** Browser voices with a local voice selected are fully offline. Puter.js and custom endpoints send the spoken text to that provider. TTS runs in the renderer on whichever machine is viewing the dashboard, including remote sessions; it never requires or forwards API secrets.

### Face ID (operator recognition)

Powered by MediaPipe Face Landmarker running locally on the same webcam feed (model bundled in `dist/models/face_landmarker.task`). Enable it in **Settings → Face ID**, then enroll operators by name — the capture averages several frames of facial geometry so it tolerates small movements.

- Recognition derives a signature from ~478 facial landmarks normalized by eye spacing, so it is independent of camera distance and image scale.
- **No images are stored or transmitted.** Only the numeric signature is saved, locally in `%APPDATA%/<install-folder>/goliath-faces.json`.
- **Match threshold** tunes strictness. **Gate gestures** blocks all hand commands unless a recognized operator is in frame. **Show identity** displays the recognized operator in the gesture panel.
- Profiles can be renamed or removed at any time from the Face ID settings tab.

> Face recognition is a convenience lock, not a security boundary. Landmark geometry can be spoofed with a photo; do not rely on it to protect sensitive data.

## Settings

Click the gear icon in the header to open the full settings menu. Changes apply immediately and persist across reloads and restarts.

Use the **Search settings** field in the settings header to filter the section list by name or keyword — for example `tunnel`, `wake word`, `password`, `terminal`, or `theme`. Matching sections are jumped to automatically, and the field includes a clear button and full mobile-width layout.

| Section | Controls |
| --- | --- |
| **General** | Boot animation, scanline overlay, ambient glow, status bar, toast duration |
| **Permissions** | Full access preset, camera/microphone/terminal/local-folder/agent-tool/remote-console grants, OpenCode tool-approval mode (prompt or full access) |
| **Telemetry** | Refresh interval, temperature unit, history depth, CPU/GPU/RAM gauge visibility, CPU/GPU thermal alert switches, warning/critical thresholds, alert repeat delay |
| **OpenCode** | Model override, reasoning trace visibility, tool permission mode |
| **Model Providers** | Active backend selector, provider cards, protocol/server type, endpoint, API key, model discovery, system prompt, temperature, max tokens, timeout, streaming, enable/disable, connection tests |
| **Voice** | Always-listening switch, customizable wake word, speech language, wake sensitivity, confirmation chime, wake requirement, auto-send, silence timeout, max command length, header indicator |
| **Hermes Agent** | Connector switch, gateway URL/API key, model discovery, system prompt, temperature, max tokens, timeout, streaming, history depth, reasoning trace, connection test |
| **Telegram** | Bridge switch, bot token, allowed chat IDs, auto reply, poll interval, agent timeout, greeting/status text, connection test |
| **Gmail** | Google OAuth connection, read-only inbox stats, refresh/disconnect, header chip |
| **Chat Memory** | Save/restore memory, OpenCode history import, remembered-session and message limits |
| **Gestures** | Camera source, master switch, sensitivity, air-control default, cooldown, stability frames, per-gesture toggles, per-gesture action bindings with labels, values, test, and reset |
| **Face ID** | Recognition switch, match threshold, gesture gating, identity display, operator enrollment |
| **Terminal** | Shell access, font size, scrollback lines, start directory |
| **Remote** | HTTPS listener, optional HTTP listener, bind address, separate ports, session lifetime, certificate, user management |
| **Cloudflare Tunnel** | Quick/token/credentials modes, target port, public hostname, auto-start, start/stop/restart, public URL status; secrets are desktop-only |
| **Appearance** | Accent color (4 themes), render mode (2D Flat / 3D Spatial), neural motion, display resolution profile, target display selection, text size (Small/Normal/Large/XL), compact mode, interface scale |
| **About** | Build/platform info, log file access, OpenCode docs link |

**Settings → Permissions** provides one place to grant or revoke camera, microphone, terminal, local-folder, agent-tool, and remote-console access. **Enable full access** grants every capability and switches OpenCode tool approvals to automatic; individual toggles let you keep a narrower custom profile. Tool permission requests can also be switched between **PROMPT** (the default) and **FULL ACCESS** in the same panel or directly from the permission banner. Permission changes are desktop-only, and remote account levels do not override them.

**Appearance → Render mode** switches the whole deck between **2D Flat** (the classic interface) and **3D Spatial**, which adds perspective to the panels and enables animated memory/neural scenes. In 3D, **Neural motion** controls the automatic rotation and data-pulse animation.

### Neural core

The **NEURAL** tab visualizes the systems GOLIATH is actually connected to. Two live scenes are rendered from local data:

- **Memory constellation** — the memory core, each remembered chat session, and the most recent messages of each session, connected by edges. Selecting a session opens it in the AI Console.
- **Neural system** — the cortex plus live subsystems (OpenCode, Hermes, Telegram, Terminal, Workflows, Cron, Queue, Gestures, Face ID, Gmail, Remote), with links that reflect which features are enabled. Selecting a subsystem focuses or opens it.

In **3D Spatial** mode the scenes are projected with depth, rotate automatically (unless Neural motion is off), and can be dragged to orbit and scrolled to zoom. **2D Flat** mode renders the same data as a flat node map. The gesture binding **Focus neural core** and the automation panel target **Neural Core** can bring this view forward.

**Reset to defaults** in the footer restores every setting, including Telegram credentials. **Appearance → Display resolution** resizes the desktop window to a preset (Default, Fit display, HD, Full HD, Quad HD, or Ultra HD) and applies a recommended interface scale; larger presets are clamped to the current display. **Appearance → Text size** independently scales dashboard text (including chat, menus, gauges, and the terminal) from Small through XL without changing the window zoom. **Appearance → Display output** (or the footer monitor selector) moves the GOLIATH window to any connected display; remote browsers cannot move the host window. Remote browsers apply the same text scale. Settings live in `%APPDATA%/<install-folder>/goliath-settings.json` and are written by the Electron main process. The browser (Vite preview) build uses an in-memory mock with no persistence.

### Workflow console

The **Workflows** tab in the console stack runs lightweight automations on the host. A workflow is an ordered list of steps:

- **Notification** — pushes a toast to the dashboard
- **Shell command** — runs a command in the configured terminal start directory with a timeout
- **Focus panel** — switches the dashboard to AI Console, Hermes, Telegram Bridge, Terminal, Workflows, Cron, Queue, Neural Core, System Vitals, or Gesture Dock
- **Delay** — waits between steps

Workflows can be created, edited, reordered, enabled, run, stopped, and deleted from the tab. The panel shows each step’s live status/output and keeps the last 30 runs in history. Defaults live in `shared/workflows.json`; user workflows and history are stored in `%APPDATA%/<install-folder>/goliath-workflows.json`. Remote browsers can view workflow state, but editing and running are desktop-only.

### Cron console

The **Cron** tab schedules automations with standard five-field cron expressions (`minute hour day month weekday`). Schedules support `*` wildcards, lists, ranges, steps, and month/weekday names. Each job can trigger a notification, shell command, workflow, or panel focus.

Panel-focus jobs can target the Telegram Bridge as well as the other console panels. The editor includes expression presets, live validation, a plain-language description, and the next five calculated run times. Jobs can be paused/resumed, run immediately, edited, or deleted. The main process checks schedules every 15 seconds and keeps the last 50 runs with status, output, and trigger type. Defaults live in `shared/cronJobs.json`; user jobs and history are stored in `%APPDATA%/<install-folder>/goliath-cron.json`. Remote browsers can view schedules, but editing and running are desktop-only.

### Task queue

The **Queue** tab runs tasks sequentially or with up to four workers. Tasks can emit a notification, run a shell command, trigger a workflow, or focus a panel. Each task has a priority (P1–P5) and an attempt limit, and failed tasks retry automatically before being marked failed.

Panel-focus tasks can target the Telegram Bridge as well as the other console panels. Use the toolbar to pause/resume the queue or clear completed/cancelled tasks. Queued tasks can be reordered manually, edited, cancelled, requeued, or deleted. Concurrency and default retry count are configurable in the detail pane. Like the other automation tabs, remote browsers can view queue state, but all mutations are desktop-only.

### Hermes Agent connector

The **Hermes** tab links to [Hermes Agent](https://hermes-agent.nousresearch.com/) through its OpenAI-compatible gateway. Start Hermes with `API_SERVER_ENABLED=true` and `API_SERVER_KEY=your-secret-key`, run `hermes gateway`, then open **Settings → Hermes Agent** and enter the gateway URL (default `http://127.0.0.1:8642/v1`) and the same API key. **Test gateway** calls `/v1/models` and populates the model picker.

Chat sessions are stored locally in `%APPDATA%/<install-folder>/goliath-hermes.json`, and messages stream into the dashboard with reasoning, tool progress, and stop control. The gateway API key is kept in the Electron main process and attached as a `Bearer` header; it is never sent to the renderer or remote clients. Remote browsers can inspect Hermes session state, but cannot configure the connector, change sessions, or send directives.

### Telegram bridge

The **TELEGRAM** tab provides two-way communication through the official Telegram Bot API. Create a bot with [@BotFather](https://t.me/BotFather), copy its token, open **Settings → Telegram**, enable the bridge, and paste the token. **Test bot** calls `getMe`; when enabled, the Electron main process polls `getUpdates` and delivers messages to the dashboard in real time.

- Ordinary Telegram messages are sent to a dedicated OpenCode session titled **Telegram Bridge**, and the completed agent reply is delivered back to the same chat with `sendMessage`. Long replies are split at safe boundaries to stay under Telegram's message limit.
- Set **Allowed chat IDs** to a comma- or space-separated list of Telegram chat IDs to restrict who can drive the bot. Leaving it blank accepts any chat, so restrict it before sharing the bot.
- Commands: `/ping` returns the greeting/status text, `/status` returns live CPU/GPU/RAM and agent state, and `/panel <name>` focuses a dashboard panel (`chat`, `hermes`, `telegram`, `terminal`, `workflow`, `cron`, `queue`, `neural`, `vitals`, or `gesture`).
- The panel can also send messages from the desktop, shows incoming/outgoing history, and has quick command buttons. Messages and the Telegram update offset are stored in `%APPDATA%/<install-folder>/goliath-telegram.json`.
- The bot token is stored in the desktop settings file but blanked in every settings payload sent to remote clients. Configuration, tests, sends, and history clearing are desktop-only; remote browsers can view status and history.

> Only one process can poll a Telegram bot at a time. Disable the bridge here (or stop the other client) if Telegram returns `409 Conflict` about another `getUpdates` listener.

### Gmail connection

**Settings → Gmail** links a Google account using OAuth 2.0 with PKCE and a read-only Gmail scope. Create a Google Cloud OAuth client of type **Desktop app**, add `http://127.0.0.1:49211/callback` as an authorized redirect URI, then paste the Client ID and Client Secret into the Gmail settings. Selecting **Connect Gmail** opens the Google consent screen in your browser; the local callback server receives the authorization code on port 49211 and stores refresh/access tokens on the host only.

The header chip shows connection state and unread count. **Refresh** reloads inbox metadata; **Disconnect** removes stored tokens. Connecting and disconnecting are desktop-only; remote sessions can view status but cannot change credentials or the link. Tokens are stored in `%APPDATA%/<install-folder>/goliath-gmail.json`.

## Platform notes

- Windows GPU telemetry works out of the box with NVIDIA drivers. CPU temperature first uses `systeminformation`, then LibreHardwareMonitor/OpenHardwareMonitor WMI, then the Windows thermal-zone performance counter. If a machine exposes no thermal sensor, the gauge shows `--`; installing LibreHardwareMonitor with its WMI interface enabled gives the most accurate CPU-package reading.
- Linux/macOS use `systeminformation` sensors where available.
- The webcam models (hand + face) and WASM files are bundled locally; no runtime internet connection is required after install.
- Logs: `%APPDATA%/<install-folder>/goliath.log`. Settings: `%APPDATA%/<install-folder>/goliath-settings.json`. Face profiles: `%APPDATA%/<install-folder>/goliath-faces.json`. Chat memory: `%APPDATA%/<install-folder>/goliath-chat-memory.json`. Workflows: `%APPDATA%/<install-folder>/goliath-workflows.json`. Cron schedules: `%APPDATA%/<install-folder>/goliath-cron.json`. Task queue: `%APPDATA%/<install-folder>/goliath-queue.json`. Hermes sessions: `%APPDATA%/<install-folder>/goliath-hermes.json`. Model providers and keys: `%APPDATA%/<install-folder>/goliath-providers.json`. Telegram bridge state: `%APPDATA%/<install-folder>/goliath-telegram.json`. Gmail tokens: `%APPDATA%/<install-folder>/goliath-gmail.json`. Remote users: `%APPDATA%/<install-folder>/goliath-users.json`. TLS certificate: `%APPDATA%/<install-folder>/goliath-remote-cert.json`.
- The install folder and user-data folder keep their original names so existing installations upgrade in place. On first launch after rebranding, legacy `*.log` and `*-*.json` files in that folder are copied to their `goliath-*` equivalents without removing the originals.
- If `8443` or `8080` is taken, change **Settings → Remote → HTTPS port** or **HTTP port**. Allow the configured port through Windows Firewall for LAN access.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `OPENCODE: ERROR` in header | Make sure the OpenCode desktop app is running (so its service is discoverable), fix the provider in the desktop app, then restart the dashboard. Check the log file for details. |
| A custom provider shows `NOT TESTED` or fails | Open **Settings → Model Providers**, confirm the base URL and model, enter the correct API key, and run **Test connection**. Check `goliath.log` for the provider's error response. |
| Custom provider chat returns an authentication error | For OpenAI-compatible servers use a Bearer token; for Anthropic use `x-api-key`; for Gemini use `x-goog-api-key`. Local Ollama needs no key. Leave the key field blank to keep a saved key. |
| Model discovery returns no models | Some gateways disable `/models`; the dashboard falls back to a one-token chat probe. If that also fails, type the model ID manually. |
| Hermes shows `NOT CONFIGURED` | Enable the connector in **Settings → Hermes Agent**, verify the gateway URL, and confirm `API_SERVER_ENABLED=true` / `API_SERVER_KEY` were set before starting `hermes gateway`. |
| Hermes shows `READY` but chat fails | Run **Test gateway**; check the API key, model ID, and the `goliath.log` entry for the gateway error. |
| Telegram shows `NOT CONFIGURED` | Enable **Settings → Telegram**, paste the full token from `@BotFather`, and run **Test bot**. |
| Telegram polling stops with `409 Conflict` | Another process is calling `getUpdates` for the same bot token. Stop that client or disable one of the listeners. |
| Telegram replies never arrive | Check **Auto reply**, confirm the OpenCode service is online, and verify the allowed chat ID list includes your chat. |
| Camera shows `CAMERA OFFLINE` | Allow camera access when prompted, or check that no other app is using it. |
| `VISION STANDBY` never activates | Verify `dist/models/hand_landmarker.task` and `dist/wasm/` exist; rerun `npm run postinstall`. |
| Face ID shows `UNAVAILABLE` | Verify `dist/models/face_landmarker.task` exists; rerun `npm run postinstall`. The model only loads while the camera is active and Face ID is enabled. |
| Enrollment says "No face detected" | Look directly at the camera with even lighting and retry — enrollment needs ~6 clear frames. |
| Face ID rarely recognizes me | Lower **Match threshold** in Settings, or re-enroll with several well-lit samples. |
| CPU gauge shows `--` | No thermal sensor is exposed. On Windows, install LibreHardwareMonitor with WMI enabled; otherwise the dashboard falls back to the ACPI thermal-zone counter. GPU data uses `nvidia-smi` when available. |
| Remote page shows a certificate warning | Download and trust `goliath-remote.crt` from **Settings → Remote**, or accept the warning once per device. |
| Cannot reach the LAN address from another device | Check the Windows Firewall rule for the configured port, confirm **LAN** binding is selected, and verify both devices are on the same network. |
| HTTP address is `OFFLINE` | Open **Settings → Remote** on the desktop and enable **HTTP access**. Confirm the HTTP port differs from the HTTPS port and is not already in use. |
| HTTP login says the page is not secure | Expected — HTTP mode does not use TLS. Use the HTTPS address when you need encrypted traffic. |
| Forgot the remote password | On the desktop app, use **Settings → Remote → Reset password** for that user (admin required). |
| Tunnel shows `BINARY not found` | Rebuild the package so `bin/cloudflared.exe` is included, or install cloudflared system-wide / set a custom binary path in the tunnel config. |
| Tunnel says `cloudflared exited with code 1` | Open the status card's log lines: check the token/credentials, confirm the hostname DNS points to the tunnel, and verify the local HTTP listener is running on the target port. |
| Public tunnel URL is unreachable | Wait a few seconds for DNS propagation, confirm **HTTP access** is enabled locally, and check Cloudflare Access rules are not blocking your identity. |
| A feature says access is disabled in Permissions | Open **Settings → Permissions** on the desktop and enable that capability, or select **Enable full access**. |
| Remote account cannot manage users or the certificate | Promote the account to **full access** or **admin** in **Settings → Remote → User management** on the desktop. |
| OpenCode permission prompts are repetitive | Set **Settings → Permissions → OpenCode tool approvals** to **FULL ACCESS**, or choose **Full access** on the prompt itself. |
