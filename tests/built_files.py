"""Check the dashboard's built files in `dist/`, which are committed and run without an install step.

    python tests/built_files.py check
    python tests/built_files.py pull-request BASE HEAD

`check` needs only Python and Git. It fails when a file in `dist/` does not match its hash in
`dist/build.json`, when the folder holds anything else, or when a module loads something that is
neither a `node:` built-in nor a file beside it. It never compares `dist/` with the source in `app/`,
because `main` may be ahead of its last build.

`pull-request` runs on the merge of a pull request, with that merge checked out. BASE and HEAD are its
two parents. When the merge changes `dist/`, it installs the toolchain in a copy of HEAD, builds there,
and fails unless the result equals the committed files. When the merge changes the version in
`package.json` and the build is marked ready, the build must have the new version.

This file imports only the Python standard library.
"""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Mapping
from pathlib import Path

from baseline_lines import tracked_files

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
RECORD = "build.json"
# Built modules that may start a program. A slice that adds one names it here and says which program.
# `programs.mjs` holds app/server/programs: it starts the dashboard's own server with the same Node.js, and
# the system's browser opener.
MAY_START_PROGRAMS: frozenset[str] = frozenset({"programs.mjs"})
STARTS_PROGRAMS = {"node:child_process", "node:cluster"}

# The checks below read text, so each pattern leaves out a name that comes right after a quote: that is text
# inside a string, which is how a schema compiler writes code for another file. No JavaScript has code there.
#
# What they cannot see: a loader kept under another name (`const load = require`), code that is built from
# strings and evaluated, a property name built at run time, and a `createRequire` that was itself renamed to
# something without that word. The lint rules in app/ refuse most of these in Upshot's own code, the build
# lists every package that comes in, and the run from each host's layout fails on a module that is not there.
SPACE = r"(?:\s|/\*[^*]*(?:\*(?!/)[^*]*)*\*/)*"
BEFORE = r"""(?<!["'`\\\w$])"""
STATIC_IMPORT = re.compile(
    BEFORE + r"""(?<!\.)(?:import|export)\b(?:(?:\{[^{}]*\}|[^;'"`(){}])*?\bfrom)?\s*(["'])([^"'\n]+)\1"""
)
# `require(x)`, `import(x)`, and what the bundler makes of them: `__require$1(x)` and `(__require())(x)`.
# The second group is a plain string that is the whole name. Without it, the name is computed.
CALLED_IMPORT = re.compile(
    BEFORE + r"(?:(?:__)?require(?:\$\d+)?|(?<!\.)import)\b" + SPACE + r"(?:\(" + SPACE + r"\))?(?:" + SPACE + r"\))*"
    + SPACE + r"(?:\?\.)?" + SPACE + r"\((?!" + SPACE + r"\))"
    + r"(?:" + SPACE + r"""(["'])([^"'\\\n]+)\1""" + SPACE + r"[,)])?"
)
# The two forms in which the bundler makes a loader. It calls each with no argument, or through `__require`.
MADE_LOADER = re.compile(r"createRequire(?:\$\d+)?\s*\((?!import\.meta\.url\);|import\.meta\.url\)\)\(\);)")
UNSEEN_LOADER = re.compile(r"getBuiltinModule|_linkedBinding|\bprocess\s*\.\s*(?:binding|dlopen)\b")


def read_record(dist: Path) -> dict | None:
    """The build record, or None when it is missing or is not one."""
    try:
        record = json.loads((dist / RECORD).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return record if isinstance(record, dict) and isinstance(record.get("files"), dict) else None


def file_names(folder: Path) -> list[str]:
    return sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*") if path.is_file())


def folder_problems(dist: Path) -> list[str]:
    """Each file that does not match the build record, is not in it, or is missing."""
    record = read_record(dist)
    if record is None:
        return [f"{RECORD}: is missing from the folder, or is not a build record"]
    listed, present = record["files"], set(file_names(dist)) - {RECORD}
    problems = []
    for name in sorted(present | set(listed)):
        if name not in listed:
            problems.append(f"{name}: is not listed in {RECORD}")
        elif name not in present:
            problems.append(f"{name}: is listed in {RECORD} and does not exist")
        elif hashlib.sha256((dist / name).read_bytes()).hexdigest() != listed[name]:
            problems.append(f"{name}: does not match its hash in {RECORD}")
    return problems


def import_problems(dist: Path) -> list[str]:
    """Each load in a built module of something that is not built in, or whose name the check cannot read.

    Every module that Node.js loads is a `.mjs` file directly in the folder. The page's own files are in
    `client/`, where a browser loads them, so they are not read here.
    """
    names = [name for name in file_names(dist) if name.endswith((".mjs", ".cjs", ".js")) and not name.startswith("client/")]
    problems = [f"{name}: is not a .mjs file directly in the folder" for name in names if "/" in name or not name.endswith(".mjs")]
    for path in sorted(dist.glob("*.mjs")):
        text = path.read_text(encoding="utf-8")

        def report(position: int, problem: str) -> None:
            problems.append(f"{path.name}:{text.count(chr(10), 0, position) + 1}: {problem}")

        for match in [*STATIC_IMPORT.finditer(text), *CALLED_IMPORT.finditer(text)]:
            name = match[2]
            if name is None:
                report(match.start(), "loads a module by a name that is not a plain string")
                continue
            # A placeholder between plain quotes is a line that a schema compiler writes out, inside a template.
            if name.startswith("${"):
                continue
            beside = name.startswith("./") and "/" not in name[2:] and (dist / name).is_file()
            if not beside and not name.startswith("node:"):
                report(match.start(), f"loads {name}, which is not built in")
            elif name in STARTS_PROGRAMS and path.name not in MAY_START_PROGRAMS:
                report(match.start(), f"loads {name}, and the file is not declared to start programs")
        for match in MADE_LOADER.finditer(text):
            report(match.start(), "makes a module loader in a form that the bundler does not use")
        for match in UNSEEN_LOADER.finditer(text):
            report(match.start(), f"names {match[0]}, which loads a module unseen")
    return problems


# ---- Running the built files the way each host stores them -----------------------------------------

PROBE = """
import fs from "node:fs";
import { Worker } from "node:worker_threads";
import { pathToFileURL } from "node:url";
const folder = pathToFileURL(process.argv[1] + "/");
const { createServer } = await import(new URL("server.mjs", folder));
const server = createServer();
const address = await server.listen({ host: "127.0.0.1", port: 0 });
for (const path of ["/", "/app.js"]) {
  const { status } = await fetch(address + path, { headers: { connection: "close" } });
  if (status !== 200) throw new Error(`${path} answered ${status}`);
}
await server.close();
const { build } = JSON.parse(fs.readFileSync(new URL("build.json", folder), "utf8"));
const worker = new Worker(new URL("worker.mjs", folder), { execArgv: [] });
const started = await new Promise((resolve, reject) => worker.once("message", resolve).once("error", reject));
if (started.build !== build) throw new Error("the worker reports another build");
console.log(build);
"""


def layouts(parent: Path) -> dict[str, Path]:
    """Copies of this checkout's tracked files, in the folder where each host keeps an installed plugin."""
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    version, npm_files = package["version"], tuple(package["files"])
    folders = {
        "Claude Code": parent / ".claude" / "plugins" / "cache" / "upshot" / "upshot" / version,
        "Codex": parent / ".codex" / "plugins" / "cache" / "upshot" / "upshot" / version,
        "Antigravity": parent / ".gemini" / "config" / "plugins" / "upshot",
        "npx": parent / "_npx" / "0123456789abcdef" / "node_modules" / "upshot",
    }
    for host, folder in folders.items():
        for name in tracked_files(ROOT):
            packed = name == "package.json" or any(name == entry or name.startswith(entry) for entry in npm_files)
            if (ROOT / name).is_file() and (host != "npx" or packed):
                (folder / name).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / name, folder / name)
    return folders


def run_problems(node: str, env: Mapping[str, str] | None) -> list[str]:
    """Run the command, the server and the worker from each host's layout, in a path with a space."""
    problems = []
    record = read_record(DIST)
    if record is None:
        return [f"dist/{RECORD} cannot be read"]
    with tempfile.TemporaryDirectory(prefix="upshot layouts ") as temporary:
        for host, folder in layouts(Path(temporary).resolve()).items():
            commands = {
                "dashboard next --version": ([str(folder / "tools" / "upshot.mjs"), "dashboard", "next", "--version"],
                                             f"Upshot dashboard {record['version']} (build {record['build']}"),
                "the server and the worker": (["--input-type=module", "-e", PROBE, str(folder / "dist")], record["build"]),
            }
            for label, (arguments, expected) in commands.items():
                print(f"-- built files: {label}, from {folder}")
                result = subprocess.run(
                    [node, *arguments], cwd=temporary, env=None if env is None else dict(env), capture_output=True,
                    text=True, encoding="utf-8", errors="replace", timeout=120,
                )
                if result.returncode != 0 or expected not in result.stdout:
                    problems.append(f"{host}: {label} failed\n{result.stdout}{result.stderr}".rstrip())
    return problems


# ---- The checks of a pull request ------------------------------------------------------------------

Builder = Callable[[Path, Path], None]


def git(root: Path, *arguments: str) -> str:
    return subprocess.run(["git", *arguments], cwd=root, check=True, capture_output=True, text=True, encoding="utf-8").stdout


def fresh_build(source: Path, out: Path) -> None:
    """Install the locked toolchain in a checkout, without running any install script, and build it."""
    npm, node = shutil.which("npm"), shutil.which("node")
    if npm is None or node is None:
        raise FileNotFoundError("npm and node are needed to build")
    subprocess.run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=source / "app", check=True)
    subprocess.run([node, "build/main.ts", "--out", str(out)], cwd=source / "app", check=True)


def difference_problems(committed: Path, built: Path) -> list[str]:
    problems = []
    for name in sorted({*file_names(committed), *file_names(built)}):
        if not (built / name).is_file():
            problems.append(f"dist/{name}: a fresh build does not make this file")
        elif not (committed / name).is_file():
            problems.append(f"dist/{name}: a fresh build makes this file, and it is not committed")
        elif (committed / name).read_bytes() != (built / name).read_bytes():
            problems.append(f"dist/{name}: differs from a fresh build")
    return problems


def pull_request_problems(base: str, head: str, root: Path = ROOT, builder: Builder = fresh_build) -> list[str]:
    """What is wrong with the built files in the checked-out merge of `head` into `base`."""
    problems = []
    before = json.loads(git(root, "show", f"{base}:package.json"))["version"]
    version = json.loads(git(root, "show", "HEAD:package.json"))["version"]
    record = read_record(root / "dist")
    if record is None:
        return [f"dist/{RECORD} cannot be read"]
    if version != before and record.get("ready") is True and record.get("version") != version:
        problems.append(f"dist/{RECORD} is {record.get('version')}, and package.json is {version}: build the release again")
    if not git(root, "diff", "--name-only", base, "HEAD", "--", "dist").strip():
        print("This pull request does not change dist/, so nothing is built to compare with it.")
        return problems
    with tempfile.TemporaryDirectory() as temporary:
        # The head commit and not the merge: a contributor cannot build what others merged meanwhile.
        source, out = Path(temporary).resolve() / "source", Path(temporary).resolve() / "built"
        git(root, "worktree", "add", "--quiet", "--detach", str(source), head)
        try:
            builder(source, out)
            return problems + difference_problems(source / "dist", out)
        finally:
            git(root, "worktree", "remove", "--force", str(source))


def main(arguments: list[str]) -> int:
    if arguments == ["check"]:
        problems = folder_problems(DIST) + import_problems(DIST)
    elif len(arguments) == 3 and arguments[0] == "pull-request":
        problems = pull_request_problems(arguments[1], arguments[2])
    else:
        print(__doc__, file=sys.stderr)
        return 2
    for problem in problems:
        print(problem)
    print(f"{len(problems)} problem(s) in the built files." if problems else "The built files are as they should be.")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main(sys.argv[1:]))
