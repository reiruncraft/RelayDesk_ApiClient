# RelayDesk — Personal AI Agent Desktop Platform

**Release:** 0.5.0 · **Milestone:** Phase 4 — Skills Library + consolidated MCP configuration

RelayDesk is a local-first Windows desktop workspace for multi-model AI, controlled agent execution, MCP tools, and reusable skills. It uses Tauri 2, React + TypeScript, a managed local Node.js runtime, and SQLite.

## What is included

- **Phase 0 — Foundation:** Tauri desktop shell, managed local Node runtime, SQLite settings, runtime health, and logs.
- **Phase 1 — AI Chat Core:** RelayRouter-compatible provider adapter, secure API key storage, model discovery/switching, streaming chat, and persisted conversations.
- **Phase 2 — Single Agent:** Ask, Plan, Code, Agent, and Debug modes; workspace-scoped file tools; bounded execution; cancellation; and backups before replacing files.
- **Phase 3 — MCP Runtime:** local stdio MCP servers, protocol negotiation, tool discovery, tool permissions, approval prompts, Claude Desktop import preview, and activity logs.
- **Phase 4 — Skills Library:** import Agent Skills folders/ZIP/Git sources, parse SKILL.md, enable/disable/update/remove, and lazy-load relevant skill instructions/references.
- **Phase 4 — Unified MCP config:** one editable Claude-shaped `mcp_config.json` file for all local server definitions, with Validate and Save & Sync actions.

## Windows prerequisites

- Windows 10/11 x64.
- Node.js 22.16 or newer and npm.
- Rust stable with `x86_64-pc-windows-msvc` target.
- Visual Studio Build Tools with **Desktop development with C++**, MSVC x64/x86 tools, and Windows 10/11 SDK.
- Microsoft Edge WebView2 Runtime.
- Git for installing Skills from Git repositories.

See the Tauri Windows prerequisites: https://v2.tauri.app/start/prerequisites/

## Start development app

Double-click `START.bat` from the project root. The launcher checks Node, Rust, MSVC, and the linker. It skips `npm install` when `node_modules\.bin\tauri.cmd` already exists. Keep the terminal open while the development app runs.

If dependencies are missing, run `npm install` once from the project root. For normal launches, do not extract a new ZIP each time; use one persistent folder.

## Runtime commands

```powershell
npm run runtime:test
npm run check
npm run tauri:dev
```

Build a Windows installer from PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
```

The release script installs dependencies, runs runtime tests and type-checks, compiles/copies the Node runtime resources (including `skills.js`), then builds the Tauri installer. Check `src-tauri\\target\\release\\bundle` for the generated installer.

## Skills Library

Open **Skills Library** and import from a local folder, ZIP, or HTTPS/SSH Git URL. Each package must contain `SKILL.md` at its root or under one unambiguous nested folder. Review the skill before enabling it. Only enabled skill metadata is added to the agent catalog; full instructions and supporting references are loaded lazily. Scripts are stored but never executed automatically.

See `docs/SKILLS-WINDOWS-SETUP.md` and `docs/PHASE-4-REPORT.md`.

## Consolidated MCP configuration

Open **MCP Servers** to edit the single `mcp_config.json` file. It uses a Claude Desktop-shaped `mcpServers` object and offers Reload, Validate, and Save & Sync. Secret values are not accepted in the JSON; use `${secret:ENV_NAME}` placeholders and store the actual value via the server's Windows Credential Manager controls. Tool permission/approval state stays in SQLite.

See `docs/MCP-CONFIG-REFERENCE.md`.

## Data and secrets

- Conversations, settings, agent history, MCP state, Skills metadata, and policy state are stored in the local SQLite database.
- Installed Skills files and the MCP config file live in the application's local app-data directory.
- Provider and MCP environment secrets are stored in Windows Credential Manager, not in SQLite or the MCP config file.
- Provider requests leave the computer and are sent to the configured Base URL. MCP server processes run locally with the current Windows user's OS permissions; connect only servers you trust.

## Scope limits in this release

- MCP transport is local `stdio`; remote Streamable HTTP is not included.
- MCP config editing supports local `command`, `args`, optional `cwd`, and secure `env` references under a top-level `mcpServers` object. Unknown Claude-specific fields are not retained on synchronization.
- Skills Git import uses the repository's default branch only. Branch/tag/commit selection is not included.
- Skill scripts are not executed. No plugin marketplace, remote MCP, advanced Workspace editor/terminal, or Multi-Agent orchestration is included yet.
- The Skills UI currently accepts copied Windows paths; native browse buttons are not included.

## Documentation

- `docs/PHASE-4-REPORT.md`
- `docs/UPGRADE-FROM-PHASE-3.md`
- `docs/SKILLS-WINDOWS-SETUP.md`
- `docs/MCP-CONFIG-REFERENCE.md`
- Prior phase reports and Windows MCP setup notes remain in `docs/`.
