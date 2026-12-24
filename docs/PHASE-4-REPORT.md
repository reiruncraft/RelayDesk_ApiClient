# RelayDesk — Phase 4 Implementation Report

**Release:** 0.5.0  
**Milestone:** Phase 4 — Skills Library + Consolidated MCP Configuration  
**Database migration:** 5 (additive)  
**Status:** Runtime source and automated tests completed; native Windows build must be verified on the user's PC.

## 1. Summary

Phase 4 adds a local Skills Library that follows the Agent Skills `SKILL.md` folder convention and a single Claude-shaped `mcp_config.json` configuration editor for all local MCP stdio servers. Existing Phase 0–3 functionality is retained: Tauri desktop shell, RelayRouter AI Chat, model selection/streaming, SQLite conversations, Single Agent, workspace tools, MCP server lifecycle, and tool approvals.

## 2. Skills Library

- Install from an existing local folder, ZIP archive, or HTTPS/SSH Git repository.
- Parse `SKILL.md` YAML frontmatter: `name`, `description`, `license`, `compatibility`, `metadata`, and `allowed-tools`.
- List, inspect, enable/disable, refresh metadata, update from the original source, and remove installed skills.
- Store installed files under the app data directory in `skills/`; persist metadata, source, checksum, version, and enabled state in SQLite.
- Agent receives only enabled skill names/descriptions at the start of a run. It can call `skill_load` to fetch full instructions when relevant, and `skill_read_reference` to read supported text files under `references/` only.
- Skill content is treated as untrusted task procedure and cannot override system safety, user request, workspace boundaries, or tool permissions.
- Scripts are retained as package files but are never executed by the Skills subsystem.

### Package limits

- `SKILL.md`: maximum 120 KB.
- Individual package file: maximum 20 MB.
- Total extracted package: maximum 100 MB and 3,000 files/ZIP entries.
- ZIP compressed size: maximum 50 MB; Stored and Deflate methods are supported; ZIP64 is not supported in this release.
- ZIP path traversal, absolute paths, symlinks, encrypted entries, and special files are rejected.
- Git installs clone the default branch with `--depth 1`; Git must already be installed and available in `PATH`.

## 3. Unified MCP configuration

RelayDesk now maintains one consolidated file named `mcp_config.json` inside the application's local data directory. The exact resolved path is displayed at the top of the MCP Servers page. On a typical Windows current-user installation this is under `%APPDATA%\com.personalagent.relaydesk\mcp_config.json`.

Example:

```json
{
  "mcpServers": {
    "blender": {
      "command": "node",
      "args": ["D:\\Tools\\blender-mcp\\server.js"],
      "cwd": "D:\\Development\\MyProject",
      "env": {
        "BLENDER_API_TOKEN": "${secret:BLENDER_API_TOKEN}"
      }
    }
  }
}
```

- The root `mcpServers` object mirrors the familiar Claude Desktop configuration shape.
- The editor provides Reload, Validate, and Save & Sync actions.
- Save & Sync reconciles server names, commands, args, working directories, and environment key names with the MCP server manager.
- If a server currently in RelayDesk is omitted from the file, the app asks for explicit confirmation before removing it and disconnecting it.
- Real environment secret values must never be placed in the JSON file. Use `${secret:ENV_NAME}` placeholders and enter the value in the selected server's Credential Manager section.
- MCP tool enable/approval permissions remain in SQLite because they are RelayDesk-specific policy, not part of the Claude-shaped process configuration.
- Claude Desktop import remains preview-first; imported environment values are not copied and must be re-entered in Credential Manager.
- External edits made while RelayDesk is closed appear after Reload. Click Save & Sync to apply them to the runtime manager.

## 4. Agent integration

`skill_load` and `skill_read_reference` are available as lazy-load tools. The runtime supplies a compact catalog of enabled skill metadata, not all complete skill instructions. The Agent decides when one is relevant, loads it, and then uses the existing permitted workspace/MCP tools. Skill presence does not grant MCP access or file permissions.

## 5. Storage and upgrade safety

- Installed skill package files live in `<app-data>/skills/`.
- Skill index and status are stored in the existing `agent-platform.sqlite3` database.
- `mcp_config.json` is created on first run from existing MCP server records and then edited through the MCP page.
- Database migration 5 adds the `skills` table and its index. It is additive; existing conversations, agent runs, provider settings, MCP records, and Windows Credential Manager secrets are not intentionally reset.
- `mcp_config.json` is the editable consolidated MCP process configuration; MCP connection state, tool discovery, enabled flags, and approval requirements continue to be persisted in SQLite.

## 6. Automated verification

Run from the project root:

```powershell
npm run runtime:test
```

The Phase 4 verification suite contains 39 passing runtime tests, including:

- Existing workspace, provider, streaming, chat persistence, agent, and MCP regression tests.
- MCP config generation, secure placeholder validation, sync, and delete confirmation.
- SKILL.md metadata parsing, local folder install, update, enable/disable, refresh, and remove.
- ZIP install from a nested repository archive and path traversal rejection.
- Lazy-loading instructions and references, with disabled skills hidden from Agent discovery.

Runtime TypeScript source type-check and compilation passed using the available Node type definitions. The compiled runtime smoke test also passed: it started `main.js`, reported `ready`, returned the Skills list, and created/read the consolidated MCP config. Frontend full type-check/Vite production build and native Tauri/Windows installer build were not run because the frontend npm dependencies and Windows MSVC/Rust toolchain are not available in this container. Run the Windows build on the development PC for final desktop verification.

## 7. Known limitations

- MCP transport in this release remains local `stdio`; remote Streamable HTTP is not part of this phase.
- MCP config editing currently supports the `mcpServers` root and local process fields `command`, `args`, optional `cwd`, and secure `env` placeholders. Claude-only/unknown fields are not preserved when the configuration is synchronized.
- Skills Git import uses the default branch only; branch/tag/commit selection is not exposed yet.
- Skill scripts are not run by RelayDesk. Script execution, plugin packaging, remote MCP, richer workspace UI, and Multi-Agent remain later roadmap items.
- The folder and ZIP path fields currently accept paths copied from Windows Explorer; native browse buttons are not included in this phase.
