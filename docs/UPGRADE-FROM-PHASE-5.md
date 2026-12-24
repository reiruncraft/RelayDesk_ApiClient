# Upgrade from Phase 5 to Phase 6

1. Close RelayDesk Phase 5 completely.
2. Extract the Phase 6 ZIP into a **new folder**, for example `D:\Development\RelayDesk-Phase6`.
3. Copy the complete `node_modules` folder from the Phase 5 project into the new Phase 6 project folder. Phase 6 does not add npm dependencies.
4. Do not copy old `src`, `packages`, or `src-tauri` folders over Phase 6. Phase 6 is a complete replacement source tree, not a patch folder.
5. Double-click `START.bat` in the Phase 6 folder.

## Existing data

The application identifier remains `com.personalagent.relaydesk`, so RelayDesk continues using its existing App Data database and Windows Credential Manager entries.

Database migration 7 adds project registry and terminal history tables. If Phase 5 has an active `workspaceRoot`, migration registers that folder as a project and keeps it active. Existing conversations, provider settings, MCP servers/configuration, skills, plugins, and API key credentials are preserved.

No user project directory is moved or copied. Existing files remain where they are. Project backups are created only when a file is overwritten in Workspace.

## First launch

Open **Projects** in the sidebar. The existing Phase 5 project should appear as the active project. To add another project, enter its absolute Windows folder path and click **Add project**. Switching projects changes the active workspace used by the Agent.
