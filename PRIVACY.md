# Privacy policy

Last changed: December 19, 2026 (UTC), for the server and sign-in of the 4.0 preview.

Upshot packages skills for Claude Code, Codex, and Antigravity. Its developer is Dylan Heyes,
who publishes it on GitHub as `octadecimal`, at
<https://github.com/octadecimal/upshot>. This page says what the plugin does
with data and changes whenever the behavior it describes changes.

## In short

The developer collects no personal data. There is no Upshot server, no
account, no telemetry, and no analytics, so nothing you do with the plugin
reaches the developer.

Upshot's own code runs on your machine. Each harness handles your conversation
under its provider's terms and privacy policy. A child task runs through the
harness on the authorized provider route. That route can belong to another
provider when it ranks first for routine work, such as a fix or an
investigation. If you agree to cross-provider brainstorming, review, or an
Antigravity worker trial, the harness may send the approved material to the
selected provider. See
[What reaches a network](#what-reaches-a-network).

| Question | Answer |
| --- | --- |
| Categories of personal data collected | None |
| Purposes of use | None, because nothing is collected |
| Categories of recipients | The developer receives nothing. What reaches a network goes to services on your own accounts, listed under [What reaches a network](#what-reaches-a-network) |
| Data retention timelines | The developer keeps nothing. The files Upshot writes stay on your machine until you delete them, as [Files on your machine](#files-on-your-machine) describes |
| Controls offered to you | Listed under [Your controls](#your-controls) |

## What runs on your machine

- **The skills** are instructions to the agent in your harness. They are
  text, and they run nothing by themselves.
- **Finding the active Upshot installation.** When a session receives a
  [handoff](references/threads.md#skills-in-a-handoff) that names an Upshot
  skill or file, the agent may run your harness's own plugin list commands from
  the project directory, and read the plugin manifest at the folder they name.
  It compares that folder with the one the session loaded its skills from. This
  changes no installation, and Upshot stores none of it. What the agent reads,
  which can include the names and local paths of your other plugins, is part of
  [your conversation](#what-reaches-a-network). A handoff leaves out paths into
  an Upshot installation.
- **Antigravity installation** uses the host's CLI to copy the local package
  into its own configuration directory. The package includes plugin-root
  `hooks.json` declaring an opt-in activity hook (`PreInvocation`, `Stop`) and
  declares no startup hook, agent, rule, or external tool connection.
- **Claude Code hooks.** At session start, a Node.js script reads
  the start skill from the plugin's own folder and prints it as context. A
  second opt-in activity hook (`UserPromptSubmit`, `Stop`, `SessionEnd`) is off
  by default and exits immediately with zero Git calls, zero dynamic module
  loads (skipping the shared hook runtime helper), and zero writes unless
  enabled through `dashboard hooks enable [--harness claude]` or
  `UPSHOT_CLAUDE_ACTIVITY_HOOK=1`. When enabled, it delegates to the shared
  hardened hook runtime helper (`scripts/activity-hook-core.cjs`), bounds stdin
  reads (64 KiB, 500 ms) and local read-only Git calls (2 s,
  `--no-optional-locks`, `-c core.fsmonitor=false`, `-c protocol.allow=never`,
  `GIT_NO_LAZY_FETCH=1`), inspects only `hook_event_name`, `session_id`, `cwd`,
  and optional token-validated `model`, and writes sanitized local session
  observations for registered repositories only (never reading or storing prompt
  text, transcript paths, tool payloads, raw session IDs, or filesystem paths,
  and pruning only `claude-hook`-only run files older than 7 days on
  `SessionEnd`). Neither hook opens a network connection. Leave the activity
  hook disabled when all your Claude Code sessions already run inside T3 in
  Git's primary checkout.
- **Opt-in Antigravity activity hook.** Plugin-root `hooks.json` registers
  `scripts/antigravity-activity-hook.cjs` on `PreInvocation` and `Stop`. It is
  off by default and exits immediately with `{}\n` on stdout, empty stderr, zero
  Git calls, zero dynamic module loads (skipping `scripts/activity-hook-core.cjs`),
  and zero writes unless enabled through
  `dashboard hooks enable [--harness antigravity]` or
  `UPSHOT_ANTIGRAVITY_ACTIVITY_HOOK=1` (with `"0"` force-disabling per process).
  When enabled, it delegates to `scripts/activity-hook-core.cjs` with the same
  stdin and read-only Git bounds, parses strict camelCase protojson reading only
  `hookEventName`, `conversationId`, `cwd`, `workspacePaths` (bounded to 16
  local non-UNC paths for unambiguous fallback), optional token-validated
  `modelName`, `invocationNum`, and `terminationReason`, throttles repeated
  `PreInvocation` heartbeats to once per 5 minutes (with one-time `modelId`
  backfill), writes sanitized local observations for registered repositories
  only (never reading or storing `lastUserInput`, `transcriptPath`,
  `artifactDirectoryPath`, raw `error` strings, raw `conversationId`, or raw
  filesystem paths), and prunes only `antigravity-hook`-only run files older
  than 7 days on `Stop`. It opens no network connection.
- **Opt-in Codex activity hook (local checkouts only; excluded from the Codex
  manifest and directory ZIP).** `.codex-plugin/plugin.json` and OpenAI's Codex
  directory ZIP declare and contain no hooks. From a local plugin checkout that
  includes `scripts/codex-activity-hook.cjs`, running
  `upshot dashboard hooks enable --harness codex` (or bare `enable` when
  `~/.codex` already exists) registers only Upshot's `UserPromptSubmit`, `Stop`,
  `Interrupt`, and `SessionEnd` entries in `~/.codex/hooks.json` (or
  `$CODEX_HOME/hooks.json`) before persisting `codexActivity: true`, while
  rejecting UNC paths, symlinks, hardlinks, group/world-writable permissions,
  malformed JSON, and unsafe plugin paths; you approve the hook once via
  `/hooks` in Codex. When disabled, `scripts/codex-activity-hook.cjs` exits
  immediately with zero Git calls, zero dynamic module loads, and zero writes;
  when enabled, it delegates to `scripts/activity-hook-core.cjs` with the same
  64 KiB / 500 ms stdin bounds and 2 s read-only offline Git bounds, reads only
  `hook_event_name`, `session_id`, `cwd`, and optional token-validated `model`,
  writes sanitized local `codex-hook` session observations for registered
  repositories only (never reading or storing `prompt`, `transcript_path`,
  `last_assistant_message`, raw `session_id`, `turn_id`, or filesystem paths),
  prunes only `codex-hook`-only run files older than 7 days on `Stop` and
  `SessionEnd`, and opens no network connection.
- **The mockup preview**, when design work calls for one. The agent starts
  it for interactive UI design without asking first, because a preview is
  reversible, and it opens the page in your browser unless you said not to.
  A Node.js server listens on the loopback address, `127.0.0.1`, unless the
  operator chooses another address with `--host` or `UPSHOT_PREVIEW_HOST`.
  Every request needs the session's key. The key is random unless
  `UPSHOT_PREVIEW_TOKEN` sets it, and a session that starts again reuses the
  key it stored. The server serves the files in the session's `content/`
  folder to whoever holds the key, and nothing else. For a single screen, a skill may
  instead have the agent open an HTML file, or serve its folder with Python's
  built-in server on the loopback address.
- **Retained study copies.** The agent may save the accepted mockup and selected
  sample state as standalone HTML in task-owned local storage outside the served
  directory. These copies need no preview key or running server. Stopping the
  preview leaves them in place, and they remain until you delete them.
- **The work dashboard** reads plans, persisted sanitized provider capacity,
  and local assignment publications for registered projects. When a registered
  Git checkout is cleanly behind its local remote-tracking default branch, the
  plan reader inspects `docs/plans.md` and `docs/plans/*.md` from that local
  Git ref and object store via local read-only Git commands
  (`GIT_NO_LAZY_FETCH=1`, `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`,
  `--no-optional-locks`, `-c core.fsmonitor=false`, `-c protocol.allow=never`,
  and clean/process filters disabled), making no network request and writing
  nothing to the repository. To derive plan and slice lifecycle timestamps
  (`plan.startedAt`, `plan.completedAt`, `slice.authorizedAt`,
  `slice.startedAt`, `slice.mergedAt`) and verified `pr-merged` /
  `plan-finished` milestones, the snapshot also runs a bounded, read-only local
  Git history pass anchored strictly to the verified default-branch commit
  (`git rev-parse --is-shallow-repository`, `git log -m --first-parent --max-count=500 --raw -z --no-abbrev --no-renames --no-textconv --no-ext-diff`,
  and batched `git cat-file --batch` over regular top-level `docs/plans/*.md`
  blobs with the same offline flags, `-c diff.external=`, `-c diff.orderFile=/dev/null`,
  `-c log.showSignature=false`, `-c log.showRoot=true`, fail-closed filter
  disabling, UNC rejection, bounded timeouts and blob caps, and an in-memory
  LRU cache keyed by canonical root and commit OID), reading only commit OIDs,
  committer ISO timestamps, and regular plan blobs while never reading or
  emitting commit messages, author names, emails, or local paths. For each registered Git repository, the snapshot
  also inventories up to 32 linked Git worktrees via local read-only Git
  commands (`git worktree list --porcelain -z`, `git rev-parse`, `git config`,
  `git status`, and `git rev-list` with the same offline flags, `-c diff.external=`,
  fail-closed filter disabling, UNC rejection prior to canonicalization,
  per-worktree common-directory verification, and bounded timeouts), emitting
  only display-safe metadata (hashed ID, sanitized directory label, short
  branch, abbreviated commit OID, boolean detached/locked/prunable flags, dirty
  status, and ahead/behind counts) and excluding raw paths and lock or prune
  reason text. An explicitly
  supplied local file can replace those publications and supply routing,
  capacity and decisions. Pass `--synthetic` for demo snapshots to isolate
  them from persisted local capacity. Ordinary CLI snapshots and staged HTML
  files never include personal routing preferences or learning statistics
  unless `--insights` is explicitly requested, in which case the helper
  reads `~/.upshot-learning/outcomes.sqlite`, `~/.upshot-routing/preferences.json`,
  and each registered project's regular `.upshot-routing.json` locally in
  memory. On request it stages the same snapshot shown in chat for the
  authenticated loopback companion, copying only regular single-link `.js` and
  `.css` dashboard view files (skipping symlinks, hardlinks, and other files).
  The project page renders slices directly
  from that snapshot. Assignment counts use fresh local evidence. Dated stale
  records can still appear in the project timeline. The view keeps selection
  in the browser and, when live API mode is active, polls `GET /api/snapshot`
  on the local companion with `X-Upshot-Poll: 1` while the tab is visible.
  Dashboard sessions disable browser feedback, socket
  upgrades and event logs. Live staging (without `--synthetic`) enables an
  authenticated loopback API (`GET /api/snapshot`, `POST /api/settings`,
  `POST /api/learning`, and `POST /api/capacity`) guarded by the
  `HttpOnly; SameSite=Strict` session cookie (rejecting `?key=` on `/api/*`),
  exact server-derived loopback `Host` and `Origin` checks, `Sec-Fetch-Site`
  checks, an in-memory per-server `X-Upshot-CSRF` token, a 64 KiB body cap,
  and a strict zero-`'unsafe-inline'` CSP (with a per-response nonce CSP on the
  key bootstrap page). When staged with `--codex-capacity` or `--observations`
  (and not `--synthetic`), staging also writes a sanitized, private
  `state/overlay-evidence.json` file so live `/api/snapshot` polls preserve
  overlay evidence for up to one hour while letting newer local publications
  win per attempt. API mutations write only personal local files
  (`~/.upshot-routing/preferences.json`, `~/.upshot-learning/outcomes.sqlite`,
  `~/.upshot-dashboard/capacity/`, and `~/.upshot-dashboard/ui-prefs.json`)
  with symlink/hardlink rejection and optimistic revision checks; tracked
  repository files stay strictly read-only, the server runs only local
  read-only Git commands (with lazy fetch and optional index locks disabled) to
  inspect local plan refs, verified default-branch plan history, and linked Git worktrees, starts no other external CLI, writes nothing to
  tracked repositories, and makes no outbound network request. To detect
  version and build drift across plugin installations without touching `.git` or
  any user repository, `tools/dashboard/build-hash.cjs` hashes only Upshot's
  own `package.json`, `tools/dashboard/`, `assets/work-dashboard/`, and
  `skills/upshot-plan/scripts/server.cjs` into a 16-character SHA-256 digest
  reported in `state/server-info`, authenticated `GET /__health`, live
  snapshots, and private `state/staged-meta.json`. `dashboard serve`, `status`,
  and `stop` (`tools/dashboard/launcher.mjs`) delegate strictly to the active
  plugin's `start-server.cjs` (keeping the single loopback `http.request` and
  browser-opener permission in `start-server.cjs`), refuse non-loopback server
  records before touching staged files, and refuse to downgrade a newer running
  server unless `--allow-downgrade` is passed. Re-staging with `--synthetic`
  removes `state/dashboard-api`, `state/overlay-evidence.json`, and
  `state/staged-meta.json`, immediately disabling `/api/*` and CSRF meta
  injection on a running server. Use only synthetic snapshots in shared demo
  previews.
- **Codex capacity on refresh.** The chat coordinator uses the signed-in
  local Codex App Server to identify the account type and read ChatGPT
  subscription limits. It passes window usage, timestamps, bucket names
  derived from metered IDs, and an opaque local subscription alias through a
  private file. The dashboard helper reads that file locally. Account
  details, credentials and credits are excluded from the snapshot. The
  coordinator removes its input file when it is no longer needed.
- **T3 chat refresh** can read local host thread, run and project metadata to
  confirm already-bound assignments and, when enabled on an explicit refresh
  (`includeUnbound: true`), surface active and recent unbound ad-hoc T3 threads
  in a transient `--observations` overlay with zero persistent file writes. A
  local helper checks local read-only Git metadata (`--no-optional-locks`,
  `-c core.fsmonitor=false`, `-c protocol.allow=never`, `-c core.pager=cat`,
  `GIT_NO_LAZY_FETCH=1`, `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`,
  rejecting UNC paths before canonicalization) to match registered Git common
  directories, classify linked worktrees, and synthesize display-safe labels
  strictly from safe branch or linked worktree basenames (`"T3 · <branch>"`,
  `"T3 · <worktree>"`, or `"T3 session"`). Only when you explicitly request
  persistent ad-hoc T3 syncing (or approve a periodic refresh schedule) does
  `upshot dashboard t3-publish FILE` persist sanitized unbound sessions locally
  under a deterministic per-project T3 sessions run file. The local refresh
  input can include opaque dispatch IDs and worktree paths; keep it private and
  delete it after use. Both transient overlays and explicit `t3-publish`
  exclude raw thread titles, prompts, messages, activity items, host handles,
  worktree paths, and account identifiers, storing only synthesized checkout
  labels and opaque hashed identifiers locally.
- **Dashboard registration** checks an explicitly named local Git root and
  stores its canonical path and display name in the current user's dashboard
  directory. Windows path aliases resolve to the same registered root.
  `upshot dashboard resolve [PATH]` inspects local read-only Git root and
  common-directory metadata (`--no-optional-locks`, `GIT_OPTIONAL_LOCKS=0`,
  `GIT_NO_LAZY_FETCH=1`) to map a repository root, subdirectory, or linked
  worktree to its registered project without mutating registrations or
  contacting any remote. Removing a registration leaves the repository files
  intact and refuses linked worktree paths that are not themselves registered.
  Build and Plan coordinators publish verified updates from the active
  installed plugin's `tools/upshot.mjs` (separate from repo-pinned `plans`
  commands) via single-line `dashboard publish` flags or positional `FILE`
  input for external routed launches, inline coordinator slice passes, frontier
  planner authoring (`--kind plan`), and build- or plan-scoped cross-provider
  reviews (`--kind review`) under each coordinator's single `runId`, keeping PR
  and CI status separate from live assignment verification and never publishing
  prompts, credentials, private notes, or raw filesystem paths. Single-line
  mode validates every supplied flag before writing, carries forward omitted
  descriptive and correlation metadata across follow-up updates for the same
  `attemptId`, and skips cleanly when unregistered and `--project` is omitted.
  Explicit `dashboard publish --worktree PATH` checks local read-only Git
  metadata (`--no-optional-locks`, `GIT_OPTIONAL_LOCKS=0`,
  `GIT_NO_LAZY_FETCH=1`) to attach a 64-character SHA-256 digest only when
  `PATH` is a local linked worktree belonging to the registered project,
  without auto-attaching `process.cwd()` or persisting any filesystem path.
- **Helper scripts and the plan tools**, which read and write files in the
  working directory. Three call Git, and one runs the test command it is
  given. None opens a network connection, and a check in this repository
  fails a helper that loads a network module.
- **The capacity calculator** reads allowance observations, reservation
  records, and estimate ranges supplied by its caller. It calculates in
  memory. It reads no account, writes no records, and sends nothing.
- **The slice browser** reads the planning index and plan files and embeds the
  resulting labels, paths and slice details in the generated HTML. The
  companion serves that HTML to anyone holding the session key. An optional
  GitHub repository name supplies plan and pull request links. The browser
  follows those links only when you open them.
- **The assignment selector** compares caller-supplied worker discovery,
  preferences, capacity, and cost limits in memory. It can read opt-in local
  outcome comparisons and returns route decisions with their reasons.
  It writes no records, sends nothing, and starts no work or scheduler.
- **Build and review routing** also tracks proposed routes, in-session
  capacity holds, and observed child attempts. The local helper takes
  those records from the coordinator and returns updated records. A hold
  without a demand estimate counts against the run's slot budget in those
  same records. It writes no files, starts no children, and sends nothing
  to a provider.
- **Codex capacity in routing.** A coordinator with a Codex route reads
  the same App Server rate limits as the dashboard refresh, once per
  routing run, through the same private file. That file also holds one
  boolean for each limit, whether credits can be spent. The balance and
  other credit data stay out. A local helper turns the file into capacity
  and billing-class evidence for the selector in memory. It writes no
  files and sends nothing.
- **Curated routing profiles.** A local helper attaches the profile values
  Upshot ships to caller-supplied route candidates, by host and model ID, in memory
  (including Gemini 4 Neon for `planner` and cross-provider plan review on
  Antigravity). It reads no files or accounts, writes nothing and sends nothing.
- **Claude and Antigravity capacity in routing.** A coordinator with a
  Claude route reads the private file the member's own status line saves,
  only when the member's instructions name it. Upshot installs and changes
  no status line. A coordinator with an Antigravity CLI or ACP route reads
  one key, `useG1Credits`, from the Antigravity CLI's `settings.json`, once
  per routing run, in memory. When a selection is held on unknown capacity
  or cost without a current reading, the coordinator asks the member for
  their remaining allowance, reset times and whether usage or AI credits can
  be spent. For Antigravity, it asks only for the quota group or groups
  (`Gemini Models`, `Claude and GPT models`, or both) with routes held on
  unknown capacity or cost, never for routes held for another reason. The
  readings hold percentages, reset times and those booleans, never account
  details or balances. Local helpers map models to their quota group and
  turn the readings into capacity and billing-class evidence for the
  selector in memory. They write no files and send nothing.
- **Stored routing preferences.** A coordinator that routes work reads the
  member's personal preferences file and the repository's optional project
  file. A local helper validates them and merges them with the session's
  instructions in memory for the selector. It reads only those two files,
  writes nothing, and sends nothing. The agent writes the personal file only
  when you ask it to record a preference.
- **Ordinary delegation routing.** TDD, Tasks, Parallel, Debug and Deliver
  choose each worker through the selector, as Build and Review do. Their
  coordinator lists other providers' routes through the host's catalog,
  reads the stored preferences files and the capacity readings described
  above, and keeps its attempt records in the conversation or the local
  checkpoint. It publishes nothing to the dashboard. Without a catalog it
  uses the current harness's own workers.
- **Asking before spending credits.** When a route's included allowance is
  used up and only credits could pay for a task, routing holds that route
  and the coordinator asks you first, naming the task, the route and the
  provider whose credits would pay, never a balance. A yes covers that one
  task in that session. It stays in the conversation and is never saved to
  a file, a checkpoint or a handoff. Stored preferences cannot approve it.
- **Ownership recovery** compares live assignment and revision evidence with
  original authority supplied by the caller. It records local ownership
  transitions, including pauses and releases. It starts no process and sends
  nothing over the network.

The preview's launcher holds the plugin's one outbound request call. It uses
it to ask a preview's server for its status, when starting or checking a
session, and to tell that server to stop. Each request carries the session's
key. It goes to the host and port written in the server record in the session
folder, which the server writes with the address it listens on. A wildcard
address there is read as the loopback address, and a record that names no
host means `127.0.0.1`. The launcher sends the request only when that host is
a loopback address or the address the preview was told to bind, and only when
the link in the record names one of those or the link host it was told to
use. It learns both addresses from its own `--host` and `--url-host`
arguments, or from `UPSHOT_PREVIEW_HOST` and `UPSHOT_PREVIEW_URL_HOST`, and
never from the record. It refuses any other record: it sends nothing, opens
no browser, and prints a message that names the record. A refused stop
leaves the preview running until the process that started it ends or the
preview has been idle for its timeout.

When you click a choice in a preview, the page sends the choice, the clicked
element's text and id, and the time to the preview server. A mockup can send
an event of its own the same way. The server prints each event for the agent
and appends each choice to a file in the session folder. The agent reads them
as part of your conversation.

## What reaches a network

Upshot sends nothing by itself. These actions may reach a network on your behalf,
each with your own account or your own tools:

1. **Your conversation.** What the agent
   reads while following a skill, such as your request, files, diffs, command
   output, and preview clicks, is part of the conversation that your harness
   sends to its model provider. That provider's terms and privacy policy
   govern it. Routing uses the harness's model and capability information,
   which can identify a provider instance and its account route. The skill
   uses that information in the conversation to select an eligible route.
   When work is authorized for a child, the harness sends its brief and any
   permitted context to the selected model provider, which can be another
   provider than the harness's own for ordinary implementation, repair, formal
   plan authoring (carrying the structured Planner Handoff Brief rather than
   the full brainstorming transcript, always omitting credentials, and
   withholding private notes and provider-restricted brainstorming material
   outside your consent whenever the selected planner runs on a different
   provider than the brainstorming session, unless the planner stays on a
   consented provider), and investigation. Discovery alone sends no task brief
   to a candidate.
   In [collaborative brainstorming](references/collaborative-brainstorming.md),
   contributors receive separate briefs with the relevant material covered by
   your consent. A named follow-up can send selected excerpts through the
   recorded route. The local checkpoint can keep decisions, the rationale and
   links to the approved studies for a later session.
2. **Git, `gh`, and the pinned command.** The skills direct the agent to use
   Git and your harness's own tools, such as `gh`, with your credentials. A
   refresh queries the canonical Upshot GitHub repository for its main ref and
   may fetch that commit into an independently verified local source. Provider
   plugin commands read their registered installations and may update their
   caches. Plan and Build also check the installation this session uses, without
   a separate request, before a build handoff and before a build records or
   launches work. That [guidance preflight](references/guidance-preflight.md)
   reads Upshot's latest published release and its tag from GitHub once per run.
   It can fetch canonical commits into the verified local source, and only when
   the installation is confirmed stale does it advance that source or run the
   provider's plugin update. It sends nothing about you, your project or your
   installation beyond what those requests carry themselves. The local
   checkpoint records the release, the result, the installation's folder and
   the files reread. Project setup and pin updates may fetch canonical main into a
   temporary Git repository to verify a selected commit before running it.
   They can query the calling repository's host for open pull requests and
   their diffs. A
   push or a pull request sends your work to the Git host that your
   repository names. For a repository on GitHub, Git reaches `github.com`
   and `gh` reaches `api.github.com`. Any other Git host is the one your own
   remote names, so it cannot be listed here. A repository that keeps plans
   also runs [the pinned command](docs/adopting.md#3-the-pinned-command-and-ci),
   in which `npx` downloads the plan tools from `codeload.github.com`. npm
   also contacts `registry.npmjs.org` for its own update check and advisory
   request. Those hosts were confirmed from a run of each on December 14,
   2026.
3. **A cross-provider review, only if you choose it.** When your session can
   reach an eligible independent model provider, Upshot offers a
   [cross-provider review](references/cross-provider-review.md). For planning,
   the prompt—or a one-line pre-dispatch disclosure when you requested
   cross-provider review up front—identifies the reachable or selected
   independent provider(s) and material scope before anything is sent. If a
   planner fallback settles on a plan author from the only consented reviewer
   provider, Upshot switches only to another already-consented independent
   provider or pauses to ask before contacting an unnamed provider. If you
   accept or request it, the agent runs plan review locally before any push or
   pull request opens, checking that both the immutable local plan snapshot (a
   local commit on the planning branch or a verified snapshot artifact) and the
   sanitized, consent-scoped Adversary Review Brief exclude private notes,
   credentials, raw transcripts, and provider-restricted brainstorming material
   outside your consent before sending them to the selected independent model,
   or, during a build, sends a slice's plan and diff, through your harness's
   own tools. With the independent
   approach it sends your request, the constraints, and the documents to
   read. Planning asks once for a plan. A build asks once, when its pick
   holds a slice that members will see, and that answer covers such slices
   for the whole build, including one added later. If an approved attempt
   qualifies for replacement, the same approved immutable snapshot and
   consent-scoped material may be sent to an eligible model within your
   existing review scope, model, provider, and cost limits. Nothing is sent
   unless you say yes or ask for the review by name.
4. **An explicitly requested Antigravity worker trial.** Your harness may send
   a synthetic task brief, the disposable fixture path and contents, and test
   output to Google's Antigravity service through the host's dispatch tool.
   The [provider guide](references/providers/antigravity.md) limits the trial
   to synthetic data and included model usage.
5. **An authorized brainstorming contribution.** Your harness may send a
   read-only question, context, and source material within the agreed scope
   to a selected contributor. Sending work to an additional provider requires
   consent for that provider and material. A requested follow-up may also send
   relevant excerpts or choices within that scope. The planner uses the local
   assignment contract to track who answered and can retain decisions and
   source pointers in the existing design checkpoint.
6. **Publishing an Upshot release, for its maintainer only.** The release
   skill is part of this repository and is not in the installed plugin. After
   the maintainer approves publication and the Git host confirms it, the skill
   refreshes the Upshot installations that exist on the publishing machine
   and on each reachable machine linked to it in T3 Code. The approval prompt
   says so. The skill reads the linked environments and, for each one, its
   project list and its provider and model list. Then it sends one brief
   through T3 Code to a child on that machine, which reaches the selected
   model provider. The brief holds the release identity, the expected commit,
   and refresh instructions. Each machine queries the canonical repository and
   its own provider records as item 2 describes, and returns an outcome and a
   commit for each provider, without personal paths, account details, or
   credentials. The outcomes stay in the conversation and the local delivery
   checkpoint. A `local-only` limit contacts no linked machine.

## Files on your machine

Upshot writes these, and the developer never receives them:

- `~/.upshot-learning/outcomes.sqlite` holds your learning choice once you
  make one. With explicit opt-in, it also holds a versioned local record of
  opaque project and task IDs, model revisions, work categories, results,
  attempts, rework and optional measurements. A model revision is the model
  provider and the model ID that was dispatched. A coordinator records one
  outcome when each routed task settles, and only when the host reported the
  model that ran. When you decline, the file holds only that choice, so you
  are not asked again. The learning helper and its `learning` command accept
  a fixed set of fields and have no network or export interface. They store
  no prompt text, code, credentials or account identifiers.

- `~/.upshot-routing/preferences.json`, when you ask for one, holds your
  routing preferences: a strategy, preferred and allowed models, providers,
  hosts, harnesses, host instances or subscription aliases, and metered-usage
  and cost limits. It stays outside every repository, and no run record or
  portable handoff copies it.
- `.upshot-routing.json` at a repository root, when the team adds one, holds
  shared routing constraints (including shared hosts). It is committed like any
  other project file, so the helper rejects account and host-instance
  identifiers in it.

- `.upshot/` in the working tree, which holds task briefs and review
  packages.
- `<git-common-dir>/upshot/`, which holds checkpoints and task plans.
  A [design checkpoint](references/design-checkpoint.md) can also retain
  decisions, reasons, approval history, open questions and an index of local
  studies. Outside Git, these notes can go in a durable task directory you
  agree to. No-write capture stays in chat as a copyable brief. Local notes
  remain where saved until you delete them.
- `<git-common-dir>/upshot/handoffs/` holds curated outgoing records and
  separately stored incoming handoffs. The helper reads only the selected
  record and named assets on export. It writes a bundle to the path you
  choose and copies verified imports into fresh directories under
  `handoffs/incoming/`. It does not transfer files over a network, run
  imported content, or turn claims in an import into permissions.
- `<git-common-dir>/upshot/ownership/` holds a random ledger ID and task
  histories with opaque owner, scope and authority references, revision
  identifiers, and restrictions. It stores dirty-file fingerprints rather
  than file contents. The ledger stays local. An explicit portable export can
  include a manually selected release record addressed to another ledger.
- `~/.upshot-dashboard/projects/` holds explicit local registrations. Staging
  the dashboard replaces the screen under `~/.upshot-dashboard/preview/`.
  Its content can include project names, plan excerpts, pending decisions,
  task routing and capacity. The files remain on the device after the
  companion stops. Use the snapshot command without staging for chat only.
- `~/.upshot-dashboard/capacity/` holds versioned sanitized provider capacity
  readings saved through `dashboard capacity save` (for Codex, Claude,
  Antigravity, or manual readings). Files are keyed by provider and a SHA-256
  hash of the opaque scope token, written atomically (`0o600` inside `0o700`
  on POSIX), and store only window percentages, reset times, and display
  labels—never account identifiers, credentials, or credit balances. Files
  older than 7 days are pruned automatically on save or clear, while stale
  readings between 1 hour and 7 days remain visible as dated stale evidence.
- `~/.upshot-dashboard/ui-prefs.json` holds optional local dashboard UI
  preferences (auto-refresh interval, timezone mode, default slice scope,
  and default view) validated against a closed allowlist.
- `~/.upshot-dashboard/hooks.json` holds your local opt-in choices for
  activity hooks (`{ "version": 1, "claudeActivity": true | false, "antigravityActivity": true | false, "codexActivity": true | false }`,
  reading legacy Claude-only files cleanly with omitted keys defaulting to
  `false`, written atomically as `0o600` inside `0o700` on POSIX with symlink
  and hardlink rejection; missing, malformed, non-boolean, or unsafe files fail
  closed to all-disabled, and `dashboard hooks enable` never persists `true`
  for a harness whose hook script is absent from the active plugin root).
- `~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`), only when you explicitly
  opt into the Codex activity hook via `dashboard hooks enable --harness codex`
  (or bare `enable` when `~/.codex` already exists). Upshot writes only its own
  anchored `UserPromptSubmit`, `Stop`, `Interrupt`, and `SessionEnd` command
  entries atomically (`0o600` on POSIX) while preserving unrelated user hooks
  and top-level keys, and removes only its own entries on
  `dashboard hooks disable` (always clearing `~/.upshot-dashboard/hooks.json`
  first and leaving malformed or unsafe `~/.codex/hooks.json` files untouched).
- `~/.upshot-dashboard/observations/<project-id>/` holds one versioned file
  per Build, Plan, Review, or session observation run, serialized during
  updates with a temporary private `<run-id>.lock` file (`0o600` on POSIX,
  removed on release with 30-second stale-lock recovery). The publisher writes
  an allowlist of opaque identifiers, assignment states, optional `kind`
  (`plan`, `review`, or `session`), closed-allowlist session `source` tokens
  (`t3`, `claude-hook`, `antigravity-hook`, or `codex-hook`), optional
  64-character SHA-256 `sessionKey` and linked-worktree `worktreeKey` digests
  (never persisted as raw paths or host IDs, and omitted from serialized
  snapshot tasks), optional non-negative `sequence` ordinals, display labels,
  model and harness names, optional display-safe subscription, rationale, and
  learning summaries, per-assignment verification and lifecycle times
  (including optional `prOpenedAt` and `ciGreenAt`), slice references and
  opaque pool identifiers, carrying forward omitted descriptive and correlation
  fields across updates for the same `attemptId` while keeping terminal states
  sticky. Session-only run files
  retain live non-terminal turns within 7 days and at most 200 historical
  entries. It stores no dispatch handles, prompts, private notes, thread
  contents, raw paths, account identifiers, or credentials. It contacts no
  host. Files remain local until you delete them. Removing a registration hides
  its evidence from refresh and leaves the files on disk.
- A preview's session folder. Its `content/` folder holds the screens. Its
  `state/` folder holds the port, the key, the server record, the start
  lock, the stop record, and the click events. A dashboard session's `state/`
  folder also holds `dashboard-read-only`, `dashboard-api` (present on live
  stagings and removed when `--synthetic` is set), `staged-meta.json` (`0o600`,
  holding only `{ version, upshotVersion, buildHash }` of the staged plugin
  assets and removed when `--synthetic` is set), and optional sanitized
  `overlay-evidence.json` (`0o600`, ignored after one hour and removed when
  re-staged without an overlay or with `--synthetic`).
- Any other path a helper is told to write to: the task brief and the review
  package each accept an output path.

When you authorize project setup, the agent can also edit the project's plan
files, contributor instructions, launcher or package manifest, and CI
workflow in its working tree.

The preview's key is in the session's link, in the session folder's `state/`,
and in the browser: in that tab's session storage, and in a cookie named for
the preview's port, which the browser keeps for the preview's host name and
every path on it.

Four of the `state/` files do not last. The click events are deleted when a
new screen is added. The server record is removed when the preview stops. The
launcher removes its start lock when the server it started ends, and a new
start removes the earlier stop record. The screens, the port, and the key stay
in the session folder, and everything outside it stays where it was written,
until you delete them. The plans, code, commits, and pull requests that the
agent makes for you are your own work, in your own repository.

## Your controls

- Turn local learning on or off with `node tools/upshot.mjs learning on` or
  `learning off`. Turning it off stops collection and use in comparisons.
  `learning inspect` shows the choice and saved outcomes, `learning forget`
  removes a project's outcomes, and `learning reset` clears the entire
  learning history. A coordinator can correct a saved outcome for you. See
  [routing learning](references/routing-learning.md).

- Edit or delete your routing preferences file at any time, directly or
  through the live loopback dashboard's `POST /api/settings` endpoint. Without
  it, routing follows only the session's instructions and the project file.

- List or clear persisted dashboard capacity readings at any time with
  `node tools/upshot.mjs dashboard capacity list` or
  `dashboard capacity clear [--provider <codex|claude|antigravity|manual>] [--scope SCOPE | --all]`,
  through the live loopback dashboard's `POST /api/capacity` endpoint,
  or by deleting `~/.upshot-dashboard/capacity/` and `~/.upshot-dashboard/ui-prefs.json`.
  Use `--synthetic` on `dashboard snapshot` to isolate demo snapshots from
  persisted local capacity and disable the dashboard loopback API.

- Control opt-in activity hooks at any time with
  `node tools/upshot.mjs dashboard hooks status|enable|disable [--harness <claude|antigravity|codex|all>]`,
  or override them per process with `UPSHOT_CLAUDE_ACTIVITY_HOOK`,
  `UPSHOT_ANTIGRAVITY_ACTIVITY_HOOK`, or `UPSHOT_CODEX_ACTIVITY_HOOK` set to
  `"0"` (force-disable, highest precedence) or `"1"`. Running
  `dashboard hooks disable --harness codex` (or bare `disable`) immediately
  clears `~/.upshot-dashboard/hooks.json` first and then removes Upshot's
  managed entries from `~/.codex/hooks.json` (run this before uninstalling a
  local Codex plugin copy). You can also delete `~/.upshot-dashboard/hooks.json`
  or any hook run files under `~/.upshot-dashboard/observations/` locally.
- Delete any of the files above at any time. Stop a preview before deleting
  its session folder.
- Tell the agent not to open a browser, or not to start a preview, before
  design work begins. The skills tell it to respect an instruction not to
  open one, and to follow your instructions in general. Without one, design
  work may start a preview and open it. “Do not run it” is a different
  limit: it stops the agent from starting your own app for testing.
- Decline the cross-provider review, or keep private notes and
  provider-restricted brainstorming material outside any cross-provider Planner
  Handoff Brief, reviewed local plan snapshot, and consent-scoped Adversary
  Review Brief. Cross-provider review is opt-in each time it is offered.
- Say “keep it local”, “no push”, or “no PR”, and nothing is published to
  your Git host.
- Ask for an Upshot refresh `local-only` to avoid project discovery, or
  `check-only` to inspect availability without writes.
- Choose which handoff records and assets to export, where to save the
  bundle, and whether to share it. Review the text and selected files for
  personal or confidential data before sharing. Bundle contents are readable
  by anyone who can access the file.
- Remove the plugin with your harness's own plugin command.

## The 4.0 preview

Upshot 4.0 will have a new dashboard, and its built files are already in `dist/`.
They hold Upshot's code and reviewed open-source packages, which
`dist/THIRD-PARTY-LICENSES.txt` lists. Nothing is downloaded when they run, and
only `upshot dashboard next` uses them. `upshot dashboard next --version` reads
`dist/build.json` and prints the version and build. It starts no server, writes
no file and reaches no network.

Each part below says what the preview does with your data once that part exists.

- **Server and sign-in.** `upshot dashboard next` starts a server on your PC and
  opens its page in your default browser. With `--no-open` it prints a link instead.
  The server runs until you run `upshot dashboard next stop` or the PC shuts down.
  It answers only at `127.0.0.1`, which other machines cannot reach, and it makes no
  request of its own. The page shows only the version and build so far.
  - **On disk.** `~/.upshot-dashboard/app/` holds a private key that proves the server
    is yours, the port, process number and command key of the running server, a lock
    file, an empty folder that programs start in, and a log. The log holds times, event
    names and error codes, and starts again at 1 MB. It holds no address, key or text.
  - **In your browser.** The page keeps a random sign-in token and the server's public
    key in the browser's storage for its address. It sets no cookie. The server keeps
    only a hash of the token, in memory, so every sign-in ends when the server stops,
    after 30 days, or with `upshot dashboard next sign-out`. `Sign out` on the page
    deletes everything the page stored.
  - **Who can read it.** Another program that runs as you can read these files, as it can
    your other files. On a PC you share with people you do not trust, do not use the
    preview: while the server is stopped, another user could answer at its address. On
    Linux and macOS, another user may also see the sign-in link in the list of running
    programs while the browser opens. It works once, for 30 seconds.
- **Quota.** Not in the preview yet.
- **Questions, replies and comments.** Not in the preview yet.
- **Starting at login.** Not in the preview yet.
- **Phone access.** Not in the preview yet.

## Contact

Questions and requests go to the
[issues page](https://github.com/octadecimal/upshot/issues). An issue is
public, so put no personal data in it.

## Changes to this page

A pull request that changes a hook, a helper, a server, or what a skill
reaches changes this page too. Its history is in the repository.
