# Upgrade from Phase 0 to Phase 1

## Before replacing the old source folder

1. Close RelayDesk and its terminal window.
2. Keep the old `personal-ai-agent-platform` folder as a backup until Phase 1 starts successfully.
3. Extract the Phase 1 ZIP to a new folder. Do not extract over an old folder while RelayDesk is running.
4. Start the new source with `START.bat`.

## User data preservation

The Tauri application identifier remains `com.personalagent.relaydesk`. The app therefore continues using the same per-user application data directory. Phase 1 adds `conversations` and `messages` tables through idempotent `CREATE TABLE IF NOT EXISTS` statements and seeds new provider preferences with `INSERT OR IGNORE`.

Phase 0 appearance settings, event history, and database contents are not intentionally deleted. The new API key is stored separately in the operating system credential store. It is not imported from Phase 0 because Phase 0 did not store provider credentials.

## First launch after upgrade

The first Tauri build after upgrade downloads/builds the new Rust `keyring` dependency. This is expected. Keep internet access available for Cargo and npm dependency resolution. When the app opens, go to Settings → AI provider · RelayRouter, save the key, test the connection, and open AI Chat.

## Rollback

If the new build fails, close it and run the old Phase 0 folder again. Keep the same Windows user profile so both versions point to the same app data directory. Do not delete `%APPDATA%` or the RelayDesk application data folder when rolling back.
