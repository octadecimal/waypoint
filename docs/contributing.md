# Contributing

Every change goes through a pull request, and [AGENTS.md](../AGENTS.md) has
the repository's rules. Run the checks below before pushing.

## Plan compatibility

Upshot 3.0 must accept every valid Upshot 2.0 planning index and plan
without edits, conversion, new fields or dashboard registration. Preserve
slice references, states, approvals, merge policies, custom fields, gates,
dependencies, readiness and links to approved mockups.

Before releasing 3.0, run the plan tests under [Validate](#validate) against
the release candidate. The 2.0 compatibility cases must pass on the original
inputs. Check that `plans check` accepts them and that `plans status --json`
and `plans ready --all --json` preserve the results from the `v2.0.0` tag.
All three commands must leave the files untouched. A regression blocks the
release. Fix the reader and add a reproducing case. Keep the original
fixture and its 2.0 expectations intact.

## Validate

Validation uses the Node.js and Python under
[Requirements](../README.md#requirements), and development-only PyYAML:

```text
python tests/out_of_box.py
python tests/built_files.py check
python -m pip install -r requirements-test.txt
python -m unittest discover -s tests -v
python tests/baseline_lines.py check
node --test tests/preview-companion.test.cjs tests/preview-server-edges.test.cjs
node --test tests/claude-session-start.test.cjs tests/claude-activity-hook.test.cjs tests/antigravity-activity-hook.test.cjs tests/codex-activity-hook.test.cjs
node --test tests/work-dashboard.test.mjs tests/plan-history.test.mjs tests/slice-view.test.mjs tests/timeline-view.test.mjs tests/insights-settings.test.mjs
node --test tests/plan-status.test.mjs tests/plan-query.test.mjs tests/plan-config.test.mjs tests/plans-cli.test.mjs tests/plan-format.test.mjs
node --test tests/sample-repo.test.mjs
(cd tests/fixtures/sample-repo && node --test)
node tools/upshot.mjs plans check
```

The dashboard app has its own toolchain in `app/`. Run these there:

```text
npm ci --ignore-scripts
npm run check
npm run journeys
```

The last four lines of the first list cover [the plan tools](adopting.md#the-plan-tools) in `tools/plans/`.
`tests/fixtures/sample-repo/` is a small sample repository with two plans.
`tests/sample-repo.test.mjs` compares the tools' output on it with
`tests/fixtures/sample-repo-expected/`; regenerate those files after a
deliberate change with
`UPSHOT_UPDATE_EXPECTED=1 node --test tests/sample-repo.test.mjs` and review
the diff. The next line runs the sample's own tests, and the last one checks
this repository's own plans; run it from the repository root.

`python tests/out_of_box.py` runs every helper with a search path that holds
only Node.js, Python, and Git, and prints each program that path reaches. It
also reads each helper's source and fails one that imports a package, or that
names a program to start other than itself, Git, or, in the preview, the
system's browser opener. A file added to `skills/*/scripts/`, `scripts/`, or
`tools/` fails it until the run covers that file. The `test` jobs pass
`--strict`, which also needs exactly the lowest supported versions and a
Python install that holds no package, so they run it before `pip install`.
When Python starts a program on Windows, the system folders are searched
whatever the search path holds, so there the source check is what stops a
Python helper from starting a system program.

### The dashboard app and its built files

`app/` holds the TypeScript source of the 4.0 dashboard, and `dist/` holds its
committed build, so a member needs no install step. The toolchain stays in
`app/`: npm would install every development package for a member if the root
`package.json` had a script, a workspace or a dependency, and a package test fails
one that does.

- `npm run check` runs the lint, type and unit checks. The lint rules hold the
  boundaries: the client never imports the server, areas meet through their
  `index.ts`, one module may start programs, and the server and commands make no
  outbound call. One module, `app/cli/loopback/`, lets a command ask the server on
  the same machine. A comment cannot turn a rule off.
- `npm run build` writes a build to `app/.build/`, which Git ignores.
  `npm run build -- --dist` replaces `dist/`. Only a slice or release that
  [AGENTS.md](../AGENTS.md#application-code) names commits that.
- `npm run journeys` builds, runs the built command and server in temporary home
  folders, and opens the page in Chromium and Firefox. Windows uses the installed
  Edge and leaves Firefox out, unless `PLAYWRIGHT_BROWSERS_PATH` names a folder that
  has it. Elsewhere, run `npx playwright install chromium firefox` once.
- A package whose code ends up in the build must be in `app/build/packages.ts` with
  its license. The build fails for one that is not, that states another license,
  or that has no license text.

`dist/build.json` records the version, whether the build is released, a hash of the
source and a hash of each file. `python tests/built_files.py check` fails when a
file does not match, when the folder holds another file, or when a built module loads
something that is not built in. It does not compare `dist/` with `app/`, which
may be ahead. A pull request that changes `dist/` also builds its own head commit on
Ubuntu and Windows, and fails unless the result is identical. The
out-of-the-box run then starts the built files from a copy of each host's
layout.

### The other checks

`python tests/baseline_lines.py check` hashes every line of 30 characters or
more in every tracked file and fails, with the path and line number, when a
hash is in `tests/baseline-line-hashes.txt`. That file holds hashes only, and
the check fetches nothing. The check has a short list of exact lines it
allows, each with its reason. Reword any other line it reports.

`tests/test_package.py` also fails when a shipped file names a project that
uses Upshot or a skill name from before 2.0, when versions differ across the
plugin manifests and `package.json`, and when the skill count or version that
the README or the [install guide](install.md) states drifts from them. It fails
the plugin's earlier name, in any letter case, in the text or the path of any
tracked file. Four things are exempt: `docs/plans/`, the row of `docs/plans.md`
that links the 2.0 plan, that plan's own name in a link or a slice reference,
and the file [docs/renamed-in-2.0.md](renamed-in-2.0.md).

The same file keeps the README an overview. It fails a README of more than 300
lines: move text to a page under `docs/`, or raise the number in a reviewed
pull request. It holds a table of every heading the README had before it was
shortened, beside the file and heading that now hold that section, and fails
when one is missing or when the README does not link the page. It checks every
link in the README and in each page directly under `docs/`, anchor included,
and the two diagram files under `assets/`, which hold no script and no
external reference.

GitHub Actions runs those checks on Ubuntu and Windows for pushes and pull requests.
They validate the complete skill catalogue, metadata, local references, and runnable
preview/execution helpers.
They do not run paid model calls or prove agent behavior. The repeatable manual
[behavior scenarios](../tests/scenarios.md) cover planning ownership, routing,
authorization, CI freshness, the human testing boundary, and the plan workflow:
planning, slice delivery, routing, and builds. Use the
[regression trial kit](../tests/behavioral-regressions.md) for repeatable agent trials
with recorded tool evidence and explicit simulation limits.

`requirements-test.txt` pins PyYAML for the package tests and nothing else.
Only the `test` jobs and a contributor install it. The plugin never does, and
no helper imports it.

The source check also fails a helper that reaches a network. No helper loads
an HTTPS or socket module, and none names `fetch`, `WebSocket`, or
`getBuiltinModule`. `node:http` is loaded only by the two preview scripts: the
server listens and makes no request, and the launcher holds one request call,
to a loopback address or the address the preview was told to bind, which it
refuses to take from the session's server record. The browser helper opens one
WebSocket, to the page's own address. `HELPERS` in
`tests/out_of_box.py` states each of those allowances, and a second request
call fails the check. It reads source, so it holds the modules and the call
sites, not every address a later edit could compute.

[PRIVACY.md](../PRIVACY.md) says what the plugin runs, writes, and reaches. A
pull request that changes a hook, a helper, a server, or what a skill reaches
changes that page too, and its "Last changed" date. `tests/test_package.py`
holds the Codex manifest to the addresses of that page and of
[TERMS.md](../TERMS.md) on `main`, and holds both files at the repository's
root. It also builds [the ZIP for OpenAI's
directory](install.md#for-openais-directory) with the command the install
guide prints, and fails when the ZIP holds the Claude manifest, root `hooks.json`,
any hook script, or anything else that declares a hook, an app, or an MCP server, when
a file the Codex manifest names is missing, when a Markdown file in it links a
path that was left out, or when its file list differs from the tracked files
without the excluded paths. No ZIP file is tracked.

The `npx` job in the same workflow runs
[the pinned command](adopting.md#3-the-pinned-command-and-ci) on a copy of the
sample repository outside the checkout, with no install step and no npm cache.

When modifying the skills, also use the Codex plugin-creator and skill-creator
validators if available. Run behavior trials for changed decisions, inspect their
actual actions, and correct demonstrated failures rather than accumulating rules.
