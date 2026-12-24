# Consolidated MCP Configuration Reference

RelayDesk stores all local stdio MCP server definitions in one editable `mcp_config.json` file in the app-data directory. The MCP Servers page displays the resolved full path.

## Shape

```json
{
  "mcpServers": {
    "example-server": {
      "command": "node",
      "args": ["D:\\Tools\\example-server\\server.js"],
      "cwd": "D:\\Development\\MyProject",
      "env": {
        "EXAMPLE_TOKEN": "${secret:EXAMPLE_TOKEN}"
      }
    }
  }
}
```

- `command`: executable to start.
- `args`: argument array; no shell command string is used.
- `cwd`: optional existing absolute working directory.
- `env`: optional environment variable names with secure secret references.

## Editing in RelayDesk

1. Open **MCP Servers**.
2. Edit the single JSON document.
3. Click **Validate** to check syntax, fields, and the difference from currently configured servers.
4. Click **Save & Sync** to reconcile the file with the MCP server manager.
5. If current servers are omitted, confirm removal explicitly or cancel to keep the current server list.
6. Reconnect servers after changing their command, args, cwd, or environment variables.

## Secret references

Do not put real tokens or passwords in this file. Use the exact placeholder form `${secret:ENV_NAME}`. The actual value must be entered through the selected server's Environment Secrets UI and is stored in Windows Credential Manager, keyed by server ID and variable name. If a server is recreated or renamed in a way that changes its identity, re-enter its secret when prompted.

## What stays outside the file

Tool enable/disable flags, approval requirements, connection state, discovered tool schemas, and activity history are RelayDesk runtime policy/state. They remain in SQLite. This keeps the single file close to Claude Desktop's server-launcher config without pretending Claude knows RelayDesk-specific security permissions.

## Claude Desktop import

Use **Preview configuration** to inspect Claude's `claude_desktop_config.json`. Import only the supported local stdio server entries. Secret values are not copied; add them again in RelayDesk's Credential Manager controls. Importing merges supported server definitions into RelayDesk and updates the consolidated local config file.

## External edits

If an external editor changes `mcp_config.json` while RelayDesk is closed, open MCP Servers and click **Reload**. Changes are not applied to the process manager until you click **Save & Sync**.
