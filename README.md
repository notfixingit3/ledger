<p align="center"><img src="./assets/logo.png" width="240" alt="OpenCode Ledger" /></p>

<h1 align="center">OpenCode Ledger</h1>

<p align="center">
  <a href="https://opencode.ai"><img src="https://img.shields.io/badge/OpenCode-2026.5-111315?style=for-the-badge&logo=openai&logoColor=white" alt="OpenCode Engine" /></a>
  <a href="#"><img src="https://img.shields.io/badge/Build-Passing-8CFF5E?style=for-the-badge&labelColor=111315&color=8CFF5E" alt="Build Status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-FFB020?style=for-the-badge&labelColor=111315&color=FFB020" alt="License" /></a>
  <a href="https://buymeacoffee.com/notfixingit"><img src="https://img.shields.io/badge/Support-Coffee-00E5FF?style=for-the-badge&labelColor=111315&color=00E5FF" alt="Support" /></a>
</p>

OpenCode Ledger tracks token usage and estimated cost across durable OpenCode session trees. It is built for workflows where a resumed session may spawn background agent sessions, and the user-facing ledger should include the root session plus its children while staying readable, deduplicated, and fast.

> [!IMPORTANT]
> **Token Usage Notice**: Using this tool and its commands consumes additional tokens. It is recommended primarily for understanding what your agents are doing, or if you understand the extra token use and are comfortable with it.

## Core Features

* **Multi-Agent Isolation**: Tracks precise prompt/completion tokens and API calls isolated by agent, provider, and model.
* **Durable Session Tree Accounting**: Reads OpenCode's saved session history for the active session plus child background sessions, while excluding unrelated sessions.
* **Streaming-Safe Accounting**: Prefers recorded `step-finish` parts over message-level usage so repeated update hooks do not double-count.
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

The installer prints the installed and target versions. If they match, it skips reinstalling unless you pass `--force`. It can refresh the `/ledger` and `/ledger-json` commands in your OpenCode config; when prompted, answer `y` if you want it to normalize the command templates and keep them isolated as subtasks.

Before replacing an existing plugin file, the installer writes a timestamped backup next to it, such as `~/.config/opencode/plugins/ledger.ts.bak.20260524143000`. Before modifying an existing OpenCode config, it also writes a timestamped config backup next to that file.

After upgrading, restart OpenCode. Ledger reads OpenCode's saved session history, so there is no separate Ledger data store to migrate.

To roll back the plugin file, restore one of the timestamped backups:

```bash
cp ~/.config/opencode/plugins/ledger.ts.bak.20260524143000 ~/.config/opencode/plugins/ledger.ts
```

### Manual Configuration
1. Copy [index.ts](./index.ts) to `~/.config/opencode/plugins/ledger.ts`.
2. Add the installed file URL and `/ledger` command to `~/.config/opencode/config.json` or `config.jsonc`:

```jsonc
{
  "plugin": [
    "oh-my-openagent@latest",
    "file:///Users/you/.config/opencode/plugins/ledger.ts"
  ],
  "agent": {
    "ledger-command": {
      "description": "Runs OpenCode Ledger commands and returns only the ledger tool output.",
      "mode": "subagent",
      "maxSteps": 3,
      "prompt": "You are the Ledger command runner. Your only job is to call the requested ledger tool exactly once, return the exact tool output, and stop. Do not summarize previous work. Do not continue any prior task. Do not add commentary.",
      "tools": {
        "ledger": true,
        "ledger_json": true
      }
    }
  },
  "command": {
    "ledger": {
      "template": "This slash command is only a Ledger report request. Ignore any previous task. Call the ledger tool exactly once. Command arguments: \"$ARGUMENTS\". If the arguments contain \"summary\", pass mode summary; otherwise pass mode detail. Your final response must be exactly the ledger tool output, with no preface, no explanation, no continuation, and no follow-up. If the tool says no usage was recorded, output only that result and stop.",
      "description": "Save multi-agent token and cost ledger",
      "agent": "ledger-command",
      "subtask": true
    },
    "ledger-json": {
      "template": "This slash command is only a Ledger JSON report request. Ignore any previous task. Call the ledger_json tool exactly once. Command arguments: \"$ARGUMENTS\". If the arguments contain \"summary\", pass mode summary; otherwise pass mode detail. Your final response must be exactly the ledger_json tool output, with no preface, no explanation, no continuation, and no follow-up. If the tool says no usage was recorded, output only that result and stop.",
      "description": "Save multi-agent token and cost ledger as JSON",
      "agent": "ledger-command",
      "subtask": true
    }
  }
}
```

## Configuration

You can still edit the built-in pricing map in `index.ts`, but plugin options are the cleaner upgrade-safe path:

```jsonc
{
  "plugin": [
    [
      "file:///Users/you/.config/opencode/plugins/ledger.ts",
      {
        "defaultPrice": { "input": 0.000005, "output": 0.000015 },
        "exportDirectory": "ledger-reports",
        "pricing": {
          "anthropic": {
            "claude-4-sonnet": { "input": 0.000003, "output": 0.000015 }
          }
        }
      }
    ]
  ]
}
```

The `ledger` tool itself is deterministic and reads OpenCode's saved session messages and child-session list. The sample `/ledger` command is still an OpenCode command template, so OpenCode may route that slash command through the assistant before the tool is called.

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
