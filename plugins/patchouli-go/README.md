# patchouli-go Plugin

`patchouli-go` is a cross-project, cross-device knowledge-experience repository specification and toolkit packaged as a multi-client Agent Plugin.
It bundles the `patchouli-go` skill together with isolated `SessionStart` hooks so installing the plugin automatically manages index injection without editing each client's shared global configuration file (`settings.json` / `hooks.json`).


## Installation

**Claude Code**

```bash
claude plugin marketplace add zthxxx/zthxxx-skills
claude plugin install patchouli-go@zthxxx-skills
```

**Codex CLI**

```bash
codex plugin marketplace add zthxxx/zthxxx-skills
codex plugin add patchouli-go@zthxxx-skills
```

**Antigravity CLI (`agy`)**

```bash
agy plugin install https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go
```


## Register Local Repositories

The plugin hooks stay completely decoupled from private repository paths and take no repository arguments on the command line.
After installing the plugin, register the knowledge-experience repositories on the current machine in the fixed global config `~/.config/patchouli-go/patchouli-go.yaml`:

```bash
bun <plugin-dir>/skills/patchouli-go/scripts/register.ts add \
  ~/<knowledge-repo-1> \
  ~/<knowledge-repo-2>
```

At every session start (and after compaction where supported), the bundled `SessionStart` hook reads `~/.config/patchouli-go/patchouli-go.yaml`, resolves each repository's applicable top-level, `hosts/<tag>/`, and `hosts/<hostname>/` indexes, rewrites relative links to direct `~/` paths, and injects them into context.
If `~/.config/patchouli-go/patchouli-go.yaml` is missing, has an empty `repos` list, or points to a non-existent directory, the hook exits non-zero with a clear error message prompting you to configure it (or uninstall the plugin on machines that do not use knowledge-experience repositories).
Uninstalling the plugin cleanly removes its hooks and skill together.

