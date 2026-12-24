# Upgrade from Phase 1 to Phase 2

1. Close RelayDesk and keep the Phase 1 source folder as a backup.
2. Extract the Phase 2 ZIP to a new folder, for example `D:\Development\RelayDesk-Phase2`.
3. Phase 2 does not add npm dependencies. To avoid reinstalling packages, copy the complete `node_modules` folder from the working Phase 1 project into the new Phase 2 folder. Do not copy only selected subfolders.
4. Keep the existing application identifier `com.personalagent.relaydesk`. This preserves the same Tauri app-data directory and Windows Credential Manager service name.
5. Double-click `START.bat`. It initializes the Visual Studio x64 environment, skips dependency installation when the local Tauri CLI is present, and launches Tauri development mode.

## Data migration

The runtime opens the same SQLite file in the Tauri app-data directory. Migration version 3 adds:

- `conversations.mode` and `conversations.context_summary` fields.
- `agent_runs` table.
- `agent_run_events` table.
- `workspaceRoot` preference.

Migrations are idempotent. Existing Phase 1 conversations, messages, provider preferences, and API key remain in place. The API key stays in Windows Credential Manager; it is not migrated into SQLite.

## First use

1. Open AI Agent.
2. Set an absolute workspace folder path and click **Set folder**.
3. Choose Ask/Plan/Debug for read-only work, or Code/Agent when the agent is allowed to create or update supported text files.
4. Review the visible agent activity. Existing files are backed up to `.relaydesk\backups` inside the workspace.

Keep Phase 1 as a backup until a real task, cancellation, and app restart have been verified in Phase 2.
