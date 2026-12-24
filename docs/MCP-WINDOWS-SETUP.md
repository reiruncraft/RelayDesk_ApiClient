# Local MCP Server Setup on Windows

Phase 4 connects to local MCP servers that are already available on the computer and keeps their launch configuration in one editable `mcp_config.json` file. It does not install MCP packages from a marketplace. Install or obtain the MCP server separately, then register its executable and arguments in RelayDesk.

## Add a server

1. Open **MCP servers**.
2. Fill in a display name.
3. Set **Command** to the executable (prefer a full path when possible).
4. Put command-line arguments in the JSON array field. Each argument is a separate string.
5. Optionally set an existing absolute working directory.
6. Add only the names of required environment variables, separated by commas.
7. Click **Add server**.
8. Select the new server, enter each secret value, and save it. Values go to Windows Credential Manager.
9. Click **Connect** and review the tool list.

## Example: run a local Node MCP entry file

Assume the server's entry file is already installed at:

```text
D:\Tools\sample-mcp\server.js
```

Use:

**Command**

```text
C:\Program Files\nodejs\node.exe
```

**Arguments**

```json
["D:\\Tools\\sample-mcp\\server.js"]
```

**Working directory**

```text
D:\Tools\sample-mcp
```

The path above is an example; use the actual Node.js executable and server file on the computer.

## Example: npm/npx-based MCP packages

On Windows, npm packages often expose `.cmd` launchers. RelayDesk uses `shell: false`, so a `.cmd` file should not be configured as the executable directly. A user who intentionally chooses to launch a trusted npm package through Command Prompt can configure:

**Command**

```text
C:\Windows\System32\cmd.exe
```

**Arguments** (example only; replace the package and arguments with the exact trusted server package):

```json
["/d", "/s", "/c", "npx -y @example/trusted-mcp-package"]
```

This explicitly starts `cmd.exe`, which interprets the command string. Only do this for packages and arguments you trust. Prefer a direct executable and fixed argument array when the package offers one. RelayDesk itself still invokes the configured executable with `shell: false`; `cmd.exe` is a separate process explicitly selected in this example.

## Enable tools carefully

- Every discovered tool starts **disabled** for Agent use.
- Inspect the tool name, description, and input schema before enabling it.
- Keep **Require approval** enabled while evaluating a server.
- Agent approval applies to one call only.
- **Run once** is a direct manual test button. It is blocked when the tool is disabled.
- Disconnect or disable a server to remove its tools from the Agent's available tool list.

An MCP server runs as a child process with the permissions of the current Windows user. Do not connect unknown servers or enable tools whose behavior you do not understand.

## Import from Claude Desktop

1. Open **MCP servers**.
2. Enter the full path to `claude_desktop_config.json`, or leave the path blank to use the default Claude Desktop location.
3. Click **Preview**.
4. Inspect the server commands, args, working directories, and environment variable names.
5. Click **Import selected** only after review.
6. Re-enter any required environment secret values in RelayDesk. Secret values are intentionally never copied into the preview/import result.

## One consolidated configuration file

Phase 4 adds a single editable `mcp_config.json` for all local MCP server definitions. Open **MCP servers** and use the JSON editor at the top of the page. Its path is shown in the panel. The document uses a top-level `mcpServers` object, similar to Claude Desktop.

Use **Reload** to re-read the file, **Validate** to check the JSON and the server changes, and **Save & Sync** to apply it to RelayDesk's MCP manager. If the file omits a configured server, RelayDesk asks before removing that server. Changing command/args/cwd requires reconnecting the server.

Do not paste real API tokens into the JSON. Use placeholders like `${secret:API_KEY}` under `env`, then enter the actual value in the selected server's Environment Secrets panel. The real value is stored in Windows Credential Manager. Tool enablement and approval requirements remain in RelayDesk's SQLite policy store rather than the Claude-shaped config file.

The Claude Desktop import remains preview-first. It never transfers secret values. After importing, review the generated `mcp_config.json` and re-enter required secrets.
