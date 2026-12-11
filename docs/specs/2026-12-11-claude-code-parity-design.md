# Waypoint for Claude Code: provider parity design

Status: proposed (awaiting approval)
Date: 2026-12-11

## Intent

Waypoint is a Codex plugin today. Codex usage limits are running out, and the
owner wants the same workflow in Claude Code, interchangeable between providers:
work started under one provider can be resumed under the other from the same
plans, skill names, and delivery checkpoint, with identical behavior.

## Goals

- One repository publishes Waypoint as both a Codex plugin and a Claude Code
  plugin.
- **Absolute behavioral parity.** The same 14 skills, names, gates, modes
  (collaborative, auto, plan-only, local-only, no-push, no-PR), authorization
  rules, continuation rule, checkpoint, review loops, CI completion, hands-on
  testing handoff, and merge approval apply on both providers. Only the mapping
  from roles to models and tools differs.
- Mid-task provider switching: a checkpoint, plan, or ledger written under one
  provider is valid input for the other.
- Skill references in consuming repositories (for example Folkstead's
  `waypoint:executing-plans`) keep working unchanged on both providers.
- Codex behavior is unchanged by the port.

## Non-goals

- Catching up with upstream Superpowers changes after 6.3.0 (the baseline).
  That is a separate, later decision applied to both providers at once.
- New workflow features or rule changes for either provider.
- Other harnesses (Cursor, Gemini, and so on).
- Changes to consuming repositories, except the follow-up noted below.

## Anti-goals

- Two copies of a skill, or provider-specific behavior in shared skill text.
  Any divergence in gates, authorization, or stopping points is a failure even if
  each provider works on its own.
- A Codex regression introduced by neutralizing shared text.
- Invented model identifiers or tool parameters; claiming a planner ran when the
  required model was unavailable.
- A provider where Waypoint silently fails to engage. Parity is judged by
  behavior, not by identical loading mechanics (see "Loading on Claude Code").

## Constraints

- Existing CI: Python 3.12 unit tests and Node 22 preview-companion tests on
  Ubuntu and Windows. Both must keep passing; new checks join the same workflow.
- Portable helpers (Python, Node) already avoid Bash and work for both providers.
- Superpowers MIT notice and replacement map remain.
- Claude Code's `Agent` tool takes model aliases (`opus`, `sonnet`, `haiku`,
  `fable`), an optional `effort`, and continues an agent with `SendMessage`.
  Codex uses `collaboration.spawn_agent`, `followup_task`, `fork_turns`.

## Approaches considered

1. **One repository, provider-neutral skills, thin per-provider adapters
   (chosen).** Shared skills speak in roles; one reference file per provider maps
   roles to models and tools. Both manifests live in the repository. Cost: shared
   Codex skill text is edited, so Codex parity must be re-verified.
2. **Separate Claude copy.** Fastest and leaves Codex untouched, but fixes land
   twice and the copies drift, defeating interchangeability.
3. **Single source with a build step generating per-provider packages.** Strong
   separation, but a build pipeline for mostly Markdown; unjustified.

The owner chose approach 1.

## Decided design

### Roles replace model names in shared text

- **Planner**: architecture, task decomposition, material replanning, UI and
  visual design, mockup authoring and revision, interpretation of visual
  feedback, integrated plan review. (Today's "Astra" role.)
- **Worker**: routine implementation, tests, bounded investigation, mechanical
  checks, in tiers: *narrow*, *routine*, *difficult*.
- **Coordinator**: the main session; plans, coordinates, reviews, integrates,
  runs final checks, owns Git and external mutations. Unchanged.

All ownership rules in `references/model-routing.md` are kept verbatim in
meaning, rewritten with role names. "Astra" survives only as the Codex planner
model in the Codex provider file.

### Provider mapping

| Role / tier | Codex | Claude Code |
| --- | --- | --- |
| Planner (high effort) | `Astra` | `fable` (Fable 5.2) if available, otherwise `opus` (Opus 5.5) |
| Worker, narrow | `Luna` | `haiku` (Haiku 5.5) |
| Worker, routine | `Terra` / `Sol` | `sonnet` (Sonnet 5.5) |
| Worker, difficult diagnosis / consequential review | `Sol` / `Astra` | `opus` |

Codex families resolve to the newest version in the live list (revised 2026-12-11; see `references/providers/codex.md`).

Claude Code planner selection (owner's decision): use Fable 5.2 when the live
model list offers it, otherwise Opus 5.5, and record which one ran. Opus is a
defined fallback, not a relabel; only when neither is available does the
"planner unavailable" rule below apply. Fable is not used for worker tiers.

A coordinator running on the provider's planner model plans directly (as an
Astra coordinator does today); otherwise it dispatches one planner child and
reuses it, exactly as now.

**"Astra" in instructions means the planner role on both providers** (owner's
decision: Astra is the role, not the model). A request or repository instruction
such as "Use Astra for planning" resolves to the current provider's planner
model. The existing rule is kept and stated once in neutral form: if the
provider's planner model is unavailable, explain the limitation and ask for a
fallback or a model switch; never relabel another model as the planner. Only an
explicit model identifier (for example `gpt-6-astra`) is a hard model
requirement. Scenario D's expected result is updated to match on both providers.

**Delegation authority on Claude Code** (builder's call, settled here): Claude
Code's `Agent` tool rules allow spawning, explicit `effort`, and a costlier
model than the session's own when a skill or `CLAUDE.md` asks. `using-waypoint`
and the Claude provider file state that request explicitly, so the personal
instruction text stays identical on both providers. Failing to delegate without
concrete tool or allowlist evidence is a parity failure, exactly as on Codex.

### File layout

- `references/model-routing.md`: provider-neutral policy (roles, tiers,
  ownership, required worker routing, exceptions, escalation).
- `references/providers/codex.md`: current Codex table and `spawn_agent` /
  `followup_task` / `fork_turns` rules, moved from `model-routing.md` and the
  prompt templates.
- `references/providers/claude-code.md`: the Claude table and `Agent` tool rules:
  `subagent_type: general-purpose`, explicit `model` and `effort`, a fresh agent
  for a focused brief (never `fork` when overriding model), `SendMessage` for
  fix rounds 1–3, foreground versus background dispatch, parallel calls in one
  message.
- `skills/using-waypoint/references/codex-tools.md` stays;
  `skills/using-waypoint/references/claude-code-tools.md` is added with the
  equivalent guidance. `using-waypoint` reads the file for the current harness.
- Prompt templates (`implementer-prompt.md`, `task-reviewer-prompt.md`,
  `re-review-prompt.md`, `code-reviewer.md`, `plan-document-reviewer-prompt.md`,
  `spec-document-reviewer-prompt.md`) replace their `collaboration.spawn_agent:`
  YAML blocks with a neutral dispatch header (role, tier, effort, history: none,
  write scope) that each provider file translates.
- Skill cross-references written as `$skill-name` (Codex mention syntax) become
  neutral links to the skill, with each provider file stating how to invoke a
  skill (`$name` in Codex, the Skill tool with `waypoint:name` in Claude Code).
- `writing-skills` and its references gain the Claude Code packaging facts
  (frontmatter, `.claude-plugin` manifest, namespacing) alongside the Codex ones
  (`agents/openai.yaml`); authoring rules stay shared.
- `skills/*/agents/openai.yaml` stay; Claude Code ignores them.

### Manifests and installation

- Add `.claude-plugin/plugin.json` (name `waypoint`, same description in
  neutral terms, `skills` at `./skills/`) and `.claude-plugin/marketplace.json`
  so `/plugin marketplace add octadecimal/waypoint` (or the local path) installs
  it. The Codex manifest and personal marketplace instructions are unchanged.
- Both manifests carry the same base version; a test enforces it.
- Install on Claude Code replaces Superpowers: install and validate Waypoint,
  then remove `superpowers@claude-plugins-official`, then add the same personal
  instruction used for Codex to `~/.claude/CLAUDE.md`.
- README gains a Claude Code install section mirroring the Codex one.

### Loading on Claude Code (revised 2026-12-11, owner-approved)

The original design forbade a session hook so both providers would load Waypoint
the same way. A real-tool trial disproved that: a fresh Claude Code session with
the personal instruction in `~/.claude/CLAUDE.md` never invoked
`waypoint:using-waypoint` and edited inline instead of dispatching a worker.
Superpowers ships a Claude SessionStart hook for the same reason.

- The Claude plugin declares a `SessionStart` hook (matcher
  `startup|clear|compact`) inline in `.claude-plugin/plugin.json`, so Codex never
  sees it. It runs a Node script under `scripts/` that prints Claude Code's hook
  JSON (`hookSpecificOutput.additionalContext`) containing a short preamble
  (Waypoint is active; the harness is Claude Code; invoke Waypoint skills with the
  Skill tool before acting on development work) followed by the full text of
  `skills/using-waypoint/SKILL.md`.
- Node is already a Waypoint requirement (preview companion). If the script
  fails, it must exit 0 with no output rather than block the session.
- Codex keeps loading Waypoint from personal instructions; its manifest declares
  no hook. The personal instruction text stays identical on both providers.
- Verification adds: the hook output is valid JSON carrying the skill text, and
  the real-tool routing trial passes on Claude Code with the hook installed.

### Cross-provider continuity

- The checkpoint location (`<git-common-dir>/waypoint/`) and execution artifacts
  (`.waypoint/sdd/`) are shared.
- The checkpoint gains one field, `Provider / coordinator model`, and
  `Workers / ledger` already records the actual model per worker. On resume,
  a different provider is a fact to record, not a new authorization; workers
  owned by the other provider are treated as unavailable and their tasks are
  reassigned after inspecting their recorded evidence.

### UI previews

The bundled Node companion is the shared fallback for both providers. Inline
surfaces are used when the harness advertises them (Codex visualization; in T3
Code, `html_preview` / `html_render`). Rules about choices, feedback, and
authorization are unchanged.

## Verification

- **Static parity tests** (added to `tests/`, run in existing CI):
  - Claude manifest and marketplace validate; versions match the Codex manifest.
  - Shared skill and reference text contains no provider tool names or model IDs
    (`spawn_agent`, `followup_task`, `fork_turns`, `gpt-`, `Agent` tool,
    `SendMessage`, Claude model aliases, `$skill` mentions); only files under
    `references/providers/` and the per-provider tool guides may.
  - Both provider files define every role and tier key, and every neutral
    dispatch header field.
  - Existing tests (catalogue, links, no legacy dependency) still pass.
- **Behavior scenarios** (`tests/scenarios.md`): each scenario gains an
  expectation that holds on both providers; run them on Claude Code and spot-run
  the routing, authorization, and CI-freshness scenarios on Codex to confirm no
  regression. Add one cross-provider scenario: start a plan under Codex, stop
  after a worker handoff, resume under Claude Code from the checkpoint, and
  reach the same next action.
- Fresh Claude Code session after install: all 14 `waypoint:` skills listed,
  Superpowers absent.

### Release gate (owner's decision: option A)

Before merge, with real tool-exercising runs:

1. All static tests green in CI on Ubuntu and Windows.
2. All scenarios run on Claude Code.
3. Codex runs on the refactored text, in this priority order, kept as short as
   possible (plan-only or stop at the first decision point, a scratch repository,
   no real implementation where the scenario allows): routing (B/H/K), then
   authorization, then CI freshness, then the cross-provider handoff.

Codex quota is very limited (about 2% of a weekly allowance at decision time),
so each Codex run's outcome is recorded in the PR as it happens. If quota runs
out before all four finish, the completed runs stay as evidence, the remaining
ones are listed as outstanding, and the owner decides whether to merge or wait
for the reset; that state is not presented as a pass.

## Follow-up outside this repository

Folkstead's `AGENTS.md` says "Use Astra for architecture, planning, visual
design…". Reword to "the Waypoint planner" in a separate Folkstead PR so it reads
correctly under both providers.

## Left to the builder

- Exact wording of neutralized sentences, provided meaning is unchanged.
- Name and shape of the neutral dispatch header.
- Version number for the first dual-provider release.
- How the parity test's allowlist is expressed.
- Whether the README splits into per-provider install pages.
