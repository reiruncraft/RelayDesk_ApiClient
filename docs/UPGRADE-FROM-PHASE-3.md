# Upgrade Guide — Phase 3 to Phase 4

## Recommended upgrade

1. Close RelayDesk and its terminal window.
2. Extract `personal-ai-agent-platform-phase-4.zip` into a new folder, for example `D:\Development\RelayDesk-Phase4\`.
3. Copy the entire `node_modules` folder from the working Phase 3 project into the new Phase 4 folder. Phase 4 does not add or change npm dependencies.
4. Keep the Phase 3 folder as a rollback copy until Phase 4 has launched successfully.
5. Double-click `START.bat` in the Phase 4 folder.

Do not merge Phase 4 source files individually into Phase 3. Use the complete Phase 4 folder as the project root.

## Existing user data

The Tauri application identifier remains `com.personalagent.relaydesk`. RelayDesk therefore continues using the same local app-data directory, SQLite database, and Windows Credential Manager entries. Migration 5 adds the Skills Library table without intentionally resetting previous chats, model settings, agent history, or MCP server records.

The runtime creates `mcp_config.json` in the app-data directory if it does not exist. Existing MCP server records are used to generate the initial consolidated file. Check the exact path displayed at the top of the MCP Servers page.

## First launch checks

1. Open AI Chat and verify the saved model and conversation history remain available.
2. Open MCP Servers and inspect the `mcp_config.json` editor. Use Reload if you edit the file outside RelayDesk.
3. Use Validate before Save & Sync. If the file omits existing servers, RelayDesk asks for confirmation before removing them.
4. Open Skills Library and install a local skill folder or ZIP. Review its `SKILL.md`, then enable it when trusted.
5. Start a small Agent task that is relevant to the enabled skill and confirm the activity panel shows `skill_load` when the model chooses to load it.

## Reusing dependencies

If `node_modules\\.bin\\tauri.cmd` exists, `START.bat` skips npm installation. Copying the existing Phase 3 `node_modules` folder into Phase 4 avoids downloading the same dependency set again. If the launcher reports incomplete dependencies, run `npm install` once from the Phase 4 root.

## Rollback

Close Phase 4 and launch the Phase 3 folder again. The new Skills table and MCP config file remain in app data, but older Phase 3 code ignores the Skills Library. Do not delete the app-data directory during rollback because it also contains your chat database and local configuration.
