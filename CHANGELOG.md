# Changelog

## [0.1.1] - 2026-12-12

### Changed
- Bumped `@opencode/plugin` from 2.4.2 to 2.4.6.
- CI: `actions/checkout` v4 -> v7, `oven-sh/setup-bun` pinned to Bun 1.4.5 (reads `bun.lock` lockfileVersion 2), and `permissions: contents: read` added.

### Security
- Added `overrides` in `package.json` for transitive dependencies of `@opencode/plugin` (`cross-spawn` 7.1.2, `tar` 8.1.8, `glob` 15.0.3, `minimatch` 11.0.13). `bun audit` went from 30 vulnerabilities (1 critical, 23 high, 6 moderate) to 0.

### Held
- `@types/node` 26 (major) is not applied; see TODO.md.
