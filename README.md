<p align="center"><img src="./assets/logo.png" width="240" alt="OpenCode Ledger" /></p>

<h1 align="center">OpenCode Ledger</h1>

<p align="center">
  <a href="https://opencode.ai"><img src="https://img.shields.io/badge/OpenCode-2.x-111315?style=for-the-badge&logo=openai&logoColor=white" alt="OpenCode 2.x" /></a>
  <a href="#"><img src="https://img.shields.io/badge/Build-Passing-8CFF5E?style=for-the-badge&labelColor=111315&color=8CFF5E" alt="Build Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-FFB020?style=for-the-badge&labelColor=111315&color=FFB020" alt="License" /></a>
  <a href="https://buymeacoffee.com/notfixingit"><img src="https://img.shields.io/badge/Support-Coffee-00E5FF?style=for-the-badge&labelColor=111315&color=00E5FF" alt="Support" /></a>
</p>

OpenCode Ledger tracks token usage and estimated cost across durable OpenCode 2.x session trees. It is built for workflows where a resumed session may spawn background agent sessions, and the user-facing ledger should include the root session plus its children while staying readable, deduplicated, and fast.

> [!NOTE]
> **OpenCode 2.x Only**: Starting with `v0.1.0`, OpenCode Ledger targets **OpenCode 2.x** (`@opencode/plugin`) and no longer supports OpenCode 1.x.

> [!IMPORTANT]
> **Native Commands**: `/ledger` and `/ledger-json` are registered directly as deterministic OpenCode 2.x server commands, so they no longer consume LLM tokens or require a helper subagent. Calling the `ledger` / `ledger_json` tools from an agent still consumes normal tool-call tokens.

## Core Features

* **Multi-Agent Isolation**: Tracks precise prompt/completion tokens and API calls isolated by agent, provider, and model.
* **Durable Session Tree Accounting**: Reads OpenCode's saved session history for the active session plus child background sessions, while excluding unrelated sessions.
* **Accurate Usage Accounting**: Reads OpenCode 2.x `SessionMessageAssistant` token/cost records (including cache read/write and reasoning tokens) with fallback support for `step-finish` parts.
* **Share-of-Usage Percentages**: Shows what percentage of total tokens each agent, model, and session slice used.
* **Realtime Cost Modeling**: Calculates estimated spend from an extensible, case-insensitive provider/model pricing map.
* **Session Summary Toasts**: Shows a compact usage summary when the session becomes idle.
* **Saved Ledger Commands**: Saves summary/detail Markdown or JSON reports through `/ledger` and `/ledger-json`, then returns a compact path and totals.

## Installation

To copy the plugin and safely register it in your `opencode.json` / `opencode.jsonc` configs without breaking existing plugins:

### Automated Setup
You can install and configure the plugin directly from the terminal without manual cloning.

#### Stable Release
```bash
curl -fsSL https://raw.githubusercontent.com/notfixingit3/ledger/main/install.sh | sh
```

#### Development Release
```bash
curl -fsSL https://raw.githubusercontent.com/notfixingit3/ledger/dev/install.sh | sh -s -- --channel dev
```

#### Pinned Release
```bash
curl -fsSL https://raw.githubusercontent.com/notfixingit3/ledger/vX.Y.Z/install.sh | sh -s -- --channel vX.Y.Z
```

> [!TIP]
> The automated installer handles JSON and JSONC configs, creates timestamped backups before editing, and adds the plugin without overriding existing active plugins.

Installer options:

```bash
sh install.sh --yes
sh install.sh --no-config
sh install.sh --channel dev
sh install.sh --channel vX.Y.Z
sh install.sh --dry-run
sh install.sh --force
sh install.sh --uninstall
```

`--yes` skips the config prompt, `--no-config` only updates the plugin file, `--dry-run` previews writes, `--force` reinstalls the same version, and `--uninstall` removes Ledger config entries while leaving plugin files and backups in place.

### Upgrading
Existing installs can upgrade by rerunning the installer for the channel they want:

```bash
curl -fsSL https://raw.githubusercontent.com/notfixingit3/ledger/main/install.sh | sh
```

or, for the development channel:

```bash
curl -fsSL https://raw.githubusercontent.com/notfixingit3/ledger/dev/install.sh | sh -s -- --channel dev
```

The installer prints the installed and target versions. If they match, it skips reinstalling unless you pass `--force`. It registers the plugin in your OpenCode config under `"plugins"` and cleans up any legacy 1.x `"plugin"`, `"command"`, or `ledger-command` `"agent"` entries.

Before replacing an existing plugin directory, the installer writes a timestamped backup next to it, such as `~/.config/opencode/plugins/opencode-ledger.bak.20260524143000`. Before modifying an existing OpenCode config, it also writes a timestamped config backup next to that file.

After upgrading, restart OpenCode. Ledger reads OpenCode's saved session history, so there is no separate Ledger data store to migrate.

To roll back the plugin directory, restore one of the timestamped backups:

```bash
rm -rf ~/.config/opencode/plugins/opencode-ledger
mv ~/.config/opencode/plugins/opencode-ledger.bak.20260524143000 ~/.config/opencode/plugins/opencode-ledger
```

### Manual Configuration
1. Copy `package.json`, `core.ts`, `index.ts`, and `tui.ts` to `~/.config/opencode/plugins/opencode-ledger/`.
2. Add the installed directory URL to `"plugins"` in `~/.config/opencode/opencode.json` or `opencode.jsonc`:

```jsonc
{
  "plugins": [
    "file:///Users/you/.config/opencode/plugins/opencode-ledger"
  ]
}
```

## Configuration

You can edit the built-in pricing map in `core.ts`, or pass plugin options in `opencode.json` / `opencode.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "file:///Users/you/.config/opencode/plugins/opencode-ledger",
      "options": {
        "defaultPrice": { "input": 0.000005, "output": 0.000015 },
        "exportDirectory": "ledger-reports",
        "pricing": {
          "anthropic": {
            "claude-4-sonnet": { "input": 0.000003, "output": 0.000015 }
          }
        }
      }
    }
  ]
}
```

The `/ledger` and `/ledger-json` slash commands execute directly on the server via `ctx.command.transform` and post a non-resuming synthetic summary message (`resume: false`) into the session, without invoking an LLM. The `ledger` and `ledger_json` tools are also available to agents.

Usage:

```text
/ledger
/ledger summary
/ledger detail
/ledger-json
```

`/ledger` saves a Markdown file and `/ledger-json` saves the raw computed report object as JSON. Files are written to `ledger-reports/` in the active project directory by default with names like `ledger-20260525-143000-000.md`; set `exportDirectory` in plugin options to choose another folder. The command response includes the saved path, top-level totals, and a nested agent summary with each agent's provider/model breakdown. Total-token fields show both exact and compact values, such as `200,000 (200k)`.

> [!NOTE]
> For integration guidelines for specialized subagents, see [AGENTS.md](./AGENTS.md).

## Development
Use Bun 1.4.5 or newer (older Bun releases cannot read `bun.lock`):

```bash
bun install --frozen-lockfile
bun test
bun audit
bash -n install.sh
```

`package.json` pins patched versions of some transitive dependencies of `@opencode/plugin` through `overrides` (see `TODO.md`). See `CHANGELOG.md` for release notes.
