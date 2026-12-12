# patchouli-go Plugin

`patchouli-go` is a cross-project, cross-device knowledge-experience repository specification and toolkit packaged as a multi-client Agent Plugin.
It bundles the `patchouli-go` skill together with isolated `SessionStart` hooks so installing the plugin automatically injects applicable repository indexes at session startup — just like coding agents inject skill descriptions — without modifying each client's shared global configuration file (`settings.json` / `hooks.json`).


## Architecture & How Index Injection Works

1. **Isolated Plugin Hooks (Zero Global Config Pollution)**
   - `hooks/hooks.json` serves Claude Code (`startup|resume|clear|compact`) and Codex CLI (declared via `plugin.json` `extensions.com.openai.hooks`).
   - `hooks.json` at the plugin root serves native Antigravity CLI plugins (`SessionStart` -> `injectSteps[].systemMessage.systemMessage`).
   - Neither hook hardcodes repository paths or accepts repository arguments on the command line.

2. **Fixed Global Configuration (`~/.config/patchouli-go/patchouli-go.yaml`)**
   - Every machine stores its registered knowledge-experience repository list in `~/.config/patchouli-go/patchouli-go.yaml` (respects `XDG_CONFIG_HOME`).
   - Template: [global-config.template.yaml](skills/patchouli-go/references/global-config.template.yaml) · Schema: [global-config.schema.json](skills/patchouli-go/references/global-config.schema.json).
   - Both global and per-repository YAML files follow YAML 1.2 (`%YAML 1.2` + `---`) with `# yaml-language-server: $schema=...`, and the global file header documents `patchouli-go` and its GitHub URL.
   - **Strict Fail-Loud Validation**: If `~/.config/patchouli-go/patchouli-go.yaml` is missing, malformed, has an empty `repos` list, lacks `$schema` / `%YAML 1.2`, or references a non-existent directory, `session-start-hook.ts` exits non-zero (`exit 1`) with an actionable error message prompting you to configure it or uninstall the plugin.

3. **Runtime Flow & Customizable Injection Template**
   - At `SessionStart` (and post-compaction on Claude Code / Codex), `scripts/session-start-hook.ts` reads `~/.config/patchouli-go/patchouli-go.yaml`, validates each repository's `patchouli-go.yaml` (`scope`, optional `entry` / `host_tags`), resolves applicable top-level, `hosts/<tag>/`, and `hosts/<hostname -s>/` indexes, rewrites links to compact repo-relative paths, and renders a `<patchouli-go-inject-index>` catalog grouped by repository using [session-start-context.template.md](skills/patchouli-go/references/session-start-context.template.md) (edit the Markdown template directly to adjust wording or layout without touching TypeScript).
   - Full design specification for discovery, Markdown pointer parsing/filtering, template rendering, and client protocol framing (not synced into installed skills): [docs/session-start-injection.md](docs/session-start-injection.md).
   - The main `SKILL.md` intentionally omits plugin/hook plumbing because runtime agents receive indexes automatically; setup and lifecycle maintenance live in [references/setup.md](skills/patchouli-go/references/setup.md).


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

*(On first launch after installation, approve the plugin's bundled hook once in Codex's `Hooks need review` prompt.)*

**Antigravity CLI (`agy`)**

```bash
agy plugin install https://github.com/zthxxx/zthxxx-skills/tree/main/plugins/patchouli-go
```


## Managing Registered Repositories (`register.ts`)

Use `scripts/register.ts` to initialize and maintain `~/.config/patchouli-go/patchouli-go.yaml`:

```bash
# Create from template (optional; `add` auto-creates with standard header)
bun <plugin-dir>/skills/patchouli-go/scripts/register.ts init

# Register a repository during setup
bun <plugin-dir>/skills/patchouli-go/scripts/register.ts add ~/<knowledge-repo>

# Remove a deleted or retired repository
bun <plugin-dir>/skills/patchouli-go/scripts/register.ts remove ~/<knowledge-repo>

# List currently registered repositories
bun <plugin-dir>/skills/patchouli-go/scripts/register.ts list
```


## Local Verification & Preview (Inside This Repository)

Without installing the plugin into any client directory, run directly from the `zthxxx-skills` repository root to inspect and verify the exact `SessionStart` payload:

```bash
# Human-readable injected text (reads ~/.config/patchouli-go/patchouli-go.yaml)
bun plugins/patchouli-go/skills/patchouli-go/scripts/session-start-hook.ts --format plain

# Exact JSON payloads for Claude Code / Codex and Antigravity CLI
bun plugins/patchouli-go/skills/patchouli-go/scripts/session-start-hook.ts --format claude | jq .
bun plugins/patchouli-go/skills/patchouli-go/scripts/session-start-hook.ts --format agy | jq .

# Run tests by basename (or bare `bun test` for the whole repository)
bun test patchouli.test.ts
bun test agent-cli-smoke.test.ts

# Run official Claude Code plugin eval suite (with-without ablation, synthetic/isolated)
claude plugin eval ./plugins/patchouli-go --ablation with-without --runs 1 --trust-plugin --no-publish
```

Uninstalling the plugin cleanly removes its skill and hooks together.
