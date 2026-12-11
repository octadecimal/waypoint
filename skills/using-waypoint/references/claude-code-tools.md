# Claude Code tool guidance

The actual tool schema, available models, permissions, and repository instructions
are authoritative. Do not edit global model/billing settings or enable paid API
fallbacks to make this workflow run. The dispatch, follow-up, and skill-invocation
mappings live in the [provider file](../../../references/providers/claude-code.md);
this guide does not restate them.

- Read [model routing](../../../references/model-routing.md) before edits. The
  planner owns planning and material replanning. Coordinators dispatch or reuse
  cheaper capable workers for routine code and test edits; escalate based on
  evidence.
- With the `Agent` tool, specify a supported model and effort when routing, as the
  provider file's dispatch header table maps them. A `fork` inherits the parent's
  context and model and cannot override them, so use a fresh agent with the
  relevant context supplied explicitly. Never invent `subagent_type`, model, or
  lifecycle parameters absent from the live schema.
- Reuse an implementer for fixes with `SendMessage` to the recorded agent id.
  `SendMessage` continues a worker with its context; a new `Agent` call does not.
  Stop owned background work with the available stop tool; stopping does not undo
  edits. These are separate direct tool calls. `SendMessage` and the stop tool
  may be deferred tools: load them through tool search before concluding that
  follow-up or stopping is unavailable.
- Work locally while workers run. Agents run in the background by default and
  report completion; do not busy-poll. Wait only when the next step depends on the
  result and nothing else can usefully run meanwhile.
- If delegation or model selection is unavailable, preserve the concrete tool,
  model-enum, or dispatch evidence before using an allowed fallback. Full slots call
  for reuse or waiting. Do not claim planner work occurred without an available
  planner model; honor any hard model requirement before dependent work.
- Read-only `git rev-parse --git-dir`, `--git-common-dir`, `git worktree list`, and
  `git branch --show-current` identify linked worktrees and detached HEAD. Inspect
  ownership before creating branches or moving work. Do not assume detached HEAD
  proves a sandbox restriction; use actual tool results.
- If an actual permission/tool constraint blocks branch/push/PR operations, finish
  permitted verification and report the precise remaining action and evidence.
  Use a supported native worktree/handoff surface when available. Do not invent
  UI controls or commit unrelated files to manufacture a handoff.
- Preview UI through supported native visualization/browser tools or the bundled
  companion. Report what was rendered and exercised, distinguishing HTTP checks
  from browser layout/interaction validation.
