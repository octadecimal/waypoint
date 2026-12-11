from __future__ import annotations

import json
import re
import unittest
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlparse

import yaml


PLUGIN_ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = PLUGIN_ROOT / ".codex-plugin" / "plugin.json"
CLAUDE_MANIFEST_PATH = PLUGIN_ROOT / ".claude-plugin" / "plugin.json"
CLAUDE_MARKETPLACE_PATH = PLUGIN_ROOT / ".claude-plugin" / "marketplace.json"
EXPECTED_SKILLS = {
    "waypoint-plan", "waypoint-complete", "using-waypoint",
    "dispatching-parallel-agents", "executing-plans", "receiving-code-review",
    "requesting-code-review", "subagent-driven-development", "systematic-debugging",
    "test-driven-development", "using-git-worktrees", "verification-before-completion",
    "writing-plans", "writing-skills",
}
SEMVER = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
MARKDOWN_LINK = re.compile(r"!?\[[^]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)")
PROVIDER_FILES = (
    PLUGIN_ROOT / "references" / "providers" / "codex.md",
    PLUGIN_ROOT / "references" / "providers" / "claude-code.md",
)
ROLE_KEYS = {"planner", "worker.narrow", "worker.routine", "worker.difficult"}
DISPATCH_FIELDS = {"task", "role", "tier", "effort", "history", "write_scope", "message"}

PROVIDER_ALLOWLIST = {
    "references/providers/*.md",
    "skills/using-waypoint/references/*-tools.md",
    "skills/writing-skills/references/packaging-*.md",
    "references/superpowers-parity.md",
}
ASTRA_ALLOWED = "references/model-routing.md"


def is_neutral_scope(rel: str) -> bool:
    """Shared text must be provider-neutral; provider files are allow-listed.

    A full match is anchored at both ends and `*` stays within one path segment.
    """
    path = PurePosixPath(rel)
    return not any(
        len(path.parts) == len(PurePosixPath(pattern).parts) and path.match(pattern)
        for pattern in PROVIDER_ALLOWLIST
    )


NEUTRAL_SCOPE = sorted(
    rel
    for pattern in ("skills/**/*.md", "references/**/*.md")
    for rel in (path.relative_to(PLUGIN_ROOT).as_posix() for path in PLUGIN_ROOT.glob(pattern))
    if is_neutral_scope(rel)
)

PROVIDER_TERMS = re.compile(
    r"spawn_agent|followup_task|fork_turns|\bgpt-[\w.-]+|\b(?:Luna|Terra|Sol)\b"
    r"|SendMessage|subagent_type|(?i:\b(?:opus|sonnet|haiku|fable|codex|claude)\b)"
    r"|`Agent`|\bAgent tool\b|run_in_background|task_name|reasoning_effort|collaboration\.(?=\w)"
)
# Shared text links provider files by name; drop link targets and those file
# names before matching so a link is not mistaken for provider-specific text.
# A file name is removed only from a path-segment boundary, so a provider word
# joined to it by `/` or `-` is still reported.
LINK_TARGET = re.compile(r"\]\([^)]*\)")
PROVIDER_FILE_NAME = re.compile(
    r"(?<![\w.-])(?:providers/[\w.-]+\.md|(?:codex|claude-code)(?:-tools)?\.md"
    r"|packaging-(?:codex|claude-code)\.md)"
)
ASTRA_TERM = re.compile(r"\bAstra\b")
SKILL_MENTION = re.compile(r"(?<![\w$])\$[a-z][a-z0-9-]*[a-z0-9]\b")


def table_keys(text: str, heading: str) -> set[str]:
    """Return the backticked first-column keys of the table under a `## heading`."""
    keys: set[str] = set()
    in_section = False
    for line in text.splitlines():
        if line.startswith("## "):
            in_section = line[3:].strip() == heading
            continue
        if in_section:
            match = re.match(r"^\|\s*`([^`]+)`\s*\|", line)
            if match:
                keys.add(match[1])
    return keys


def prose_markdown(text: str) -> str:
    """Exclude fenced example documents from live-link validation."""
    lines = []
    fence = None
    for line in text.splitlines():
        match = re.match(r"^\s*(`{3,}|~{3,})", line)
        if match:
            marker = match[1]
            if fence is None:
                fence = marker
            elif marker[0] == fence[0] and len(marker) >= len(fence):
                fence = None
            continue
        if fence is None:
            lines.append(line)
    return "\n".join(lines)


def lint_text(text: str, rel_path: str) -> list[str]:
    """Return provider-specific terms found in shared text."""
    neutralized = PROVIDER_FILE_NAME.sub("", LINK_TARGET.sub("]", text))
    found = [m[0] for m in PROVIDER_TERMS.finditer(neutralized)]
    if rel_path != ASTRA_ALLOWED:
        found += [m[0] for m in ASTRA_TERM.finditer(text)]
    found += [m[0] for m in SKILL_MENTION.finditer(prose_markdown(text))]
    return found


def lint_provider_terms(path: Path) -> list[str]:
    rel = path.resolve().relative_to(PLUGIN_ROOT.resolve()).as_posix()
    if not is_neutral_scope(rel):
        return []
    return lint_text(path.read_text(encoding="utf-8"), rel)


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    def test_manifest_metadata_and_skill_root(self) -> None:
        for field in ("name", "version", "description"):
            self.assertIsInstance(self.manifest.get(field), str)
            self.assertTrue(self.manifest[field].strip(), field)
        self.assertEqual(self.manifest["name"], "waypoint")
        self.assertRegex(self.manifest["version"], SEMVER)
        author = self.manifest.get("author")
        self.assertIsInstance(author, dict)
        self.assertTrue(isinstance(author.get("name"), str) and author["name"].strip())

        skills_value = self.manifest.get("skills")
        self.assertIsInstance(skills_value, str)
        skills_root = (PLUGIN_ROOT / skills_value).resolve()
        self.assertTrue(skills_root.is_relative_to(PLUGIN_ROOT.resolve()))
        self.assertTrue(skills_root.is_dir())

    def test_claude_manifest_metadata(self) -> None:
        manifest = json.loads(CLAUDE_MANIFEST_PATH.read_text(encoding="utf-8"))
        self.assertEqual(manifest["name"], "waypoint")
        self.assertRegex(manifest["version"], SEMVER)
        for field in ("description",):
            self.assertTrue(manifest[field].strip())
        self.assertEqual(manifest["author"]["name"], "octadecimal")
        hooks = manifest["hooks"]
        self.assertEqual(list(hooks), ["SessionStart"])
        commands = [h["command"] for entry in hooks["SessionStart"] for h in entry["hooks"]]
        self.assertEqual(len(commands), 1)
        self.assertIn("scripts/claude-session-start.cjs", commands[0])
        self.assertTrue((PLUGIN_ROOT / "scripts" / "claude-session-start.cjs").is_file())
        self.assertNotIn("hooks", self.manifest)     # Codex declares no hooks
        self.assertFalse((PLUGIN_ROOT / "hooks").exists())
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

    def test_exact_skills_and_skill_documents(self) -> None:
        skills_root = (PLUGIN_ROOT / self.manifest["skills"]).resolve()
        skill_dirs = {path.name for path in skills_root.iterdir() if path.is_dir()}
        self.assertEqual(skill_dirs, EXPECTED_SKILLS)

        for skill_name in EXPECTED_SKILLS:
            skill_path = skills_root / skill_name / "SKILL.md"
            self.assertTrue(skill_path.is_file(), skill_path)
            text = skill_path.read_text(encoding="utf-8")
            self.assertTrue(text.startswith("---\n"))
            parts = text.split("\n---\n", 1)
            self.assertEqual(len(parts), 2, skill_path)
            metadata = yaml.safe_load(parts[0][4:])
            self.assertIsInstance(metadata, dict)
            self.assertEqual(metadata.get("name"), skill_name)
            self.assertIsInstance(metadata.get("description"), str)
            self.assertTrue(metadata["description"].strip())
            self.assertGreaterEqual(len(parts[1].strip().split()), 10, skill_path)

    def test_relative_markdown_links_resolve_inside_plugin(self) -> None:
        markdown_paths = [
            *(PLUGIN_ROOT / "skills").rglob("*.md"),
            *(PLUGIN_ROOT / "references").rglob("*.md"),
        ]
        for markdown_path in markdown_paths:
            for target in MARKDOWN_LINK.findall(prose_markdown(markdown_path.read_text(encoding="utf-8"))):
                parsed = urlparse(target)
                if parsed.scheme or target.startswith("//") or target.startswith("#"):
                    continue
                path = (markdown_path.parent / unquote(parsed.path)).resolve()
                self.assertTrue(path.is_relative_to(PLUGIN_ROOT.resolve()), target)
                self.assertTrue(path.is_file(), target)

    def test_optional_metadata_and_explicit_invocation(self) -> None:
        interface = self.manifest.get("interface")
        if interface is not None:
            self.assertIsInstance(interface, dict)
            for field in ("displayName", "shortDescription", "longDescription", "developerName", "category"):
                self.assertIsInstance(interface.get(field), str)
                self.assertTrue(interface[field].strip(), field)
            prompt = interface.get("defaultPrompt")
            self.assertTrue(
                isinstance(prompt, str) and prompt.strip()
                or isinstance(prompt, list) and prompt and all(isinstance(item, str) and item.strip() for item in prompt)
            )
            if "capabilities" in interface:
                self.assertIsInstance(interface["capabilities"], list)

        for metadata_path in (PLUGIN_ROOT / "skills").glob("*/agents/openai.yaml"):
            metadata = yaml.safe_load(metadata_path.read_text(encoding="utf-8"))
            self.assertIsInstance(metadata, dict)
            interface = metadata.get("interface")
            self.assertIsInstance(interface, dict)
            for field in ("display_name", "short_description"):
                self.assertIsInstance(interface.get(field), str)
                self.assertTrue(interface[field].strip(), field)
            for field in ("icon_small", "icon_large", "default_prompt"):
                if field in interface:
                    self.assertIsInstance(interface[field], str)
                    self.assertTrue(interface[field].strip(), field)
            policy = metadata.get("policy")
            if policy is not None:
                self.assertIsInstance(policy, dict)
                if "allow_implicit_invocation" in policy:
                    self.assertIsInstance(policy["allow_implicit_invocation"], bool)
                    self.assertTrue(policy["allow_implicit_invocation"])

    def test_full_replacement_has_no_legacy_skill_dependency(self) -> None:
        for skill_path in (PLUGIN_ROOT / "skills").rglob("SKILL.md"):
            body = skill_path.read_text(encoding="utf-8")
            self.assertNotIn("superpowers:", body, str(skill_path))
        license_text = (PLUGIN_ROOT / "licenses" / "superpowers-MIT.txt").read_text(encoding="utf-8")
        self.assertIn("Copyright (c) 2025 Jesse Vincent", license_text)
        parity = (PLUGIN_ROOT / "references" / "superpowers-parity.md").read_text(encoding="utf-8")
        for skill in EXPECTED_SKILLS:
            self.assertIn(skill, parity)

    def test_link_validation_excludes_examples_but_keeps_real_links(self) -> None:
        document = "[real](real.md)\n````md\n[example](missing.md)\n```\n````\n[after](after.md)"
        self.assertEqual(MARKDOWN_LINK.findall(prose_markdown(document)), ["real.md", "after.md"])

    def test_provider_files_define_same_keys(self) -> None:
        for path in PROVIDER_FILES:
            text = path.read_text(encoding="utf-8")
            with self.subTest(path=path.name):
                self.assertEqual(table_keys(text, "Role mapping"), ROLE_KEYS)
                self.assertEqual(table_keys(text, "Dispatch header"), DISPATCH_FIELDS)

    def test_neutral_scope_covers_shared_text(self) -> None:
        self.assertTrue(NEUTRAL_SCOPE)
        self.assertIn("skills/waypoint-plan/SKILL.md", NEUTRAL_SCOPE)
        self.assertIn("references/model-routing.md", NEUTRAL_SCOPE)

    def test_allowlist_matching_respects_path_segments(self) -> None:
        self.assertFalse(is_neutral_scope("references/providers/codex.md"))
        self.assertFalse(is_neutral_scope("skills/using-waypoint/references/codex-tools.md"))
        self.assertTrue(is_neutral_scope("references/providers/nested/extra.md"))
        self.assertTrue(is_neutral_scope("skills/using-waypoint/references/nested/x-tools.md"))
        self.assertTrue(is_neutral_scope("skills/writing-skills/references/sub/packaging-x.md"))

    def test_shared_text_is_provider_neutral(self) -> None:
        for rel in NEUTRAL_SCOPE:
            with self.subTest(path=rel):
                self.assertEqual(lint_provider_terms(PLUGIN_ROOT / rel), [])

    def test_lint_scans_fenced_blocks(self) -> None:
        fenced = "```text\nspawn_agent:\n```\n"
        self.assertEqual(lint_text(fenced, "x.md"), ["spawn_agent"])
        self.assertEqual(lint_text("```\n${description}\n```\n", "x.md"), [])
        self.assertEqual(lint_text("Use $waypoint-plan.", "x.md"), ["$waypoint-plan"])
        hits = {
            "Use opus here.": "opus",
            "Use SONNET here.": "SONNET",
            "A haiku worker.": "haiku",
            "Pick fable first.": "fable",
            "In codex sessions.": "codex",
            "Run claude now.": "claude",
            "Call the `Agent` tool.": "`Agent`",
            "Use the Agent tool.": "Agent tool",
            "Set run_in_background.": "run_in_background",
            "Pass task_name.": "task_name",
            "Set reasoning_effort.": "reasoning_effort",
            "Read collaboration.mode.": "collaboration.",
        }
        for text, term in hits.items():
            with self.subTest(text=text):
                self.assertEqual(lint_text(text, "x.md"), [term])
        joined = {
            "Use Sonnet/providers/x.md": ["Sonnet"],
            "Use Opus-codex.md": ["Opus", "codex"],
        }
        for text, terms in joined.items():
            with self.subTest(text=text):
                self.assertEqual(lint_text(text, "x.md"), terms)
        clean = (
            "See [codex.md](providers/codex.md) and [claude-code.md](providers/claude-code.md).",
            "Read [tools](../using-waypoint/references/claude-code-tools.md), codex-tools.md.",
            "See packaging-codex.md and references/providers/claude-code.md.",
            "Use [packaging](references/packaging-claude-code.md).",
            "An agent dispatch.",
            "Plan for collaboration.",
        )
        for text in clean:
            with self.subTest(text=text):
                self.assertEqual(lint_text(text, "x.md"), [])

    def test_checkpoint_records_provider(self) -> None:
        text = (PLUGIN_ROOT / "references" / "delivery-checkpoint.md").read_text(encoding="utf-8")
        template = re.search(r"```markdown\n(.*?)```", text, re.S)
        self.assertIsNotNone(template)
        self.assertIn("Provider / coordinator model:", template.group(1))


if __name__ == "__main__":
    unittest.main()
