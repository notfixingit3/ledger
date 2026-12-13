# Ledger Plugin - Technical Specification

## Overview
**Agent Ledger** is an OpenCode 2.x plugin (`@opencode/plugin`) that provides detailed, multi-agent token and cost tracking. Starting in `v0.1.0`, it targets OpenCode 2.x exclusively and no longer supports OpenCode 1.x. It is built for durable OpenCode sessions that may spawn child/background agent sessions, where `/ledger` reports the active session tree by agent, provider, and model.

## Core Features
- Tracks usage **by individual agent + provider + model**
- Reads persisted OpenCode session history
- Per-session-tree reporting for the active session and descendant background sessions
- Agent/model/session token percentage reporting
- Real-time cost estimation with editable pricing map
- Compact toast summary on session idle
- Summary/detail Markdown exports via `/ledger`
- Machine-readable JSON exports via `ledger_json`
- Command output includes a nested agent summary with each agent's provider/model breakdown
- Total-token displays include exact and compact values, such as `200,000 (200k)`
- Clean grouping by agent in output

## Architecture

### Data Structure
- Uses OpenCode 2.x's persisted session APIs as the source of truth (`ctx.session.get`, `ctx.session.list`, `ctx.session.context` on the server; `context.data.session` in the TUI)
- Resolves the root session by walking `parentID` upward via `ctx.session.get`, then traverses descendants via paginated `ctx.session.list({ parentID })`
- Reads native `SessionMessageAssistant` (`type: "assistant"`, `agent`, `model: { providerID, id }`, `tokens`, `cost`) and supports legacy `{ info, parts }` shapes as a fallback
- `UsageEntry` totals are derived at report time instead of stored as the source of truth
- Builds a `LedgerReport` object and formats Markdown/JSON exports from the same report data via shared helpers in `core.ts`
- Writes timestamped report files to the active project directory, defaulting to `ledger-reports/ledger-<timestamp>.<ext>`

### Entrypoints & Hooks
- **Server (`index.ts`, `@opencode/plugin`)**:
  - `ctx.tool.transform` → Registers `ledger` and `ledger_json` tools
  - `ctx.command.transform` → Registers `/ledger` and `/ledger-json` native non-LLM commands (posting results via `ctx.session.synthetic({ resume: false })`)
- **TUI (`tui.ts`, `@opencode/plugin/tui`)**:
  - `context.data.on("session.idle", ...)` → Shows compact toast summary via `context.ui.toast.show` when a root session becomes idle

### Custom Tools & Commands
- `ledger` / `/ledger` → Saves `summary` or `detail` Markdown reports and returns compact totals/path output
- `ledger_json` / `/ledger-json` → Saves machine-readable JSON reports and returns compact totals/path output
- Both `/ledger` and `/ledger-json` are deterministic server commands that do not invoke an LLM.

### Pricing
- Configurable pricing map via plugin options in `opencode.json` / `opencode.jsonc`, with built-in defaults inside `core.ts`
- Falls back to sensible defaults
- Easy to extend for new providers/models

## Message Data Extraction Strategy
The plugin attempts to extract data from common locations in the `message` object (in priority order):
1. `message.metadata?.agent`
2. `message.agentName`
3. `message.agent`
4. `message.source?.agent`
5. Falls back to `"Unknown-Agent"`

Same flexible approach is used for provider and model.

## Future Improvements (Roadmap)
- JSON export at session end
- Per-agent subtotals in compact toast
- Live TUI header/panel slot integration using `@opencode/plugin/tui`

## Tooling & Dependencies
- Version `0.1.1`; `LEDGER_VERSION` in `core.ts`, `package.json` and `install.sh` must match.
- Requires Bun 1.4.5+ (lockfileVersion 2). CI pins `oven-sh/setup-bun` to 1.4.5 and runs install (frozen), `bun test` and `bash -n install.sh`.
- `package.json` `overrides` pin `cross-spawn`, `tar`, `glob` and `minimatch` to patched releases (`bun audit` clean). Held items are tracked in `TODO.md`.
