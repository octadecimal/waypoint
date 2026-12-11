# Packaging skills for Codex

Codex-specific packaging facts for skills. Shared authoring rules live in
[skill-authoring-guidance.md](skill-authoring-guidance.md).

## Invocation

Codex invokes a skill by name with a `$skill-name` mention, for example
`$waypoint-plan`.

## UI metadata

Add `agents/openai.yaml` when display metadata helps discovery:

```yaml
interface:
  display_name: "Example Skill"
  short_description: "Describe the user-visible capability"
  default_prompt: "Use $example-skill to handle this request."
policy:
  allow_implicit_invocation: true
```

- The default prompt must mention `$skill-name`.
- Quote strings and keep `short_description` concise.
- Preserve existing policy and dependency fields when editing.
- Automatic invocation stays enabled unless the user asks for explicit-only use;
  set implicit invocation false only when explicitly requested.

## Validation

Run the available Codex skill validator and the package tests. Do not treat
Anthropic product paths, tools, or model claims as Codex facts.
