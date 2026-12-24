# RelayDesk — Personal AI Agent Desktop Platform

Phase 0 foundation of the approved Personal AI Agent Desktop Platform specification (24 December 2026).

**Current milestone:** Tauri 2 desktop shell, React + TypeScript + Tailwind frontend, managed local Node.js runtime, SQLite persistence, local settings, and runtime logs.

> Phase 0 is intentionally not an AI chat or agent release. RelayRouter, model switching, tool calling, MCP, skills, plugin installation, workspace editing, and Multi-Agent are later milestones. Their navigation items are roadmap placeholders, not implemented capabilities.

## Stack

- Desktop: Tauri 2 (Rust host)
- Frontend: React 19.3, TypeScript, Vite 8, Tailwind CSS 4
- Local backend: Node.js 22.16+ with TypeScript source, compiled to JavaScript for packaged builds
- Database: SQLite through Node's built-in `node:sqlite` module
- Runtime protocol: newline-delimited JSON over child-process stdin/stdout; runtime diagnostics go to a local log file
- Persistence: Tauri app-data directory, `agent-platform.sqlite3`, and `logs/runtime.log`

## Development prerequisites (Windows)

1. Windows 10/11 x64.
2. Node.js 22.16 or newer (the Windows build script packages the latest Node 22 x64 executable), plus npm.
3. Rust stable with the MSVC toolchain (`rustup` and the MSVC target).
4. Visual Studio Build Tools with **Desktop development with C++** and a Windows SDK.
5. Microsoft Edge WebView2 Runtime.
6. Git (recommended).

Official setup references:

- https://v2.tauri.app/start/prerequisites/
- https://rustup.rs/
- https://visualstudio.microsoft.com/visual-cpp-build-tools/

Run the prerequisite check:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\bootstrap-windows.ps1
```

## One-click start on Windows

1. Install the prerequisites listed below (Node.js 22.16+, Rust stable/MSVC, Visual Studio Build Tools with the Desktop development with C++ workload, Windows SDK, and WebView2 Runtime).
2. Extract the project ZIP.
3. Double-click `START.bat` in the project root.

`START.bat` checks Node.js/npm and Rust/Cargo, installs npm dependencies on first launch, and starts `tauri dev`. Keep its terminal window open while using RelayDesk. It does not silently install system-wide prerequisites.

## Install and run in development

```powershell
npm install
npm run runtime:test
npm run check
npm run tauri:dev
```

The Tauri host starts the Node runtime as a managed child process. In development it uses the `node` executable from PATH; no separate runtime terminal or manually operated bridge is needed. Runtime requests use a small JSON-line protocol over stdin/stdout.

To preview only the frontend in a browser (without the native backend):

```powershell
npm run dev
```

The browser preview will show the runtime as unavailable because the Tauri IPC host is not present.

## Build Windows installers

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

The script installs npm dependencies, runs runtime tests and the frontend type check, prepares the runtime resources, then invokes `tauri build`.

`prepare-runtime.ps1` compiles the TypeScript runtime to JavaScript, copies `main.js` and `core.js`, downloads the official Node.js 22 Windows x64 executable into `src-tauri/resources/runtime/node.exe`, and verifies the official SHA-256 checksum. The executable is a generated build resource and is intentionally not committed to Git. The release bundle contains the Node runtime, avoiding a separate Node installation on end-user machines. TypeScript stripping is used only for development and tests; packaged builds run compiled JavaScript.

Installer output is expected under:

```text
src-tauri/target/release/bundle/
```

## Runtime data

The Rust host resolves the platform application-data directory and passes it to the managed Node process. The runtime creates:

```text
<AppData>/com.personalagent.relaydesk/
├── agent-platform.sqlite3
├── agent-platform.sqlite3-shm
├── agent-platform.sqlite3-wal
└── logs/
    └── runtime.log
```

The SQLite database currently stores app settings, schema migration metadata, and bounded app event summaries. Secrets are not used or stored in Phase 0. Later provider credentials must use secure OS credential storage; they must not be stored as plaintext in SQLite.

## Runtime methods available in Phase 0

The frontend can invoke the Rust command `runtime_request` with one of these methods:

- `runtime.health`
- `system.info`
- `settings.get`
- `settings.update` with `{ "patch": { ... } }`
- `events.recent` with an optional `limit`
- `app.log` with bounded `eventType` and `summary`

Settings are validated and persisted transactionally. Unknown keys and invalid values are rejected.

## Tests

```powershell
npm run runtime:test
npm run check
npm run build
```

The built-in Node test suite covers the stdio protocol, database initialization, default settings, runtime health, setting validation, persistence across database reopen, event logging, and the 1,000-event retention limit. The runtime uses Node’s built-in `node:sqlite` API, which currently reports an experimental-feature warning on the Node 22 line; reassess its stability before a long-term production release.

## Current verification boundary

This delivery was prepared in a Linux build container with Node.js 22.16.0. Runtime tests can be executed there, but Rust/Cargo and the Windows MSVC/WebView2 toolchain are not installed in that container. Therefore the Rust/Tauri native compilation and final Windows installer must be verified on a Windows development machine using the build script above. No Windows installer is claimed as already built.

See [`docs/PHASE-0-REPORT.md`](docs/PHASE-0-REPORT.md) for the handoff and test report.
