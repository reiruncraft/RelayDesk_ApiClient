# RelayDesk — Phase 3 Implementation Report

**Release:** 0.4.0  
**Milestone:** Phase 3 — MCP Runtime  
**Date:** 24 December 2026

## Summary

Phase 3 adds a local MCP client and manager to RelayDesk. The implementation focuses on local `stdio` servers and the MCP tools capability. It preserves Phase 0–2 functionality: Tauri desktop shell, RelayRouter chat/model selection, SQLite conversations, Single Agent modes, and workspace-scoped file tools.

## Implemented

- Create, list, enable, disable, connect, disconnect, refresh, and remove local MCP server configurations.
- Launch configured MCP processes directly with Node's `spawn`, `shell: false`, and argument arrays.
- Discover MCP tools, follow `nextCursor` pagination, and refresh tools after `notifications/tools/list_changed`.
- Support the current 2026-07-28 discovery flow (`server/discover`) and fallback to the 2025-11-25 `initialize` handshake for older servers.
- Display discovered tools and their JSON input schemas in the MCP Manager.
- Keep every discovered tool disabled for Agent use until the user explicitly enables it.
- Require one-time user approval for Agent-initiated MCP calls by default.
- Require an explicit Run once action for manual tool tests; disabled tools cannot be called manually.
- Import Claude Desktop `mcpServers` configuration through a preview before applying it.
- Exclude environment secret values from import previews. Users re-enter the values in RelayDesk.
- Store MCP environment secrets in Windows Credential Manager using the Tauri keyring integration.
- Persist server metadata, tools, status, and bounded audit events in SQLite.
- Mark a server as errored and remove its stale process connection if its child process exits unexpectedly.
- Stop pending approvals when the agent is cancelled or the runtime shuts down.

## UI

The **MCP servers** navigation page includes:

- Add local stdio server form (name, executable, args, working directory, environment variable names).
- Server list and lifecycle controls.
- Environment secret entry and status for Windows Credential Manager.
- Tool discovery, per-tool Agent enablement, approval requirement toggle, and manual test call.
- Claude Desktop configuration path, preview, and import confirmation.
- MCP event/audit history.

The AI Agent chat displays an approval card when the model requests an MCP tool. Approval is for that call only; it does not silently grant future calls.

## Security controls

- MCP commands are started with `shell: false`; command and args are separate fields.
- A server working directory must be an existing absolute directory.
- Environment variable names are validated. Secret values are injected only when starting the child process and are not persisted in SQLite or returned to React.
- Claude Desktop preview displays environment variable names but not their values.
- New tools default to disabled for Agent access and approval-required.
- Manual tool execution requires a user click and is blocked if the tool is disabled.
- Tool arguments are summarized/redacted in approval prompts and not copied into audit logs.
- JSON-RPC line and tool-result sizes, server counts, tools per server, and approval wait time are bounded.
- MCP tool output is treated as untrusted content by the Agent prompt.
- Workspace restrictions from Phase 2 remain in place. MCP is a separate, explicitly configured capability.

## Protocol and scope

This milestone implements **local stdio transport and the MCP tools capability**. It is not a full implementation of every MCP feature. Remote Streamable HTTP, resources, prompts, sampling, roots, elicitation, task APIs, and server-side OAuth flows are not included yet.

The current protocol discovery flow uses `server/discover` and request metadata for protocol version 2026-07-28. Older servers that do not support discovery are retried using the 2025-11-25 initialize handshake. See the [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28) and [stdio transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports#stdio) for protocol details.

## Database

Migration version 4 adds:

- `mcp_servers`
- `mcp_tools`
- `mcp_events`

The migration is additive. Existing provider preferences, API-key credential, conversations, messages, workspace settings, and agent run history are retained. The SQLite database remains under the existing RelayDesk application data directory.

## Tests performed in the delivery environment

Command:

```powershell
node --experimental-strip-types --test packages/runtime/test/*.test.ts
```

Result: **28 tests passed, 0 failed**.

Coverage includes:

- Existing Phase 0/1/2 runtime tests.
- Modern MCP stdio connect, tool discovery, and tool call.
- Legacy MCP initialize fallback.
- Opt-in Agent tool permissions and one-time approval resolution.
- Disabled-tool and manual-confirmation enforcement.
- Claude Desktop config preview without secret leakage.
- Command/environment/cwd validation.
- Unexpected MCP child exit handling and stale-connection cleanup.

Runtime TypeScript type-check and compiled runtime build also passed. The compiled sidecar was prepared with `mcp.js` and `package.json`; its JSON-line health and MCP fixture smoke test passed.

## Verification not available in this environment

The delivery container does not include the Rust/Cargo/MSVC Windows toolchain or the project's npm dependencies. Therefore these checks were not completed here:

- Full React/Vite production build and frontend type-check against installed package declarations.
- Native Tauri Rust compilation on Windows.
- Windows Credential Manager round-trip for MCP environment secrets.
- End-to-end connection to third-party MCP packages installed on the user's PC.
- Windows installer build and runtime validation.

The TSX source syntax was checked with the TypeScript transpiler, but that is not a substitute for a full Vite/type-check build. Run these checks on the Windows development machine after extracting the project.

## Suggested Windows verification

1. Extract Phase 3 into a new folder; keep Phase 2 as a backup.
2. Reuse the Phase 2 `node_modules` folder because this milestone did not add npm dependencies.
3. Run `START.bat` with the MSVC x64 environment available (the launcher also attempts to initialize it automatically).
4. Open **MCP servers** and add a small trusted local MCP test server.
5. Connect it, inspect the discovered tools, and explicitly enable only the tools you want to expose to the Agent.
6. Run a manual tool test, then test one Agent call and approve it once.
7. Verify disconnect, reconnect, and event history.
8. For Claude Desktop import, preview the configuration first and re-enter all required secrets in RelayDesk.

Do not enable tools from an MCP server you do not trust. An MCP server runs as a local child process with the permissions of your Windows user account.
