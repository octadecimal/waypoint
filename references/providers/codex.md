# Codex provider

How the provider-neutral [model routing](../model-routing.md) policy maps onto
Codex. The live tool schema and available-model list remain authoritative.

## Role mapping

| Key | Model family |
| --- | --- |
| `planner` | `Astra` |
| `worker.narrow` | `Luna` |
| `worker.routine` | `Terra` or `Sol` |
| `worker.difficult` | `Sol` or `Astra` |

Resolve a family to the newest version of that family in the live model list (highest version number in the `gpt-<version>-<family>` id), and record the id that ran. As of 2026-12-11 that is `gpt-6.2-astra`, `gpt-6-luna`, `gpt-6.1-terra` and `gpt-6.2-sol`. An explicit model id from the user is a hard requirement and is not re-resolved. If no version of a family is available, follow the fallback rules in the routing policy and disclose the substitute.

When available, the newest Astra with `high` effort is the planning default; use more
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
| Narrow lookup, mechanical edit, bounded fix with a strong regression check | `Luna` | low or medium |
| Routine implementation or investigation needing broader coding context | `Terra` or `Sol` | medium |
| Difficult diagnosis or consequential review | `Sol` or `Astra` | high |
| Architecture, task decomposition, material replanning, integrated plan review | `Astra` | high |
| Visual design, layout, interaction, or mockup authoring and revision | `Astra` | high |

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
