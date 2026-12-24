# RelayDesk — Personal AI Agent Desktop Platform

RelayDesk is a local-first Windows desktop workspace for multi-model AI and controlled local agent execution. This source milestone includes **Phase 0 (desktop foundation), Phase 1 (RelayRouter AI Chat Core), Phase 2 (Single Agent), and Phase 3 (local MCP Runtime)**. Skills, Plugins, advanced Workspace UI, and Multi-Agent remain later phases.

## Phase 1 — AI Chat Core

- RelayRouter API key input, save, replace, remove, and connection test.
- API key is stored in Windows Credential Manager, not SQLite, settings, `.env`, or logs.
- OpenAI-compatible Base URL: `https://relayrouter.io/v1`.
- Model discovery via `GET /v1/models`.
- Streaming chat via `POST /v1/chat/completions`.
- Conversations and messages persist in SQLite.

## Phase 2 — Single Agent

- Five work modes: Ask, Plan, Code, Agent, and Debug.
- Bounded agent loop: maximum 8 model steps, 16 tool calls, and 180 seconds per provider step.
- OpenAI-compatible streamed tool-call parsing.
- Workspace-scoped tools: list files, read text files, search files, and write text/code/document files.
- Ask, Plan, and Debug expose read-only tools. Code and Agent may write only inside the configured workspace.
- Existing files are backed up under `.relaydesk/backups/` before replacement.
- Agent run history and activity events persist in SQLite.
- Context inspector shows message count and estimated tokens. The runtime selects at most 80 recent messages and caps included text at about 100,000 characters.
- Stop cancels the active provider request; Retry reruns the most recent user task.

### Workspace tool safety

Workspace root must be explicitly set in AI Agent before workspace tools are offered. Paths are relative to that root. Path traversal and symbolic links are blocked. `.git`, `node_modules`, `.relaydesk`, build output, environment files, and common credential files are excluded (directory exclusions are case-insensitive). Only an allowlist of text/code/document extensions can be read or written. Shell execution is deliberately not available in Phase 2.


## Phase 3 — MCP Runtime

- Local MCP `stdio` server manager: add, connect, disconnect, enable/disable, refresh, and remove.
- Discover MCP tools, paginate tool lists, inspect input schemas, and refresh after tool-list-change notifications.
- Support modern MCP protocol discovery (`2026-07-28`) with a legacy `initialize` fallback (`2025-11-25`).
- New tools are disabled for Agent use by default. Agent-initiated MCP calls require one-time approval by default.
- Manual tool tests require an explicit Run once action and are blocked for disabled tools.
- Import Claude Desktop `mcpServers` configuration with a preview. Environment secret values are excluded from preview and must be re-entered.
- MCP environment secrets are stored in Windows Credential Manager. Server metadata, discovered tools, status, and bounded audit events are stored in SQLite.
- Unexpected MCP process exit marks the server as errored and removes the stale connection.

### Phase 3 scope limits

Phase 3 implements local stdio transport and MCP tools. Remote Streamable HTTP, resources, prompts, sampling, roots, elicitation, and MCP OAuth flows are not included yet. An MCP server runs as a local child process with the permissions of the current Windows user; connect only trusted servers.

## Stack

- Desktop: Tauri 2 (Rust host)
- Frontend: React 19 + TypeScript + Vite + Tailwind CSS
- Local backend: managed Node.js 22 runtime over newline-delimited JSON on stdio
- Database: SQLite via Node's built-in `node:sqlite`
- Secret storage: Rust `keyring` crate; Windows Credential Manager on Windows
- Provider: OpenAI-compatible RelayRouter adapter using built-in `fetch`

## Windows prerequisites

1. Windows 10/11 x64.
2. Node.js 22.16 or newer and npm.
3. Rust stable with target `x86_64-pc-windows-msvc`.
4. Visual Studio Build Tools with **Desktop development with C++**, MSVC x64/x86 tools, and a Windows 10/11 SDK.
5. Microsoft Edge WebView2 Runtime.

Official setup: [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/), [Rustup](https://rustup.rs/), [Visual Studio C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).

## One-click start on Windows

1. Extract the complete ZIP.
2. Double-click `START.bat` in the project root.
3. Keep the terminal open while RelayDesk is running.

The launcher checks Node/npm, Rust/Cargo, initializes the Visual Studio x64 build environment, installs npm dependencies only when the local Tauri dependency is missing, compiles the managed runtime, and starts Tauri development mode. It does not silently install system-wide prerequisites.

If starting manually:

```cmd
call "D:\Development\Microsoft Visual Studio\18\BuildTools\Common7\Tools\VsDevCmd.bat" -arch=amd64 -host_arch=amd64
cd /d "PATH_TO_EXTRACTED_PROJECT\personal-ai-agent-platform"
START.bat
```

## Connect RelayRouter

1. Create an API key at https://relayrouter.io/dashboard.
2. Open RelayDesk → Settings → AI provider · RelayRouter.
3. Keep `https://relayrouter.io/v1` as the Base URL unless using another trusted OpenAI-compatible gateway.
4. Paste the key and click **Save API key**.
5. Click **Test connection**.
6. Open AI Agent, choose a model, and send a task.

The Rust host loads the key from Windows Credential Manager into the managed Node runtime's memory. React receives only whether a key is configured. Credentials and raw provider request payloads are not written to logs.

## Configure a workspace

In **AI Agent → Active Workspace**, enter an absolute folder path, such as:

```text
D:\Development\MyProject
```

Click **Set folder**. The path is stored in SQLite settings. Use Ask/Plan/Debug for read-only inspection. Use Code/Agent only when you intend to allow text/code files to be changed. Existing files get a backup under the workspace's `.relaydesk\backups` folder.

## Local data

Tauri application data is stored under the Windows application data directory, normally:

```text
%APPDATA%\com.personalagent.relaydesk\
├── agent-platform.sqlite3
├── agent-platform.sqlite3-shm
├── agent-platform.sqlite3-wal
└── logs\runtime.log
```

SQLite contains preferences, provider Base URL/default model, conversations/messages, agent runs, and bounded tool activity summaries. The provider API key is not stored there.

Workspace outputs are written into the selected project folder, not the app-data directory. Phase 1/2 do not automatically export every chat as Markdown; conversations remain in SQLite. Markdown export can be added as a separate feature.

## Commands

```powershell
npm install
npm run runtime:test
npm run check
npm run build
```

Prepare the bundled Node runtime and Windows installer:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

## Verification boundaries

See [`docs/PHASE-3-REPORT.md`](docs/PHASE-3-REPORT.md), [`docs/UPGRADE-FROM-PHASE-2.md`](docs/UPGRADE-FROM-PHASE-2.md), and [`docs/MCP-WINDOWS-SETUP.md`](docs/MCP-WINDOWS-SETUP.md) for implementation details, upgrade steps, Windows server setup, and verification boundaries. The runtime test suite can run without making live RelayRouter requests by using a mocked SSE endpoint. Native Tauri compilation, Windows Credential Manager round-trip, real live API billing, and full Windows installer testing must be verified on a Windows development machine.
