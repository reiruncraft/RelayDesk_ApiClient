# Upgrade Guide — Phase 2 to Phase 3

## Recommended upgrade method

Use a new folder for Phase 3. Do not copy Phase 3 source files over Phase 2 individually.

Example:

```text
D:\Development\RelayDesk-Phase2\
D:\Development\RelayDesk-Phase3\
```

1. Close RelayDesk and its terminal window.
2. Extract the Phase 3 ZIP into `D:\Development\RelayDesk-Phase3\`.
3. Copy the entire `node_modules` folder from Phase 2 into the Phase 3 folder. Phase 3 did not add or change npm dependencies, so an existing compatible install can be reused.
4. Keep the Phase 2 folder until Phase 3 opens and has been tested.
5. Double-click `START.bat` in the Phase 3 folder.

If `START.bat` reports missing dependencies, run `npm install` once from the Phase 3 folder. Do not run it for every launch.

## User data and API key

The application identifier remains `com.personalagent.relaydesk`. The existing SQLite database and RelayRouter API key remain in their existing locations:

- SQLite: `%APPDATA%\com.personalagent.relaydesk\agent-platform.sqlite3`
- Provider API key: Windows Credential Manager
- MCP environment secrets: Windows Credential Manager, in a separate RelayDesk MCP service namespace

The Phase 3 SQLite migration is additive (migration version 4). Existing data is not intentionally reset or replaced.

## First MCP setup

1. Open **MCP servers** in the left navigation.
2. Add a server with its executable, argument array, optional working directory, and environment variable names.
3. Save each required environment value in the selected server's detail panel.
4. Click **Connect** and inspect the discovered tool list.
5. Explicitly enable only tools that the Agent is allowed to use. New tools are disabled by default.
6. Keep **Require approval** enabled initially. Each Agent-initiated tool call then needs one-time approval.

For Claude Desktop, enter the full path to `claude_desktop_config.json`, click Preview, inspect the server entries, then Import. Environment secret values are deliberately excluded; re-enter them in RelayDesk.

## Important notes

- Phase 3 supports local MCP `stdio` servers and the MCP tools capability. It does not yet include remote Streamable HTTP or MCP resources/prompts.
- The server executable runs with the permissions of the current Windows user. Only connect servers from sources you trust.
- Do not enable all tools automatically. Enable them individually after reviewing their names, descriptions, and input schemas.
- Keep Phase 2 as a backup until the Phase 3 desktop build has been verified on Windows.
