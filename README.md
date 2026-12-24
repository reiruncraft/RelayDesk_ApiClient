# RelayDesk — Personal AI Agent Desktop Platform

**Release:** 0.7.0 · **Milestone:** Phase 6 — Advanced Workspace

RelayDesk is a local-first Windows desktop workspace for multi-model AI, a bounded Single Agent, MCP tools, skills, plugins, and local project development.

## Current capabilities

- **AI Chat Core:** RelayRouter-compatible provider settings, secure API key storage in Windows Credential Manager, model discovery, streaming chat, and persistent conversations.
- **Single Agent:** Ask, Plan, Code, Agent, and Debug modes; bounded tool loop; stop/retry; workspace read/write tools; skill lazy loading and approved MCP tool calls.
- **MCP Runtime:** local stdio server lifecycle, tool discovery, per-tool permissions, approval, Claude Desktop-style consolidated `mcp_config.json`, secret placeholders, and import preview.
- **Skills Library:** multi-skill scan/preview/install from local folders, ZIP, and Git/GitHub URLs; selected install; update and enable/disable.
- **Plugin System:** multi-plugin scan/preview/install; manifest and permission review; dependencies; update, rollback, enable/disable, and uninstall.
- **Advanced Workspace:** multiple registered project folders, project explorer, text editor, before/after diff review, safe file saves with backups, project-specific Agent context, text search, and managed terminal process runner.

## Phase 6 notes

- Workspace does not move or copy source folders. It registers existing absolute folder paths.
- The current editor is a lightweight built-in text editor; Monaco is not bundled in this release.
- The terminal is a confirmed, one-shot direct process runner (`shell: false`), not an interactive shell or PTY.
- Terminal commands are not exposed as autonomous Agent tools in this phase.
- File access blocks secrets, private keys, symbolic links, internal dependency folders, traversal, and unsupported binary files.

## Requirements

- Windows 10/11 x64
- Node.js 22.16 or newer and npm
- Rust stable (MSVC target)
- Visual Studio Build Tools with **Desktop development with C++**, MSVC x64/x86 tools, and Windows SDK
- Microsoft Edge WebView2 Runtime

## Start

Double-click `START.bat`. It checks prerequisites, initializes the Visual Studio x64 build environment, skips npm installation when dependencies are already present, and runs the Tauri development app.

For the first setup only, dependencies may need to be installed with `npm install` if `node_modules` is absent or no longer matches the package.

## Upgrade from Phase 5

Extract the Phase 6 ZIP into a new folder, then copy the complete `node_modules` folder from Phase 5 into the new folder. No npm dependency was added in this phase. Open `START.bat` from the Phase 6 folder. Do not merge old source folders over the new project.

## Documentation

- `docs/PHASE-6-REPORT.md`
- `docs/UPGRADE-FROM-PHASE-5.md`
- `docs/WORKSPACE-WINDOWS-SETUP.md`
- Earlier phase reports and MCP / Skills / Plugin references remain in `docs/`.
