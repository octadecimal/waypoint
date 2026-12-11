# Codex provider

How the provider-neutral [model routing](../model-routing.md) policy maps onto
Codex. The live tool schema and available-model list remain authoritative.

## Role mapping

| Key | Model |
| --- | --- |
| `planner` | `gpt-6-astra` |
| `worker.narrow` | `gpt-5.6-luna` |
| `worker.routine` | `gpt-5.6-terra` or `gpt-5.6-sol` |
| `worker.difficult` | `gpt-5.6-sol` or `gpt-6-astra` |

When available, `gpt-6-astra` with `high` effort is the planning default; use more
effort when the problem warrants it. Astra is the high-capability planner and visual
designer, not the cheap exploration worker. An Astra coordinator runs on the planner
model; a non-Astra coordinator dispatches or reuses one Astra planner. If neither an
Astra conversation nor an Astra child is available, the planner is unavailable:
explain the limitation and ask for a planning fallback or a model switch; do not
silently label another model Astra.

The following are starting candidates, conditional on the session's actual
allowlist and capability/cost information, not a price table:

| Work | Starting candidate | Effort |
| --- | --- | --- |
| Narrow lookup, mechanical edit, bounded fix with a strong regression check | `gpt-5.6-luna` | low or medium |
| Routine implementation or investigation needing broader coding context | `gpt-5.6-terra` or `gpt-5.6-sol` | medium |
| Difficult diagnosis or consequential review | `gpt-5.6-sol` or `gpt-6-astra` | high |
| Architecture, task decomposition, material replanning, integrated plan review | `gpt-6-astra` | high |
| Visual design, layout, interaction, or mockup authoring and revision | `gpt-6-astra` | high |

## Dispatch header

| Field | `collaboration.spawn_agent` translation |
| --- | --- |
| `task` | `task_name` |
| `role` | With `tier`, selects `model` from the role mapping |
| `tier` | With `role`, selects `model` from the role mapping |
| `effort` | `reasoning_effort`, a supported level |
| `history` | `none` → `fork_turns: "none"`; a small partial history → a supported numeric string |
| `write_scope` | Stated in `message`; `read-only` means the worker edits nothing |
| `message` | `message` |

Set model and reasoning effort explicitly. In the current
`collaboration.spawn_agent` surface, use `fork_turns: "none"` for a focused brief,
or a supported numeric string for a small partial history. A full-history fork
inherits the parent and does not accept overrides. Never send the literal value
`"partial"`. Adapt to the actual tool schema when it differs.

## Follow-ups

Reuse an existing worker for fixes with `followup_task`. The other lifecycle
tools are described in the [Codex tool guidance](../../skills/using-waypoint/references/codex-tools.md).

## Skill invocation

Mention a Waypoint skill as `$skill-name`, for example `$waypoint-plan`.
