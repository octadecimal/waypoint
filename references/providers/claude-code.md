# Claude Code provider

How the provider-neutral [model routing](../model-routing.md) policy maps onto
Claude Code. The live `Agent` tool schema and its `model` enum remain
authoritative.

The `Agent` tool spawns only when the user asks for a subagent, and overrides
`model` or `effort` only when the user or instructions such as CLAUDE.md or a skill
ask for it. The personal instruction installed in `~/.claude/CLAUDE.md` (see the
README) is the user's explicit request for the delegation Waypoint's routing calls
for. Waypoint's skills request the model and `effort` choices, including a model
more capable than the session's own where the role mapping calls for one. Not
delegating outside the routing policy's listed exceptions is a routing failure,
not a permitted choice.

## Role mapping

| Key | `model` alias |
| --- | --- |
| `planner` | `fable` if available, otherwise `opus`; record which one ran |
| `worker.narrow` | `haiku` |
| `worker.routine` | `sonnet` |
| `worker.difficult` | `opus` |

`fable` is available when it is present in the live `model` enum and a dispatch
with it succeeds. Otherwise use `opus` as the planner and record the fallback.
Once a `fable` dispatch fails as unavailable (for example, an HTTP 429 that
requires usage credits), keep using `opus` as the planner for the rest of the
session and record it; do not retry `fable` on each dispatch. If an existing
`fable` planner fails mid-session on a follow-up, start an `opus` planner, pass it
the prior planner's recorded decisions, and record the switch.
Opus is a defined planner fallback, not a relabel. A coordinator runs on the
planner model only when it runs on the model this selection picks. Identify the
coordinator's own model only from the model id the session states (for example
in its system or environment information); if no model id is stated, treat the
coordinator as not running on the planner model. Only when neither `fable` nor
`opus` is available is the planner unavailable: explain the limitation and ask
for a planning fallback or a model switch; never relabel another model as the
planner. Fable is never used for a worker tier.

"Astra" in a request or instruction means the planner role, which resolves to the
selection above.

## Dispatch header

| Field | `Agent` tool translation |
| --- | --- |
| `task` | `description` |
| `role` | With `tier`, selects `model` from the role mapping |
| `tier` | With `role`, selects `model` from the role mapping |
| `effort` | `effort`, a level from the live schema |
| `history` | `none` → a fresh agent with `subagent_type: "general-purpose"`; never `fork` when overriding the model. There is no partial-history mode: use `none` and put the needed recent context in `prompt` |
| `write_scope` | Stated in `prompt`; `read-only` means the agent edits nothing |
| `message` | `prompt` |

Always set `subagent_type: "general-purpose"`, `model`, and `effort` explicitly.
A `fork` inherits the parent's context and model and ignores a `model` override,
so it never serves a routed dispatch.

Issue independent parallel dispatches as multiple `Agent` calls in one message.
Agents run in the background by default; set `run_in_background: false` only when
the next step depends on the result and nothing else can usefully run meanwhile.

## Follow-ups

Record each dispatched agent's id. Reuse that worker for fixes with `SendMessage`
to the recorded id; a new `Agent` call starts a fresh agent without the worker's
context.

## Skill invocation

Invoke a Waypoint skill with the `Skill` tool and its namespaced name, for example
`waypoint:waypoint-plan`.
