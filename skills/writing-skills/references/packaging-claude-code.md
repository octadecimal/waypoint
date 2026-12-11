# Packaging skills for Claude Code

Claude Code-specific packaging facts for skills. Shared authoring rules live in
[skill-authoring-guidance.md](skill-authoring-guidance.md).

## Skill files

- Each skill lives at `skills/<name>/SKILL.md`.
- `SKILL.md` frontmatter carries `name` and `description`.
- Codex-only `agents/openai.yaml` files are ignored by Claude Code; see
  [packaging-codex.md](packaging-codex.md).

## Invocation

Plugin skills are namespaced `<plugin>:<skill>`, for example
`waypoint:waypoint-plan`, and are invoked through the Skill tool.

## Plugin manifests

- `.claude-plugin/plugin.json` is the plugin manifest.
- `.claude-plugin/marketplace.json` is added for distribution.

## Validation

Validate the plugin with `claude plugin validate <path>`, then run the package
tests.
