# Model routing

Use the live tool schema and available-model list as authoritative. A skill cannot
switch the main conversation's model. Do not invent model identifiers, available
tools, reasoning levels, prices, or measured savings. Do not change account billing
or global model settings to make a route work.

This policy names roles, not models. Read the provider file for the current
harness: [codex.md](providers/codex.md) or [claude-code.md](providers/claude-code.md).
It maps each role and tier to models, and the dispatch header to the actual
dispatch and follow-up tools.

## Roles

- **Planner**: architecture, task decomposition, material replanning, visual
  design, layout, interaction, mockup authoring and revision, interpretation of
  visual feedback, and integrated plan review.
- **Worker**: routine implementation, tests, bounded investigation, and mechanical
  checks, in three tiers: *narrow*, *routine*, and *difficult*.
- **Coordinator**: the main session. It plans, coordinates, reviews, integrates,
  runs final checks, and owns Git and external mutations.

"Astra" in a request or instruction means the planner role, not a model: it
resolves to the current provider's planner model. Only an explicit model
identifier is a hard model requirement.

## Planning ownership

When available, the provider's planner model with `high` effort is the planning
default; use more effort when the problem warrants it. The planner is the
high-capability planner and visual designer, not the cheap exploration worker.
Visual design, layout, interaction, mockup authoring, and mockup revision are
planner work even when the artifact is HTML, CSS, or JavaScript. Apply that
classification before generic routine-code delegation.

A coordinator not running on the planner model automatically creates one planner
and reuses it for user decisions, material replanning, visual design and feedback
interpretation, and final review. The planner is read-only except that a scoped
design assignment may grant it write access to task-owned preview files. A
coordinator running on the planner model may author those previews directly. Pass
the user's actual request, constraints, authorization boundary, and relevant
evidence. Ask it to return decisions, open questions, tasks, and acceptance checks.
A planner dispatched for design performs the work itself and does not delegate.

If the current model's identity is unknown, do not claim it is the planner model.
Prefer an explicitly selected planner child when available. If the provider's
planner model, including any fallback its provider file defines, is available
neither as the conversation's model nor as a child, explain the limitation and ask
for a planning fallback or a model switch; do not silently label another model as
the planner.

## Required implementation routing

Minimize the cost of reaching a verified result, including context, retries, and
review. Choose capability using ambiguity, consequence of error, and strength of
acceptance checks. The following are starting candidates, conditional on the
session's actual allowlist and capability/cost information, not a price table.
The provider file maps each role and tier to models.

| Work | Starting role and tier | Effort |
| --- | --- | --- |
| Narrow lookup, mechanical edit, bounded fix with a strong regression check | worker, narrow | low or medium |
| Routine implementation or investigation needing broader coding context | worker, routine | medium |
| Difficult diagnosis or consequential review | worker, difficult | high |
| Architecture, task decomposition, material replanning, integrated plan review | planner | high |
| Visual design, layout, interaction, or mockup authoring and revision | planner | high |

Do not assume relative prices among middle-tier models without session evidence.
When a preferred worker is unavailable, use an available model suited to the task
and disclose the fallback. Honor user cost limits; if none of the available choices
fits, surface the constraint.

For routine production code or test edits, every coordinator must dispatch or
reuse a cheaper capable edit-only worker. Once a visual design is accepted, its
production implementation follows this route and TDD. Cheaper workers may perform
bounded lookup or mechanical checks for the design, but must not originate the
design or interpret visual feedback. Before dispatch, record the task, model,
effort, and short routing reason; then make the actual dispatch or follow-up call.
One coupled task uses one worker for its complete RED/GREEN cycle. Sequential work
changes scheduling, not worker ownership. The coordinator plans, coordinates,
reviews, integrates, runs final checks, and owns Git and external mutations.

Routine browser investigation with an available Chrome DevTools MCP may go to a
cheaper capable worker. The planner still owns visual design, interaction
decisions, mockup revision, and interpretation of user feedback. Assign one browser
owner for the coupled investigation and repair; do not run parallel workers that
can select pages or race the same browser session.

The only exceptions are:

- the user explicitly requires inline or no-agent execution;
- dispatch or suitable-model selection is actually unavailable in the live tool
  or allowlist; temporarily full slots require reuse or waiting, not inline work;
- the change is pure non-executable prose or a comment typo, with no behavior,
  tests, configuration, dependency, schema, or contract effect.

`Small`, one-file, obvious, coupled, a deadline, or estimated briefing cost are not
exceptions. A fallback requires concrete live evidence such as an unavailable tool,
an allowlist mismatch, or a dispatch error; a coordinator's assertion is not
evidence. Escalate model strength or effort only when new context or observed
evidence justifies it. Consequential non-routine work may use a stronger model, but
do not assume every review requires the planner.

## Dispatch and escalation

Set model and reasoning effort explicitly. Prompt templates describe each dispatch
with a neutral header: `task`, `role`, `tier`, `effort`, `history`, `write_scope`,
and `message`. Translate it with the provider file, which states how to give a
worker a focused brief or a small partial history and which history modes accept
model and effort overrides. Adapt to the actual tool schema when it differs.

Keep workers' context limited to their task, shared contracts, relevant paths and
evidence, acceptance checks, and constraints. Reuse an existing worker for fixes
using the session's supported follow-up tool. Respect the session's slot limit;
avoid nested fan-out and idle duplicate agents. An edit-only worker performs its
assignment itself and never recursively delegates.

On failure, inspect the evidence first. Missing context calls for a corrected
brief; difficult reasoning calls for a stronger supported model or effort. Do not
repeat an unchanged prompt or assume every failing test is model incapability.
After a repeated failure without new evidence, stop that attempt, re-scope or
escalate. Report a genuine blocker when no authorized path remains. Do not invent
an arbitrary success claim to stay within a budget.
