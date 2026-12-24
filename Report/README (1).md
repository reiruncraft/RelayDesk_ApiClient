# RelayDesk — Personal AI Agent Desktop Platform

RelayDesk is a local-first Windows desktop foundation for a multi-model AI workspace. The current source milestone includes **Phase 0 (desktop foundation)** and **Phase 1 (RelayRouter AI Chat Core)**. Later phases — Single Agent, MCP, Skills, Plugins, Workspace tools, and Multi-Agent — remain planned modules and are not represented as already working.

## Phase 1 capabilities

- RelayRouter API key input, save, replace, and remove from **Settings → AI provider · RelayRouter**.
- API key is stored in the operating system credential store (Windows Credential Manager on Windows), not in SQLite, app settings, `.env`, or logs.
- Default OpenAI-compatible Base URL: `https://relayrouter.io/v1`.
- Test connection and model discovery from `GET /v1/models`.
- Select a default model and use it in AI Chat.
- Stream completions from `POST /v1/chat/completions` using Server-Sent Events.
- Persist conversations and messages in SQLite; each turn records the selected model.

## Stack

- Desktop: Tauri 2 (Rust host)
- Frontend: React 19 + TypeScript + Vite + Tailwind CSS
- Local backend: managed Node.js 22 runtime, communicating with Tauri through newline-delimited JSON over stdin/stdout
- Database: SQLite using Node's built-in `node:sqlite`
- Secret storage: Rust `keyring` crate; Windows Credential Manager on Windows
- Provider adapter: Node built-in `fetch`, OpenAI-compatible RelayRouter endpoints

## Windows prerequisites

1. Windows 10/11 x64.
2. Node.js 22.16 or newer and npm.
3. Rust stable with target `x86_64-pc-windows-msvc`.
4. Visual Studio Build Tools with **Desktop development with C++**, MSVC x64/x86 tools, and a Windows 10/11 SDK.
5. Microsoft Edge WebView2 Runtime.

Official setup:

- Tauri prerequisites: https://v2.tauri.app/start/prerequisites/
- Rustup: https://rustup.rs/
- Visual Studio C++ Build Tools: https://visualstudio.microsoft.com/visual-cpp-build-tools/
- WebView2: https://developer.microsoft.com/microsoft-edge/webview2/

## One-click start on Windows

1. Extract the complete ZIP.
2. Double-click `START.bat` in the project root.
3. Keep the terminal open while RelayDesk is running.

The launcher checks Node/npm, Rust/Cargo, initializes the Visual Studio x64 build environment, installs npm dependencies when needed, and starts Tauri development mode. It does not silently install system-wide prerequisites.

If starting from a command prompt manually, initialize the MSVC environment first:

```cmd
call "D:\Development\Microsoft Visual Studio\18\BuildTools\Common7\Tools\VsDevCmd.bat" -arch=amd64 -host_arch=amd64
cd /d "PATH_TO_EXTRACTED_PROJECT\personal-ai-agent-platform"
START.bat
```

## Install and run manually

```powershell
npm install
npm run runtime:test
npm run check
npm run tauri:dev
```

To build Windows installers:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

Installer output is expected under `src-tauri/target/release/bundle/`.

## Connect RelayRouter

1. Create an API key at https://relayrouter.io/dashboard.
2. Open RelayDesk → **Settings** → **AI provider · RelayRouter**.
3. Keep `https://relayrouter.io/v1` as the Base URL unless connecting to another OpenAI-compatible gateway.
4. Paste the key and click **Save API key**.
5. Click **Test connection**. The result reports the number of models available to that key.
6. Open **AI Chat**, choose a model, and send a test prompt.

RelayRouter API reference: https://relayrouter.io/docs/api-reference

The API key is saved natively by the Rust host. At startup, the host loads it from the OS credential store and passes it to the managed Node process over private stdio for in-memory use. The release bundle includes `main.js`, `core.js`, and `provider.js`. React receives only whether a key is configured; it cannot retrieve the saved value. Provider request parameters and credentials are not written to the runtime log.

## Runtime data

The database and logs live in the Tauri application data directory:

```text
<AppData>/com.personalagent.relaydesk/
├── agent-platform.sqlite3
├── agent-platform.sqlite3-shm
├── agent-platform.sqlite3-wal
└── logs/
    └── runtime.log
```

SQLite stores appearance preferences, provider Base URL/default model, conversation metadata, messages, and bounded event summaries. It does **not** store provider API keys.

## Current implementation boundaries

- Phase 1 implements direct RelayRouter chat, not agent tool execution.
- Ask/Plan/Code/Agent/Debug policy, Single Agent loop, MCP, Skills, Plugin system, local workspace execution, and Multi-Agent remain in later phases.
- Stop/cancel and automatic retry are not implemented in Phase 1.
- The runtime serializes its IPC requests. While a streaming response is running, other runtime requests wait.
- Real RelayRouter verification requires the user's own API key; mocked tests do not claim a live request succeeded.

## Tests and verification

Run:

```powershell
npm run runtime:test
npm run check
npm run build
```

The runtime Node test suite currently contains 11 tests covering stdio, database settings, conversation persistence, provider URL validation, Bearer authentication, model normalization, SSE streaming, and credential-required behavior. See [`docs/PHASE-1-REPORT.md`](docs/PHASE-1-REPORT.md) and [`docs/PHASE-0-REPORT.md`](docs/PHASE-0-REPORT.md).

The delivery container passed all 11 runtime tests and TypeScript/TSX syntax transpilation. Full npm typecheck/build, native Rust/Tauri compilation, Windows Credential Manager round-trip, installer verification, and a live RelayRouter API call still require verification on Windows with dependencies installed and the user's own API key.
