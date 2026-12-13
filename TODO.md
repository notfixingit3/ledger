# TODO

## Revisit later (Dec 12, 2026)
- **`@types/node` 25 -> 26 (Dependabot #4)**: held. It is a major bump and the repo has no typecheck (no `typescript` dependency or `tsconfig.json`), so it cannot be shown to be safe. Add a `typescript` devDependency and `tsconfig.json`, then a `tsc --noEmit` CI step, and re-evaluate.
- **Typecheck CI step**: deferred for the same reason; it needs new config.
- **Remove `overrides` in `package.json`**: once `@opencode/plugin` / `@opencode/util` ship updated pins for `cross-spawn`, `tar`, `glob` and `minimatch`, drop the overrides. `tar` 8, `glob` 15 and `minimatch` 11 require Node >= 22 (or 20 for glob/minimatch); they are install-time tooling pulled in via `@npmcli/arborist` / `node-gyp`.
- **`@opencode/plugin` 2.5.x**: a newer minor is available; not evaluated.
- **Dependabot PRs #3, #4, #5**: #3 and #5 are superseded by branch `fix/2026-12-12`; close after merge.
- **shellcheck**: not installed locally, so `install.sh` was only checked with `bash -n`.
