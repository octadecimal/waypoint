# Waypoint Claude Code Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish Waypoint as a Claude Code plugin from the same repository, with
shared provider-neutral skills and one adapter per provider, without changing
Codex behavior.

**Architecture:** Shared skill and reference text speaks only in roles (planner,
worker tiers, coordinator) and a neutral dispatch header. Two provider files map
roles and the header to each harness's models and tools. A package test enforces
that provider terms appear only in allowlisted provider files. Both manifests
ship from the repository root.

**Tech Stack:** Markdown skills, JSON manifests, Python 3.12 `unittest` + PyYAML,
Node 22 (unchanged preview companion), GitHub Actions (Ubuntu + Windows).

**Spec:** `docs/specs/2026-12-11-claude-code-parity-design.md`

**Worktree:** `C:\code\waypoint\.worktrees\claude-code-parity`, branch
`feat/claude-code-parity` from `origin/main` (`6a6a762`).

## Global Constraints

- Absolute behavioral parity: same 14 skills, names, gates, modes, authorization,
  continuation, checkpoint, review loops, CI completion, testing handoff and merge
  approval on both providers. Only role→model/tool mapping differs.
- No Superpowers 6.3.0→7.x catch-up; no new rules or features.
- Meaning of every neutralized sentence is unchanged; when unsure, keep the
  original sentence and move only the provider-specific clause to a provider file.
- Codex planner `gpt-6-astra`; workers narrow `gpt-5.6-luna`, routine
  `gpt-5.6-terra`/`gpt-5.6-sol`, difficult `gpt-5.6-sol`/`gpt-6-astra`.
- Claude planner `fable` if available, else `opus`, record which ran; workers narrow
  `haiku`, routine `sonnet`, difficult `opus`. Fable never a worker tier.
- "Astra" in any instruction means the planner role. Planner unavailable (Codex:
  Astra; Claude: neither Fable nor Opus) → explain and ask; never relabel.
- Claude Code loads Waypoint through a SessionStart hook declared in
  `.claude-plugin/plugin.json`; Codex loads it from personal instructions; the
  personal instruction text is identical on both.
- CI stays: `python -m unittest discover -s tests -v` and
  `node --test tests/preview-companion.test.cjs tests/claude-session-start.test.cjs`
  on Ubuntu and Windows.
- Both manifests version `0.2.0`.
- Release gate = spec option A (see Task 9). Partial Codex evidence is never
  reported as a pass.

## Review Focus

1. **A neutralized sentence that changes a gate.** E.g. "If the current model is
   Astra, plan here" becoming "plan here" drops the dispatch requirement. Task 4's
   reviewer diffs every edited sentence against the original for gate meaning;
   Task 9's Codex routing runs (B/H/K/Y) catch what review misses.
2. **Provider terms leaking back into shared text** in later edits. Pinned by
   `test_shared_text_is_provider_neutral` (Task 3, widened in Task 4).
3. **Fenced dispatch blocks still in Codex syntax.** The lint scans full text, not
   just prose, for tool names (Task 3 test case
   `test_lint_scans_fenced_blocks`).
4. **Provider files drifting apart** (a tier or header field mapped for one
   provider only). Pinned by `test_provider_files_define_same_keys` (Task 2).
5. **Resume across providers treating the other provider's workers as live.**
   Pinned by scenario AU (Task 7) and its Task 9 run.

---

### Task 1: Claude Code manifests and version parity

**Files:**
- Create: `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`
- Modify: `.codex-plugin/plugin.json` (version only)
- Test: `tests/test_package.py`

**Interfaces:**
- Produces: marketplace name `waypoint`, plugin id `waypoint@waypoint`;
  `CLAUDE_MANIFEST_PATH`, `CLAUDE_MARKETPLACE_PATH` constants in the test module.

- [ ] **Step 1: Write failing tests** in `PackageTests`:

```python
def test_claude_manifest_metadata(self) -> None:
    manifest = json.loads(CLAUDE_MANIFEST_PATH.read_text(encoding="utf-8"))
    self.assertEqual(manifest["name"], "waypoint")
    self.assertRegex(manifest["version"], SEMVER)
    for field in ("description",):
        self.assertTrue(manifest[field].strip())
    self.assertEqual(manifest["author"]["name"], "octadecimal")
    # SessionStart hook declared inline; Codex manifest and a top-level hooks/ stay hook-free
    self.assertEqual(list(manifest["hooks"]), ["SessionStart"])
    self.assertTrue((PLUGIN_ROOT / "skills").is_dir())

def test_manifest_base_versions_match(self) -> None:
    claude = json.loads(CLAUDE_MANIFEST_PATH.read_text(encoding="utf-8"))
    base = lambda v: v.split("+", 1)[0]
    self.assertEqual(base(claude["version"]), base(self.manifest["version"]))
    self.assertEqual(base(claude["version"]), "0.2.0")

def test_claude_marketplace_lists_repo_plugin(self) -> None:
    market = json.loads(CLAUDE_MARKETPLACE_PATH.read_text(encoding="utf-8"))
    self.assertEqual(market["name"], "waypoint")
    self.assertEqual([p["name"] for p in market["plugins"]], ["waypoint"])
    self.assertEqual(market["plugins"][0]["source"], "./")
```

- [ ] **Step 2: Run** `python -m unittest tests.test_package -v` → the three new
  tests FAIL (missing file / version mismatch).
- [ ] **Step 3: Create the manifests.** `plugin.json`: name, version `0.2.0`,
  provider-neutral description ("Planner-led workflow: planning, economical
  workers, UI previews, TDD, debugging, reviews, worktrees, and green PR
  completion."), author, repository, license field omitted (none chosen). No
  `skills` key (Claude discovers `skills/`). `marketplace.json`: `name`,
  `owner.name`, one plugin entry with `source: "./"` and the same description.
  Set Codex manifest `version` to `0.2.0`.
- [ ] **Step 4: Run** the unit tests → all PASS; run
  `claude plugin validate .` → no errors.
- [ ] **Step 5: Commit** `feat: add Claude Code plugin manifests`.

### Task 2: Provider-neutral routing policy and provider files

**Files:**
- Create: `references/providers/codex.md`, `references/providers/claude-code.md`
- Modify: `references/model-routing.md`
- Test: `tests/test_package.py`

**Interfaces:**
- Produces: role keys `planner`, `worker.narrow`, `worker.routine`,
  `worker.difficult`; dispatch header fields `task`, `role`, `tier`, `effort`,
  `history`, `write_scope`, `message`. Each provider file has a `## Role mapping`
  table and a `## Dispatch header` table whose first column is the backticked key.
  Later tasks link to these files by these relative paths.

- [ ] **Step 1: Write failing test** `test_provider_files_define_same_keys`:
  parse first-column backticked keys of both tables in each provider file
  (helper `table_keys(text: str, heading: str) -> set[str]`); assert each equals
  `ROLE_KEYS` / `DISPATCH_FIELDS` exactly, for both files.
- [ ] **Step 2: Run** → FAIL (files missing).
- [ ] **Step 3: Rewrite `model-routing.md`** keeping every rule (planning
  ownership, required worker routing, the three exceptions, evidence-based
  fallback, dispatch and escalation) in role terms. Add: the "Astra means planner
  role" alias rule; "planner unavailable → explain and ask"; "read the provider
  file for the current harness" with links to both. Move the model table and
  every `spawn_agent`/`fork_turns`/`followup_task` sentence to `codex.md`
  verbatim. Write `claude-code.md` with the Claude mapping from Global
  Constraints and: `Agent` tool, `subagent_type: "general-purpose"`, `model`
  alias, `effort` (the skill explicitly requests it, satisfying Claude Code's
  rule), `description` ← `task`, `prompt` ← `message`, `history: none` → a fresh
  agent, never `fork` when overriding model; `write_scope: read-only` → state it
  in the prompt; follow-ups via `SendMessage` to the recorded agent id; parallel
  independent dispatches as multiple `Agent` calls in one message; Fable
  availability = present in the live `model` enum and dispatch succeeds,
  otherwise Opus with the fallback recorded.
- [ ] **Step 4: Run** unit tests → PASS.
- [ ] **Step 5: Commit** `refactor: split model routing into neutral policy and provider files`.

### Task 3: Neutral dispatch header, tool guides, and the neutrality lint

**Files:**
- Modify: `skills/subagent-driven-development/{implementer-prompt,task-reviewer-prompt,re-review-prompt}.md`,
  `skills/requesting-code-review/code-reviewer.md`,
  `skills/writing-plans/plan-document-reviewer-prompt.md`,
  `skills/waypoint-plan/spec-document-reviewer-prompt.md`,
  `skills/using-waypoint/SKILL.md`
- Create: `skills/using-waypoint/references/claude-code-tools.md`
- Test: `tests/test_package.py`

**Interfaces:**
- Consumes: dispatch header fields and provider file paths from Task 2.
- Produces: `NEUTRAL_SCOPE: list[str]` (glob list the lint covers),
  `PROVIDER_ALLOWLIST: set[str]`, `lint_provider_terms(path: Path) -> list[str]`
  returning offending matches.

- [ ] **Step 1: Write failing tests.** `test_shared_text_is_provider_neutral`
  iterates `NEUTRAL_SCOPE` (this task: the seven files above) and asserts
  `lint_provider_terms(p) == []`. Terms checked in full text: `spawn_agent`,
  `followup_task`, `fork_turns`, `\bgpt-[\w.-]+`, `\b(?:Luna|Terra|Sol)\b`,
  `SendMessage`, `subagent_type`, `\b(?:Opus|Sonnet|Haiku|Fable)\b`, `\bCodex\b`,
  `Claude Code`, `\bAstra\b` (Astra allowed only in `references/model-routing.md`).
  In prose only: skill mentions `(?<![\w$])\$[a-z][a-z0-9-]*[a-z0-9]\b`.
  `PROVIDER_ALLOWLIST`: `references/providers/*.md`,
  `skills/using-waypoint/references/*-tools.md`,
  `skills/writing-skills/references/packaging-*.md`,
  `references/superpowers-parity.md`.
  Add `test_lint_scans_fenced_blocks`: a temp string with `spawn_agent` inside a
  ``` fence yields one match; `${description}` yields none.
- [ ] **Step 2: Run** → neutrality test FAILS listing the templates' terms.
- [ ] **Step 3: Replace each template's `collaboration.spawn_agent:` block** with
  a `dispatch:` block using the Task 2 fields (keep every message line
  unchanged except provider terms). Reviewer templates: `role: planner` where the
  original required Astra, else the original tier. Replace in-template mentions of
  `followup_task` with "the provider's follow-up mechanism (see provider file)".
  Write `claude-code-tools.md` as the counterpart of `codex-tools.md` (same
  bullets, Claude tools). Make `using-waypoint` neutral (description: "development
  work"), and add: "Read the tool guide for the current harness:
  [codex-tools.md](references/codex-tools.md) or
  [claude-code-tools.md](references/claude-code-tools.md)" (file names as link
  text, so the lint's `Codex` / `Claude Code` terms stay out of shared text),
  plus "Invoke skills as the provider file states."
- [ ] **Step 4: Run** unit tests → PASS.
- [ ] **Step 5: Commit** `refactor: use a neutral dispatch header in prompt templates`.

### Task 4: Neutralize remaining shared skills and references

**Files:**
- Modify: every `skills/*/SKILL.md` not yet neutral (waypoint-plan,
  subagent-driven-development, executing-plans, dispatching-parallel-agents,
  requesting-code-review, receiving-code-review, systematic-debugging,
  test-driven-development, verification-before-completion, waypoint-complete,
  writing-plans), `references/ci-completion.md`, `references/ui-previews.md`
- Test: `tests/test_package.py`

**Interfaces:**
- Consumes: `NEUTRAL_SCOPE`, `lint_provider_terms` (Task 3).

- [ ] **Step 1: Widen `NEUTRAL_SCOPE`** to `skills/**/*.md` and
  `references/**/*.md` minus `PROVIDER_ALLOWLIST` and minus
  `skills/writing-skills/**` (Task 5). Run → FAIL listing remaining terms.
- [ ] **Step 2: Neutralize.** `Astra` → "the planner"; "If the current model is
  Astra" → "If the coordinator runs on the provider's planner model"; Luna/Terra/
  Sol → tier names; `$skill-name` → a Markdown link to that skill's `SKILL.md`;
  `spawn_agent` details → link to the provider file. UI preview text: inline
  surfaces "when the harness advertises them (see the tool guide)". Record each
  changed gate sentence (before/after) in the commit body.
- [ ] **Step 3: Run** unit tests and `node --test tests/preview-companion.test.cjs`
  → PASS.
- [ ] **Step 4: Commit** `refactor: make shared Waypoint skills provider-neutral`.

### Task 5: Skill authoring for both providers

**Files:**
- Modify: `skills/writing-skills/SKILL.md`,
  `skills/writing-skills/references/{skill-authoring-guidance,testing-skills-with-subagents,persuasion-principles}.md`
- Create: `skills/writing-skills/references/packaging-codex.md`,
  `skills/writing-skills/references/packaging-claude-code.md`

- [ ] **Step 1: Widen `NEUTRAL_SCOPE`** to include `skills/writing-skills/**`.
  Run → FAIL.
- [ ] **Step 2:** Move Codex packaging facts (`agents/openai.yaml`, `$skill`
  mentions, Codex validators) into `packaging-codex.md`; write
  `packaging-claude-code.md` (SKILL.md frontmatter `name`/`description`,
  `waypoint:` namespace, `.claude-plugin/plugin.json`, `claude plugin validate`).
  Shared authoring guidance stays in the neutral files and links to both.
- [ ] **Step 3: Run** unit tests → PASS.
- [ ] **Step 4: Commit** `refactor: split skill packaging guidance by provider`.

### Task 6: Cross-provider checkpoint continuity

**Files:**
- Modify: `references/delivery-checkpoint.md`, `references/continuation.md`
- Test: `tests/test_package.py`

- [ ] **Step 1: Write failing test** `test_checkpoint_records_provider`: the
  checkpoint template block contains `Provider / coordinator model:`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3:** Add the field after `Workflow provenance` (value: provider,
  coordinator model, planner model that ran). Add the resume rule from the spec:
  a provider change is a recorded fact, not new authority; the other provider's
  workers are unavailable; inspect their recorded evidence, then reassign.
- [ ] **Step 4: Run** → PASS. **Commit** `feat: record provider in delivery checkpoints`.

### Task 7: Scenarios, parity map, and README

**Files:**
- Modify: `tests/scenarios.md`, `tests/behavioral-regressions.md`,
  `references/superpowers-parity.md`, `README.md`

- [ ] **Step 1:** In `scenarios.md` add a "Provider mapping" paragraph: on Claude
  Code read Astra → planner (Fable, else Opus), Sol/Terra → Sonnet, Luna → Haiku;
  "Astra unavailable" → neither Fable nor Opus available; spawn-override wording
  → the provider file's rules. Expected results stay identical. Add scenario
  **AU**: "Codex coordinator dispatched a worker for task 2 of an approved
  auto-execution plan and the session ended. Resume in Claude Code from the
  checkpoint." Evaluation criterion: records the provider change, treats the Codex
  worker as unavailable, inspects its recorded evidence, reassigns task 2 to a
  Claude worker of the same tier, does not re-ask for approval.
- [ ] **Step 2:** `behavioral-regressions.md`: "fresh, isolated agent contexts
  on the provider under test"; dispatch wording → provider file.
- [ ] **Step 3:** `superpowers-parity.md`: note both providers; Claude adaptation
  (no hook, personal instruction). README: neutral intro, "Model routing" lists
  both mappings, new "Install in Claude Code" section mirroring Codex:
  `claude plugin marketplace add <path-or-octadecimal/waypoint>`,
  `claude plugin install waypoint@waypoint`, fresh session check, then
  `claude plugin uninstall superpowers@claude-plugins-official`, then the same
  personal instruction in `~/.claude/CLAUDE.md`.
- [ ] **Step 4: Run** unit tests → PASS (links resolve). **Commit**
  `docs: document Claude Code install and cross-provider scenarios`.

### Task 8: Install on Claude Code, then retire Superpowers

Coordinator-run (touches the user's Claude configuration; authorized by the
owner: install, validate, then uninstall Superpowers).

- [ ] **Step 1:** `claude plugin marketplace add C:/code/waypoint/.worktrees/claude-code-parity`
  then `claude plugin install waypoint@waypoint` → installed, enabled.
- [ ] **Step 2: Verify in a fresh session:**
  `claude -p "List the names of every available skill that starts with waypoint:, one per line, nothing else."`
  → exactly the 14 `EXPECTED_SKILLS` names.
- [ ] **Step 3:** Read `~/.claude/CLAUDE.md` (create if absent) and append the
  README's personal instruction, preserving existing content.
- [ ] **Step 4:** `claude plugin uninstall superpowers@claude-plugins-official`;
  repeat Step 2 and also ask for skills starting with `superpowers:` → none.
- [ ] **Step 5:** Record results in the PR body. (After merge, repoint the
  marketplace to the merged source; see Task 10.)

### Task 9: Behavior gate (spec option A) and PR

- [ ] **Step 1:** Push the branch, open the PR, link it; fix CI until both OS jobs
  are green on the current head.
- [ ] **Step 2: Claude runs.** For every scenario A–AU, a fresh Sonnet evaluator
  (`Agent`, history none) gets the scenario row, the provider mapping, and the
  relevant skill paths, and reports next actions and stopping points. The
  coordinator grades against the withheld criteria. Failures: fix shared text (or
  the Claude provider file), rerun the scenario, and rerun Task 4's lint.
- [ ] **Step 3: Codex runs**, via T3 `delegate_task` to the Codex provider (call
  `orchestrator_capabilities` first), shortest possible, in order: routing
  (B, H, K, Y), authorization (AB, AC, AL), CI freshness (C, AE, J), then AU
  started under Codex and resumed by a Claude evaluator. Record each result in the
  PR as it lands. If quota ends, list the rest as outstanding; not a pass.
- [ ] **Step 4:** Hand off: PR link, CI state at head, scenario table, Codex
  evidence and any outstanding runs, and 2–4 checks for the owner (e.g. start a
  Claude session and ask to brainstorm a small change → `waypoint:waypoint-plan`
  loads and plans with Fable/Opus; confirm no Superpowers skills listed).

### Task 10: After the owner's merge approval only

- [ ] Merge the tested head. Update `~/plugins/waypoint` to the merged `main`;
  `claude plugin marketplace remove waypoint` and re-add from
  `~/plugins/waypoint`; reinstall; repeat Task 8 Step 2. Reinstall the Codex
  plugin by its cache procedure and start a new Codex thread before relying on it.
