# Upshot 4.0 dashboard

**Status:** proposed

Proposed on Dec 19, 2026 from the 4.0 design discussion and design study
`u4-mobile`, revision 1. It replaces
[the Timeline and shell redesign](timeline-redesign.md). No slice is authorized
until this plan merges.

[Planning index](../plans.md)

**Goal** Members open one dashboard that is always on, on their PC and on a
paired phone. It updates live, shows how much provider quota is left, lets them
read whole plans, comment on them and answer agents' questions, and works
without T3. It ships in Upshot 4.0.

## Why

- **The dashboard is not live.** The 3.x server (`server.cjs`) serves staged
  files, rebuilds a snapshot when the browser polls, collects nothing itself and
  stops after four idle hours. Quota readings appear only when a coordinator
  supplies them.
- **It only shows.** An agent that needs an answer can ask only in its own chat,
  so a person away from the PC cannot help it.
- **It does not suit a phone.** The views were drawn for a wide screen, and the
  server listens on one PC.
- **The views are hard to change.** Hand-written browser JavaScript builds every
  node by hand, with no types or shared components.
- **The sign-in cookie reaches other local servers.** A browser test for this
  plan (Edge, Dec 19, 2026) showed that a cookie set at `127.0.0.1` goes to every
  port on that address, and `SameSite=Strict` does not stop it. That matters
  more once the server runs all day and accepts input, so 4.0 uses no cookie.

## Decisions

1. The server is always on from login. Windows comes first; macOS and Linux come
   later, so starting at login sits behind a small adapter (user, Dec 19, 2026).
2. The first interactive release is read and respond, on a base that lets a
   later release wake agents. No control starts a slice or an agent (user, Dec
   19, 2026).
3. 4.0 works on the PC and on paired phones over the person's private Tailscale
   network (user, Dec 19, 2026).
4. The Timeline and shell redesign becomes part of 4.0. Its visual design stays
   approved, its build is retired, and this plan replaces its slices (user, Dec
   19, 2026).
5. Everything except scripts is strict TypeScript: React with Tailwind in front,
   Fastify with Zod behind. No NestJS, no Electron and no packaged executable.
   An installable web app takes their place, and compiled files run on the
   installed Node.js (user, Dec 19, 2026).
6. The dashboard is very mobile friendly, from a phone-first study that keeps
   the approved desktop as its baseline (user, Dec 19, 2026).
7. Every slice merges on green. Gemini reviews slices without a question each
   time. No provider's credits are spent (user, Dec 19, 2026).
8. Contributor rules for this code come from the user's other projects, adapted,
   and land with this plan (user, Dec 19, 2026).
9. Carried over from the Timeline redesign (user, Dec 19, 2026): the look of
   study `tl-redesign` revision 2; the ad-hoc group sorts below the plans while
   idle and first while it runs; a single task whose title repeats its slice's
   folds into the slice row; pan arrows and `Live` replace `+`, `−` and
   `Reset zoom`, and drag to zoom stays; the telemetry strip and tab row fold
   into the top bar; the inspector has no pin or "Sticky" tag and stays until
   closed; and those fixes replace `timeline-v2/5`.

## Design choices made for the user

The user gave the coordinator authority over the rest of the design. These
choices follow from that authority. The user has not confirmed each one, and
merging this plan is what adopts them.

1. **Phone.** Four tabs: Needs you, Running, Plans, Quota (the study's direction
   A). Plans also shows each project's recent-activity strip from direction B.
   Direction B is not built.
2. **Editing a reply.** A reply can be changed until an agent picks it up. When
   both happen at once, exactly one wins and the person is told which.
3. **Comments** use the reply states. A comment is outdated when its paragraph
   changed before pickup.
4. **Needs you.** Marking a proposed plan as read clears it on every device. An
   item that must be handled in chat has its own section and is never counted.
5. **Quiet tasks** are a mark, never counted in Needs you. A task without a known
   checkpoint rhythm is never marked.
6. **PC unreachable.** A draft stays on the phone. Nothing is queued to send
   later. The last data stays visible with its time.
7. **Pairing.** The PC shows the address, a QR code of the address only, and the
   one-time code as text. The code is never in a QR code or a URL.
8. **Desktop.** A Plan tab and an "N need you" button join the bar. A capacity
   meter shows the limit that binds. The inspector links to a question instead
   of answering it there.

## Architecture

One Node.js process, started at login, serves the built React app and a small
API.

```text
dist/            built, committed files: command, server, worker, client
app/             TypeScript source with its own package.json and lockfile
  shared/        Zod contracts and pure view models, used by server and client
  server/        Fastify routes, services and stores; a worker builds snapshots
  client/        React app
  cli/           commands that tools/upshot.mjs hands to dist/
  demo/          invented Atlas, Grove and Relay data
tools/           the 3.x command and libraries, until Slices 17, 19 and 20
```

- **State.** Existing files under `~/.upshot-dashboard/` stay the record for
  projects, observations and manual capacity. Everything new goes in one private
  subfolder, `~/.upshot-dashboard/app/`. 3.x never reads it, so going back is
  safe.
- **SQLite.** Questions, replies, comments, read marks, devices and collected quota
  share one database, through `node:sqlite`, which the learning store already uses.
  A transaction is what lets a command and the server share one record without a
  race. Slice 2 owns the database module, and each area numbers its own migrations,
  so slices that merge side by side cannot claim the same schema version.
- **Snapshots run in a worker thread.** Today's builder runs Git with
  synchronous calls, which would freeze every open page while it works.
- **The client holds one live copy of server data**, filled by the event stream.
  Contracts, not raw records or file paths, cross the network.

The engineering rules are in
[engineering principles](../engineering-principles.md).

### How built files reach members

Built files are committed on `main`, in `dist/`, but only at four kinds of
moment: Slice 1 (the proof), the milestone in Slice 7, the cutover and
conversion slices (17, 19 and 20), and every release from 4.0.0 on. Every other
slice leaves `dist/` alone. Slices that run in parallel therefore never conflict
on it, and each commit on `main` can run.

Evidence, gathered on Dec 19, 2026:

| Question | Finding |
| --- | --- |
| Can each host install from a separate release ref? | Claude Code can: `octadecimal/upshot#v3.4.0` installed 3.4.0 in an isolated config folder. Codex 0.179.0 can: `--ref v3.4.0` did the same. Antigravity 1.6.1 installs only from a local folder, so it needs a checkout of that ref |
| Why not use a release ref, then? | Claude marketplaces, Codex clones and Antigravity checkouts follow `main` today. Each member would have to move, and each pinned `npx` commit would need a twin on another branch |
| How big is a readable build? | A trial without minification, split into modules, gave 2.0 MB for the server (Fastify, Zod, a Markdown parser and today's snapshot code) and 1.3 MB for the client, about 440 KB and 280 KB compressed. Only React DOM is over 256 KiB: one module of 550 KB |
| How much does Git grow? | In a trial of the minified form, about 0.5 MB for the first build, then about 6 KB for each small rebuild after packing. Slice 1 measures the readable form |
| Is a build repeatable? | Two builds on one Windows machine were identical. Windows against Linux is not proven. Slice 1 proves it |
| Would `npx` install development packages? | Yes, if the root `package.json` had a `build`, `prepare` or install script, or `workspaces`: npm 11 then installs every development package first. The toolchain therefore lives in `app/`, and the root file stays free of scripts and dependencies |

**Readable and small enough.** Anthropic's plugin checklist asks for at most 512
files, each under 256 KiB, and for readable source instead of minified code.
Crossing either limit holds a submission for a reviewer. It does not block it.

- `dist/` is not minified. It is split into modules below 256 KiB, with names that
  do not change from build to build. The server compresses files as it sends them.
- Two files join `tests/baseline-line-hashes.txt` on the package test's list of
  large files: the React DOM module, which no bundler can split, and
  `app/package-lock.json`, about 277 KB with the lint and browser test tools.
  Minifying React DOM would meet the size limit and hide code from the scan, which
  is worse.
- A package test holds the file budget: `dist/` at most 40, `app/` with its tests at
  most 125 until the cutover and 165 after it, and 512 in all. There are 344 files
  today, and Slice 1 removes eight copies of one mockup. The cutover removes about
  28, which makes room for Slices 19 and 20. A slice that would pass a limit merges
  or removes files. Raising 512 needs the user's review.
- The ZIP for OpenAI's directory leaves out `app/`, because the built files in it are
  readable and run without it. No Markdown page links into `app/`, or the ZIP would
  hold a dead link.

`dist/build.json` records a build ID, a version, a `ready` mark, a hash of the
source, and a hash of each file. CI checks:

| When | Check |
| --- | --- |
| Every run, also on `main` | Each file in `dist/` matches its hash, and nothing else is in the folder |
| A pull request that changes `dist/` | It equals a fresh build of the pull request's own head commit, not of the merge result. A hand edit fails |
| A pull request that changes the version in `package.json`, once `ready` is true | `build.json` has the same version, so the release had to rebuild |

`main` never compares `dist/` with its own source, so a rebuild that merges beside
another slice leaves `main` green and `dist/` a little behind. That is allowed
until the next rebuild.

**Releases before the cutover.** Until Slice 17, `ready` is false and the version is
`4.0.0-preview.<slice>`. A 3.x release then changes nothing in `dist/`. It ships the
last preview build, which only `dashboard next` starts, and which says that it is a
preview. Slice 17 sets `ready`. From then on the next release from `main` is 4.0.0.

A skill or reference must not rely on a command that `dist/` does not hold yet,
which is why Slice 18 comes after the cutover.

**Fallback.** If Slice 1 cannot make the build repeatable on both systems, CI on
Ubuntu becomes the one builder and a contributor commits its artifact. Nothing else
changes. If committed files fail in some other way, built files move to a `release`
branch. That changes how members install and what the `npx` job pins, so Slice 1
stops there and this plan is revised before another slice starts.

### Contracts

Slice 2 writes these as Zod schemas in `app/shared/`. Later slices add fields and
never change a meaning.

**Live sections.** State is a set of named sections: `overview`,
`project:<id>`, `quota`, `inbox`, `devices` (PC only) and `server`. Each has a
revision. `GET /api/events` is an event stream. On every connection it sends
`hello` with the server's run ID, then every section the session may see, then
`ready`. After that it sends one `section` event, holding a whole section,
whenever one changes, and a `heartbeat` every 15 seconds. There is no replay and
no partial update: a client that reconnects, or meets a new run ID or a revision
gap, starts over from the full set.

**Question.** `id`, `projectId`, an optional slice or plan, `provider`, `text`
(500 characters), `detail` (2,000), up to six `options`, `allowText`, `revision`,
`askedAt` and `answerIn` (`dashboard` or `chat`). Its state is one of these:

| State | How it gets there | Where it shows |
| --- | --- | --- |
| `open`, with no reply | Asked, or revised | Needs you. The Timeline says "Waiting on you" |
| `open`, with a waiting reply | The person sends a reply | Your replies. The Timeline says "Reply not read yet" |
| `answered` | The agent picks the reply up | Your replies |
| `withdrawn` | The agent drops it, or says it was answered in chat | Your replies, if a reply was waiting |
| `dismissed` | The person dismisses it, for example when its agent is gone | Nowhere. The agent's next `take` says so |

Only an open question can be revised. Revising the text, detail or options raises
the revision, and a waiting reply to the old revision becomes outdated.

**Plan version.** A plan can exist on the default branch and, changed, in a linked
Git worktree, which is where Upshot writes new plans. Each version has a source:
`default`, or the worktree's ID with its branch name. Slice 2 says which versions
are listed.

**Reply and comment** share one record:

| Field | Meaning |
| --- | --- |
| `id` | Made by the client, so sending twice saves once |
| `target` | One question at one revision, or one paragraph of one plan version |
| `body` | A chosen option, a note, or both. At most 4,000 characters |
| `state` | `waiting`, `picked-up`, `done` or `outdated`, with a time for each change |
| `from` | The PC, or the paired device's name |
| `delivery` | Only `checkpoint` in 4.0. Waking an agent later adds a value here and changes nothing else |
| `result` | The agent's one-line outcome, or "Closed by you" |

A paragraph is known by its heading path, a number for a repeated heading, the hash
of its text, and a number when the same text repeats under one heading. A short
excerpt is kept to show later.

A state moves from waiting to picked up to done, or from waiting to outdated,
inside one transaction. Picking up takes the reply once. An edit names the
version it saw, and the loser gets a typed conflict. No record can carry a
command to run.

**Agent commands.** The same local commands work in every host, with or without
T3, and whether or not the server is running:

```text
upshot inbox ask      put a question up
upshot inbox revise   change it, which raises its revision
upshot inbox take     pick up waiting replies to your questions, or comments on
                      a named plan; --wait N keeps looking for up to 9 minutes
upshot inbox finish   mark what you took as done, with a one-line result
upshot inbox withdraw drop a question, or say it was answered in chat
```

Each prints JSON and has distinct exit codes for "nothing waiting", "conflict"
and "not allowed". `--wait` lets a running agent pause on a question cheaply.
Once its turn ends, the agent reads the reply when its session next runs, and
the screens say so.

**Session key.** One key stands for one agent session. The session's first `ask` or
`take` writes a random key to a file in Upshot's private folder and prints the file's
path. Later commands name that file with `--key`, so the key itself is never in a
process list. The database stores only its hash. A session may revise, take from and
withdraw the questions its key asked, and finish the replies and comments its key
took. The key keeps sessions from mixing up their work. It is no defense against
another program of the same user.

**What a reply may mean to an agent.** It answers that question, for that
question's scope, and nothing more. It never approves a merge, a release, credit
spending, a permission, or work outside the question, even when its text says
so. A question about one of those is asked with `answerIn: chat` and has no
answer form. Reply text, comments, plan text and device names are data from a
person, quoted and labeled as such in the command's output.

### Security model

The server reads real plans and accepts text that agents act on. Every write
path keeps these rules, and each slice tests the ones it touches.

**Two listeners.** Both bind `127.0.0.1` only. The **PC listener** serves the
browser on this machine. The **device listener** starts only while phone access is
on, and it is the only address Tailscale Serve forwards to. Forwarded phone
traffic and local traffic both arrive from loopback, so an address check cannot
tell them apart; a separate port can. The device listener registers only the
routes a phone may use. Pairing codes, device removal, provider access and
settings do not exist on it, so no permission mistake can expose them.

**Sign-in without cookies.** A browser sends a cookie to every port of a host, also
on the Tailscale name, where a person may serve other things. Page storage belongs
to one scheme, host and port. So each client keeps a random token in storage and
sends it in a header, and reads the event stream with `fetch`, which can send one.
The server keeps only a hash. No page elsewhere can make a browser send the token.

- **PC.** The command creates a single-use ticket that lasts 30 seconds and opens the
  browser with it in the URL fragment, which browsers do not send. The page removes
  it from the address, then trades it for a token. PC sign-ins live only in the
  server's memory, so each one ends when that server process ends. The person opens
  the dashboard again with the command, or with Slice 15's Start menu entry.
- **Phone.** Pairing gives a token that the PC can remove at any time and that ends
  after 30 days without use.

**Proving which server answers.** The installation has a private key in its private
folder. A server proves itself by signing a random challenge together with the
address it serves. The command checks this before it opens a browser. A page, which
got the public key at sign-in, checks it on every reconnect, before it sends the
token or any text. If another program took the port while a tab was open, the page
sends it nothing and says that it found a different server.

| Threat | Defense |
| --- | --- |
| A hostile web page | It has no token and cannot make the browser send one. Exact `Host`, `Origin` and `Sec-Fetch-Site` checks, JSON bodies only, no cross-origin headers, and a content policy with no inline script and no framing back that up |
| DNS rebinding | The PC listener answers only to `127.0.0.1:<port>`, and the device listener only to its Tailscale name. Any other `Host` gets an empty refusal |
| Another local program on the saved port | The proof above. If the port is held at start by a program that cannot give the proof, the server moves to another port, keeps it, and ends every sign-in made through the old one. When it was the device port, phone access also turns off until the person turns it on again |
| Another user of this PC | Files and folders are private, and both listeners need a token or a live pairing code. Not defended: while the server is stopped, that user can take the saved port. If this person then loads the old address, the false page is that site to the browser. It can read a phone's token or leave code behind that reads the next PC sign-in. The guide says not to turn this on for a PC shared with people you do not trust |
| A program running as the same user | Not defended: it can already read and change the files, as in 3.x. The privacy page says so |
| Other devices on the tailnet | Network membership grants nothing. A request needs a paired device's token. As a second check, the login that Serve adds must be the one that owns the PC. Serve removes a client's own identity headers and adds none for tagged devices or Funnel, so those requests are refused |
| Forged Tailscale headers | Any local program can send them straight to the device listener. That passes only the second check. It still needs a token, or the code while one is shown. What forgery can do is use up the tries for a code |
| Guessing the pairing code | Six characters from a 32-character set, about a billion codes. One active code, two minutes, one use, and constant-time comparison. Five wrong tries cancel it, and the PC says so and offers a new one. With no active code the pairing route does not answer |
| Funnel makes the port public | The server checks at start and every minute. A public port, or a status that is missing, late or unreadable, closes the device listener until a check passes |
| A stolen phone | Removing the device on the PC ends its stream and refuses its next request at once. The phone keeps one day of list data and no plan text |
| Replay | Tickets and pairing codes work once. Tokens are bound to one listener. A repeated write ID returns the first result |
| Script injected into the page | It could read the token, so the content policy and safe rendering matter. Plan text renders from a parsed tree: no raw HTML, no remote images, and only `https` links, which show their host |
| Prompt injection | The meaning rule above, fixed record types, no command field, and labeled quoting |
| Too much input | 64 KB bodies, limits on each field, 20 streams, 200 open questions per project, and a rate limit on writes |

**Outside programs and requests.** The server starts only programs in an allowlist:
Git, as today, the three quota commands in Slice 6, Tailscale in Slice 16, and the
Windows programs that Slices 6 and 15 name by their full path in the system folder.
Each starts without a shell, with a deadline, in a private empty folder, with input
Upshot wrote. The server itself makes one kind of request: Slice 16's check of its own
Tailscale address. Logs hold event names, counts and error codes, never question text,
replies, plan text, tokens, codes or addresses.

## What carries over from the Timeline redesign

The old plan's slices describe rows, bars, labels, cards and states in detail. For
Slices 8 and 9 that text stays the behavior specification, with these changes:

- Its notes on files, DOM building, the panel contract, `slice-view.js` staying
  unchanged, and plain JavaScript no longer apply. React components and the
  Slice 2 contracts replace them.
- "Ongoing work ends at the observation time" is replaced. Since
  [#239](https://github.com/octadecimal/upshot/pull/239) a running bar reaches
  Now, and an `in progress` slice with a start time but no recorded task draws a
  plain span. Keep both. Its moving stripes are not kept: in the approved design
  stripes mean waiting, and a pulsing cap means running. While the connection is
  down, bars stop at the last update.
- `Show only this plan` becomes the approved `Open plan`, now that a Plan tab
  exists.
- A slice with an open question reads as waiting from `askedAt` until pickup, with the
  labels in [Contracts](#contracts). Branch names and "blocked by" labels stay out of
  slices, because no data supports them.
- Running counts still say when coverage is incomplete, and one Escape press
  still closes one thing.

## Building the slices

**Every slice** follows [the engineering principles](../engineering-principles.md),
keeps every `plans` command and the 3.x dashboard working until Slice 17, and
meets these conditions:

- New behavior is reachable only through `upshot dashboard next`, or through new
  commands that no skill or member guide mentions yet. Slice 17 removes the
  `next` name.
- Tests use temporary home folders, invented data and fake provider and Tailscale
  programs. No test or build step installs a login entry on a person's computer,
  changes Tailscale, opens the network, or reads a real home folder. Builders
  preview with demo data, never with the user's: the development page until Slice 4,
  then `dashboard next --demo`.
- Screens match their study screens at 360, 390 and 430 wide on a phone, and at
  1100 and 1440 on a desktop. Captures beside the study go in the pull request,
  with each difference explained. The study's dashed study controls are not part
  of the product.
- The two study files in `mockups/dashboard-4/` are shared. A slice that writes its
  summary drops its own `Mockup:` line and leaves the files. Slice 17 deletes them.
- Keyboard use, focus, names for assistive technology, measured contrast, 44px
  phone targets, 16px phone inputs, reduced motion and large text are tested, with
  an automated accessibility check in each browser journey.
- No folder is named `hooks`, because the package checks treat one as host hooks.
  A React hook is a `use-` file beside the feature it serves.
- Its own documentation, its part of `PRIVACY.md` and the out-of-the-box run
  change in the same pull request.

**Order.** Each wave can start when the one before it has merged what it names:

| Wave | Slices |
| --- | --- |
| 1 | 1 |
| 2 | 2, 3 |
| 3 | 5, 6, 12, 15 |
| 4 | 4 |
| 5 | 7, 8, 10, 11, 13, 14 |
| 6 | 9, 16 |
| 7 | 17 |
| 8 | 18, 19 |
| 9 | 20 |

Slice 4 joins the live data to the shell before any screen starts, so each screen
slice adds only its own files.

**Milestone.** After Slice 7 the new server runs beside 3.x and shows live work
and quota in the new shell, from the installed plugin.

**Shared files.** Auto-merge does not need a branch to be up to date, so two slices
that pass alone can still break each other. Each shared file therefore has one owner,
and the owner leaves a separate empty module for every later slice to fill.

| Surface | Owner | What others do |
| --- | --- | --- |
| `dist/` | 1, 7, 17, 19, 20 | These never run at the same time. No other slice commits it |
| `tools/upshot.mjs` | 1, then 17 | Slice 1 sends `dashboard next`, `inbox` and `quota` to `dist/`. A command that the build lacks says so |
| `app/shared/` contracts | 2 | One file per area. Others add optional fields to their own area |
| Database module, change signal | 2 | Each area adds its own numbered migrations |
| Server routes and commands | 3 | It creates and registers an empty module for each area: quota, inbox, settings, startup, devices |
| Navigation, screens, shared components, reply state marks | 5 | It creates and registers a placeholder for each screen. A component that two screens need goes in here, or stays in both |
| Joining live data to the shell | 4 | Screens read through its store |
| Questions, replies, comments, read marks: rules, routes and the `inbox` section | 12 | 13 and 14 add only screens |
| Settings frame, and the Startup section | 11 | 15 provides the startup service. 16 adds the Devices section after 11 |
| `PRIVACY.md` | 1 | It adds a 4.0 heading with an empty part per area. The date line holds only a date and a short phrase |
| `tests/out_of_box.py`, the CI file, the file budget | 1 | Tests are found by folder, so later slices edit none of them, except to name a program they start |

**Independent Gemini review** before merge: Slices 1, 3, 6, 12, 15, 16 and 17.
They hold the packaging, sign-in, program starts, the claim race, the login
entry, phone access and the switch that reaches every member. Other slices follow
the usual review rules. On a quota warning, stop and use a separate Claude
reviewer. Never spend credits.

## Slices

### Slice 1: Toolchain and packaging proof

- **Status:** merged in #246
- **Merge:** on green

Added the TypeScript project in `app/` with its lint, type, unit and browser checks, and its
committed build in `dist/`. `upshot dashboard next --version` runs that build from Claude
Code, Codex, Antigravity and `npx` layouts with only Node.js, Python and Git present. The
build is identical on Windows and Ubuntu, so built files stay committed on `main` and the
fallback is not used.

Rules:

- `npm run build` in `app/` writes to the ignored `app/.build/`. `npm run build -- --dist`
  replaces `dist/`, and only Slices 7, 17, 19 and 20 and releases from 4.0.0 on commit it.
- Set the preview number, and later `ready`, in `app/build/release.ts`.
- `app/` has the layers `shared`, `demo`, `client`, `server` and `cli`. An area is a folder
  inside one, and others import it only through its `index.ts`. `app/build/boundaries.ts`
  holds the rule and its table.
- Only `app/server/programs/index.ts` may start a program. A built module that does is also
  named in `MAY_START_PROGRAMS` in `tests/built_files.py`.
- A package whose code is bundled is listed with its license in `app/build/packages.ts`.
- Every built module sits directly in `dist/`, so `import.meta.dirname` is the build's folder
  in each of them.
- `app/client/setup.ts` stays the first import of the client. It turns off Zod's code
  generation, which the content policy blocks.
- Unit tests are found in `app/tests/unit/` and browser journeys in `app/tests/journeys/`. A
  journey marked `@smoke` also runs on Windows.
- `createServer` in `app/server/index.ts` has no sign-in or request checks. No command may
  start it until Slice 3 adds them.

### Slice 2: Contracts, data core and demo data

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 1

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** A framework-free data core turns today's dashboard files into typed,
versioned sections, and invented data drives every screen and test.

The slice covers:

- The contracts in [Contracts](#contracts), as Zod schemas with inferred types.
- A worker that calls today's snapshot library and checks its output. Invalid
  data in one project marks that project unavailable and leaves the others.
- `snapshot.mjs` takes its build details and its learning store as optional inputs,
  with today's values as the defaults. It reads them from the plugin folder now, and
  the bundle and an installed copy have no such folder.
- The database module: one file with write-ahead logging, a wait for locks, and
  numbered migrations for each area. A file from a newer version is refused and not
  changed. The server checks twice a second whether another process committed a
  change, which SQLite reports cheaply, and rebuilds only the sections it touches.
- Change detection: file watching as a hint, plus a check every five seconds and a
  full rebuild every minute, because watching misses events on some file systems.
  Bursts merge into one rebuild. A worker that crashes or exceeds 30 seconds is
  replaced, and the last good section stays, marked with its age.
- Sections are compared by content, so an unchanged one sends nothing.
- The plan source with whole plan text: a plan becomes numbered blocks with a
  heading path and the paragraph identity in [Contracts](#contracts). Only Markdown
  files that the existing plan reader accepts are read.
- Plan versions in linked worktrees. Today's reader sees only the registered
  checkout, or the default branch when that checkout is behind. Also read the index
  and plans of each linked worktree of the same repository, found the way the
  worktree inventory finds them, at most 32. List a worktree's version only when that
  branch or its uncommitted files changed the plan since the branch left the default
  branch. A worktree that is merely behind adds nothing. Two worktrees with the same
  text show once. Paths never leave the server.
- Quiet tasks (design choice 5). The server records when each running attempt last
  reported. A task is quiet when it has at least three earlier gaps and the
  current one exceeds both 15 minutes and three times its median gap. After an
  hour without a report the existing rule applies: the task is no longer current,
  so it is no longer called quiet.
- An optional `note` of up to 120 characters on `dashboard publish`, shown as the
  last checkpoint. A 3.5.0 reader must accept the stored record; if it does not,
  the note goes in the app folder instead.
- Demo data for every screen and state in both studies, with a fixed clock.

**Verify** Tests cover each contract's accepted and rejected input, no absolute
path or unknown field in any section, one broken project beside a good one, a
missed file event, a hung and a crashed worker, the quiet rule at its limits, and
plan blocks for tables, nested lists, code fences, duplicate headings and repeated
paragraphs. Worktree tests cover a new plan, an uncommitted edit, a branch that is
behind, a removed worktree and a link that leads elsewhere. A write from another
process is seen within a second, and two areas migrate in either order. The worker
runs from a folder that holds only built files. The main thread stays responsive
while a slow snapshot runs. The 3.x dashboard tests pass unchanged.

### Slice 3: Server and PC sign-in

- **Status:** merged in #248
- **Merge:** on green
- **Depends on:** Slice 1

`upshot dashboard next` starts this person's one server, makes it prove itself and opens a
signed-in page. `--no-open` prints the link, and `status`, `stop` and `sign-out` manage the
server. Every request passes one layer of checks before any route.

Rules:

- An area fills its own `app/server/<area>/index.ts` and `app/cli/<area>/index.ts`. The lists
  that register them do not change.
- Make a route with `route` in `app/server/http`. It needs a session and is PC only unless it
  says `audience: "pc-and-phone"`. Only proving, signing in and Upshot's commands use
  `routeWithoutSession`. Refuse with a `Problem`, whose message the person may read.
- The page calls the server only through `ask` in `app/client/connection`, which checks the
  proof before each request. Save data in the browser under a name that starts with
  `upshot.`, so that a sign-out deletes it.
- `SESSION_ENDED` and `SIGNED_OUT` in `app/shared/sign-in.ts` differ: only the second clears drafts.
- Give the stop each thing to close with `stop.add("streams" | "writes" | "database", close)`.
- Files go in `openPrivateFolder`. SQLite holds `server.lock` while a server runs, so a crash
  leaves no stale lock. Never replace that file.
- Only `app/cli/loopback` may call a server, and it takes a port and no host. Log event
  names, counts and codes only.
- A process test uses `Installation` in `app/tests/journeys/built-server.ts`, which has a home
  folder of its own.

### Slice 4: Live stream and connection state

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, Slice 3, and Slice 5

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), the PC unreachable
states and the connection sheet

**Outcome** The signed-in shell runs on live data, updates itself within two seconds
of a change, and says plainly when it cannot. Every screen slice builds on it.

The slice covers:

- The event stream in [Contracts](#contracts), filtered by what the session may
  see, closed when that session ends, and read with `fetch`.
- A stream whose reader falls behind by 1 MB is closed. The client reconnects and
  gets the current state, so a slow phone cannot use up the server's memory.
- The client's one live store, connected to Slice 5's shell in place of the demo
  data. A section replaces the old one whole. Components subscribe to what they show.
- `next --demo`: the same server and stream over Slice 2's demo data, with its own
  temporary home.
- Connection states: live, reconnecting, unreachable, a different server, signed out
  and updated. With no heartbeat for 40 seconds, or after a failed request, the page
  says the PC cannot be reached and since when. It retries with growing pauses, and at
  once when the page becomes visible or the network returns.
- When the server's build changes, the page offers a reload and never discards a
  draft.
- A manifest, and a service worker on the device listener only, so the phone app
  installs and opens while the PC is asleep. The worker stores the app's own files. It
  never stores an API response.
- The last list data, kept in the browser for one day, with its time. It holds no
  plan text. It is deleted with the drafts when the person signs out or the device is
  removed. When only the server restarted, drafts stay.

**Verify** Tests cover a missed event, a server restart, a revision gap, a slow
reader, a session that ends while streaming, two tabs, sleep and wake, and a
damaged stored copy. A change from a file and one from a command in another process
both reach the page within two seconds. A browser journey stops the server, reads the
last data with its time, opens the phone app again while the server is down, starts
the server and sees fresh data after the steps that the state asks for.

### Slice 5: App shell and shared components

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), phone direction A's
navigation and the desktop bar; [desktop baseline](mockups/dashboard-4/8.html), its
top bar

**Outcome** The phone and desktop frames, the theme and the shared components
exist, so screens can be built side by side.

The slice covers:

- Desktop: one bar with the brand and version, the project and plan path, the
  tabs Plan, List, Board, Graph and Timeline, then "N need you", "N running",
  capacity, connection, and icon buttons for Insights and Settings. It wraps below
  about 1250px. Plan and project live in the URL.
- Phone, at 700px and below: the four tabs with badges, a back stack that the
  browser's Back button follows, project filters, and sheets that Back and Escape
  close.
- Theme tokens from the baseline with the color meanings kept, system fonts, and
  contrast measured and corrected.
- One of each shared component: button, field, dialog, sheet, popover, tabs,
  empty, loading and error states, save feedback, provider and stage marks, the
  reply state mark with its wording, and the meter.
- A placeholder for every screen, with a short empty state. Screens receive data
  through one interface. The demo data satisfies it here, and Slice 4's store next.
- No inline script or injected style breaks the content policy. Radix's scroll lock
  adds a style element, so give it the page's nonce or replace it.

**Verify** Browser tests at every width check navigation, deep links, Back, focus
return, keyboard order, 125% text, no sideways scroll, no content policy error and
no accessibility violation, with a long project name and no projects.

### Slice 6: Quota collection

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** With a member's opt-in for each provider, the server reads remaining
quota through the provider's own command about once a minute, and the routing
selector can use the same readings.

The slice covers:

- Three fixed readers, each off until enabled in the app or with
  `dashboard next quota enable <provider>`:

  | Provider | Command | Notes |
  | --- | --- | --- |
  | Codex | `codex app-server`, with the account and rate-limit reads in today's [dashboard guide](../work-dashboard.md) | Documented fields. About 0.8 seconds |
  | Claude | `claude -p /usage --output-format json` with `--safe-mode`, `--no-session-persistence` and all hooks off in `--settings` | The result is text. About 5 seconds |
  | Antigravity | `agy usage --json` | The command is documented. Its fields are not |

- **No phantom sessions.** Tested on Dec 19, 2026 with the installed Claude Code:
  a plain `claude -p /usage` runs the member's SessionStart, UserPromptSubmit and
  SessionEnd hooks and saves a session file. Either `--safe-mode` or hooks turned
  off in `--settings` stops the hooks. Use both, with Upshot's own hook variables
  set to `0`. If the installed version lacks a flag, the reader stays off and says
  which version it needs.
- **No spending.** After each Claude run the envelope must report zero cost, turns
  and tokens, or the reader turns itself off and says why. Codex credit
  amounts are dropped in memory, as today, and only whether credits can be spent is
  kept. No reader logs in, refreshes a token, resets a
  limit or reads a credential file.
- **Nothing is guessed.** Text and undocumented fields go through a strict parser
  with saved, cleaned samples. Any other shape becomes "no reading" with a reason.
- Timing: every minute while a page is open or work is running, otherwise every
  five minutes. One run per provider, a 20-second deadline that ends the whole
  process tree, and pauses that grow to 15 minutes after failures.
- Windows: find the real program or the script behind an npm `.cmd` file and start
  it without a shell. Otherwise report the install as unsupported. Node.js cannot end
  a process tree on Windows, so the deadline uses `taskkill.exe` from the system
  folder.
- **Pools keep their 3.x names**, so a collected reading replaces a manual one
  instead of standing beside it:

  | Pool | Windows |
  | --- | --- |
  | `codex-chatgpt:<scope>:<limit>` | Weekly, and the short window when the account has one |
  | `claude-subscription:<scope>` | Session and weekly |
  | `claude-subscription:<scope>:<model family>`, new | That model's own weekly limit |
  | `antigravity:<scope>:gemini` and `antigravity:<scope>:claude_gpt` | Session and weekly |

  Enabling a provider takes the scope that stored readings already use. With none it
  uses `default`, and with several the member chooses. For each pool and window the
  newer reading wins. The new Claude pool stays in the app's database, because 3.x
  does not know its name.
- A route uses every pool that applies to it. One function gives the pools for a
  route: a route on the model with its own limit gets two Claude pools, and other
  Claude routes get one.
- A pool's state names the window that binds. A pool with session quota but an
  empty week cannot run. Stale and missing differ from zero.
- **Cost evidence.** The selector checks cost before capacity, so a reading without it
  holds a route as `cost-unverified`. Each provider's existing evidence function sets
  the cost, from what it already accepts: Codex reports whether credits can be spent;
  for Antigravity, read only the `useG1Credits` key, as its provider page does today;
  for Claude, ask the member when they enable the reader, and show the answer with its
  date in Settings. An answer counts for 30 days. With credits known to be off, an
  empty window gives `capacity-shortfall`. While unknown, it stays unknown and the
  hold stands. Nothing here approves spending.
- `upshot quota read --max-age N` prints pools, observations and costs in the
  selector's existing input format. It uses a fresh stored reading, or runs the
  enabled readers once if the server is off. The 3.x capacity files and manual
  readings keep working.

**Verify** Fake provider programs cover each good shape, every malformed one, a
hang with a child process, a signed-out run, a nonzero cost, an unknown version, a
path with a space and an npm `.cmd` install. The exact arguments and environment
are asserted. Tests prove a disabled provider starts nothing, hooks do not fire, and
a manual reading beside a collected one gives one pool. Selector tests use the
printed evidence: quota left gives an included route; an empty week gives
`capacity-shortfall` with credits off and `cost-unverified` when that is unknown; an
empty model limit holds only that model. No test calls a real provider.

### Slice 7: Running work and quota screens

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 6

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), Running, Quota and
desktop suggestion 2; [desktop baseline](mockups/dashboard-4/8.html), the running and
capacity popovers

**Outcome** Members can start the new dashboard beside 3.x from the installed
plugin and see live running work and quota on it.

The slice covers:

- Phone Running: quiet tasks first, then running, then waiting, each with its
  provider, project, slice, role, last checkpoint and elapsed time.
- Phone Quota: a card per provider with percent left and reset time for each
  window. A pool that cannot run says why. Stale readings show their age. The copy
  says that readings come from this PC's background check, which corrects the
  study's text about tasks reporting usage.
- Desktop: the "N running" list, and a meter per pool showing the limit that binds
  and naming it in the popover.
- An off provider shows how to turn it on, on the PC only.
- A `dist/` refresh, so the milestone runs from an installed plugin.

**Verify** Journeys cover zero, one and many running tasks, incomplete coverage, a
quiet task, session full with week empty, low, stale, missing and off. A file
change appears on both screens without a reload. The built server and the 3.x
server run at the same time from one test home and neither changes the other's
files.

### Slice 8: Desktop Timeline

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Desktop baseline](mockups/dashboard-4/8.html)

**Outcome** The approved Timeline works in the new app: one meaning per mark, one
header, and live bars.

The slice covers the behavior in the old plan's
[Slice 1](timeline-redesign.md#slice-1-timeline-model-helpers-for-the-redesign),
[Slice 2](timeline-redesign.md#slice-2-bars-rows-and-color-encoding),
[Slice 3](timeline-redesign.md#slice-3-plan-preview-lanes-and-ad-hoc-order) and
[Slice 4](timeline-redesign.md#slice-4-timeline-header-live-and-grid-layer), read with
[What carries over](#what-carries-over-from-the-timeline-redesign):

- A typed, pure model in `app/shared/` for segments, stages, lanes, pips,
  concurrency and ranges. Port the logic and its test cases from
  `timeline-model.js` instead of rewriting the rules.
- Rows, fills for each color mode, lifecycle rings, labels, plan preview lanes,
  the ad-hoc group's order, milestones, the navigator, the axis, the grid layer,
  panning, `Live` and drag to zoom.
- The quiet mark: a running bar's cap turns amber and stops pulsing.
- Time moves without re-rendering every row. A chart with 200 slices stays smooth.

**Verify** The ported model tests pass, with the cases from #239. Component and
journey tests cover each item in the old slices' verify lists except those about
removed files. Zoom and selection survive a live update. Color never carries a
meaning alone: every state also has a shape or a word.

### Slice 9: Timeline inspector and phone Timeline

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 8

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Desktop baseline](mockups/dashboard-4/8.html), its inspector and overview;
[phone and desktop study](mockups/dashboard-4/5.html), the phone Timeline and slice
screens

**Outcome** Selecting anything on the Timeline explains it, on the desktop and on
the phone.

The slice covers:

- The cards, folding, close, hide and project overview from the old plan's
  [Slice 5](timeline-redesign.md#slice-5-timeline-inspector-cards) and
  [Slice 9](timeline-redesign.md#slice-9-inspector-rail-close-hide-and-overview),
  with one selection kept in the URL instead of two that must agree.
- A slice that waits on the person links to its question (design choice 8).
- Phone Timeline: ranges of 30 minutes, 2, 6 and 24 hours, plan rows with slice
  lanes, Merged, and a bottom sheet for a slice with its phases and tasks.
- The phone's slice screen: state, phases, tasks, checkpoints and a link into the
  plan.

**Verify** Journeys cover each card kind, closing and hiding, the overview with
complete and incomplete coverage, a selected slice that merges or disappears while
open, a touch drag that reads a time without scrolling the page, and the sheet's
focus and Back behavior at each phone width.

### Slice 10: Overview, List, Board and Graph

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Desktop baseline](mockups/dashboard-4/8.html), for the frame and style. The
content follows the 3.x views.

**Outcome** Nothing a member can see in the 3.x overview, List, Board or Graph is
lost in the new app.

The slice covers:

- All projects: waiting decisions, progress, active models, model allocation and
  each project's coverage.
- List, Board and Graph for one project, with plan filter, open and merged scope,
  dependencies, gates, progress and the slice card. Start from the behavior and
  tests of `slice-view.js`.
- Phone Plans: projects with their plans, progress and the recent-activity strip
  (design choice 1), from the [phone study](mockups/dashboard-4/5.html). List is the
  phone's view of slices. Board and Graph scroll inside their own area and are not
  in the phone's tabs.
- Linked Git worktrees, where the 3.x view shows them.
- A written comparison with the 3.x views in the pull request. Each removed item
  has a reason.

**Verify** The ported view tests pass. Journeys cover no projects, no plans, an
unavailable project, a dependency cycle, keyboard movement through the graph and a
text alternative to it.

### Slice 11: Insights and Settings

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 6, and Slice 15

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), the Settings frame on
the Devices screen. The content follows the 3.x panels.

**Outcome** Members manage everything they could in 3.x, plus provider access, from
the PC.

The slice covers:

- Insights: learning results, the policy stack and model profiles, as in 3.x.
- Settings sections: General (time zone, default view and scope), Routing
  (preferences, with the tracked project file read-only), Learning, Providers (Slice
  6's switches, the last result, credit answers and manual readings), and Startup
  (Slice 15's switch and status). Slice 16 adds Devices.
- The same stores, checks and revision conflicts as 3.x. A conflict keeps what was
  typed and offers reload or apply again.
- The refresh interval goes, because updates are live.
- `ui-prefs.json` keeps only values that 3.5 accepts. 3.5 refuses the whole file for
  one unknown key or view. So Plan as the default view, and every new preference, go
  in the app's database, which wins when both are set. The stored refresh interval is
  kept for 3.x.
- These write routes exist only on the PC listener.

**Verify** The 3.x rules in `insights-settings.test.mjs` and
`dashboard-api.test.mjs` have equivalents, including unknown keys kept on save, two
editors, a read-only file, links refused, and two-step confirmation for a reset. The
v3.5.0 reader accepts `ui-prefs.json` after every setting has been changed, Plan as
the default view included. A test lists every route marked for phones and finds none
of these.

### Slice 12: Questions, replies and the agent commands

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 2, Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** An agent in any host can put up a question, pick up the answer exactly
once, and report what it did, through local commands alone. The server offers the
same records to the screens.

The slice covers:

- The records, states, session key and five commands in [Contracts](#contracts),
  with one service that both the commands and the routes call.
- The routes and the live `inbox` section for questions, replies, comments and read
  marks, for the PC and phones. Slices 13 and 14 only add screens.
- **Taking comments.** `take --plan <name>` works in the caller's folder. It finds the
  project, and the plan version that folder holds. It hands over each waiting comment
  on that plan, from any version, whose paragraph is unchanged in the caller's copy.
  Each comment is taken once, and belongs to the key that took it. A comment on
  another version that does not match stays waiting for an agent that has it.
- **Outdating.** The server outdates a waiting comment as soon as it sees that the
  paragraph changed in the version it was written on, so the person need not wait for
  an agent. `take` applies the same rule when the server is off. When a version goes
  away because its branch merged, its comments move to the default version where the
  paragraph matches, and are outdated where it does not.
- **Answered in chat.** Withdrawing a question whose reply is waiting marks that reply
  outdated with the reason, so the person sees why it was not used.
- **A lost agent.** The person can dismiss any open question, which clears it from
  Needs you and the Timeline and outdates a waiting reply. A reply or comment picked up for more than two hours
  without a finish shows "picked up, no result", and the person can close it. Nothing
  is handed out twice: to try again, the person sends a new one. A late `finish` or
  `take` gets a clear refusal.
- **Read marks** for a proposed plan, stored for that exact text. A changed plan needs
  reading again.
- Keeping records: finished, dismissed and closed items for 30 days. Waiting items
  stay until handled. Removing a project removes its items.
- The commands check text for control characters and length, and refuse something
  that looks like a credential, with a message naming the field and not its value.

**Verify** Tests run the race between an edit and a pickup, between two pickups, and
between a dismissal and a pickup, across separate processes many times, and exactly
one wins each time. They cover each state change and each refused one, a wrong key, a
lost key file, a crash inside a transaction, a full disk error, a locked database, a
project removed while a question is open, and the commands with the server on and off.
Comment tests use a plan on the default branch and the same plan edited in a worktree,
identical paragraphs, and a worktree that merges and goes away. No key appears in a
process's arguments. The output labels person text as data.

### Slice 13: Needs you, questions and replies

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 12

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), Needs you, Question,
Your replies and the desktop Questions and replies screen

**Outcome** A person sees what needs them, answers it on the PC or a phone, and sees
whether the agent used the answer.

The slice covers:

- Needs you: questions, changed questions, plans to read, then items waiting in
  chat. The badge and the desktop count leave out the last group (design choice 4).
- Plans to read are the versions marked `proposed`, worktree versions included, whose
  text the person has not marked as read. Each names its branch.
- Dismissing a question, and closing a pickup without a result, each with a
  confirmation that says what the agent will see.
- A question with its options and a note, the slice it blocks, and when the agent
  will read the answer: at its next checkpoint, or when an idle session next runs.
- All four reply states, shown by shape and word. An outdated reply shows what
  changed and keeps the earlier text.
- Editing until pickup. If the agent was first, the person sees "Claude already
  picked this up", with that agent's name, and their text is kept to copy.
- Drafts saved per question on this device. Sending needs a live connection, blocks
  a double tap and keeps the draft after a failure.

**Verify** Journeys on phone and desktop widths answer, edit, lose the edit race,
dismiss a question whose agent is gone, meet a changed question, send twice, lose
the connection while sending, and reload with a draft. Two sessions show the same
state within two seconds. Markup in question and reply text shows as text. A
chat-only item offers no answer form and its write is refused.

### Slice 14: Plan reader and comments

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 12

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), the plan reader,
contents, comment thread and slice screens

**Outcome** A person reads a whole plan comfortably on either screen and comments on
a paragraph.

The slice covers:

- The plan from Slice 2's blocks: real headings, lists, tables and code, slice
  headers with state, dependencies and merge rule, contents, progress, and links
  between slices and plans.
- Safe rendering as in [Security model](#security-model). Mockup links name the
  file and do not open it.
- Comments on a block: thread, count, waiting edits and the four states. A changed
  paragraph shows the old excerpt, and an outdated comment stays near its heading.
- A plan that changes while open keeps the reading position, and says it changed.
- When a plan has several versions, the reader names the one shown and lets the person
  switch. The default branch comes first, except when a link names another.
- "Mark as read" for a proposed plan.

**Verify** Tests render every plan in this repository without error, and a hostile
plan with scripts, event handlers, `javascript:` links, remote images, HTML and
very deep nesting without running or fetching anything. Journeys comment, edit,
lose a pickup race, change the paragraph, mark as read in one session and see it in
another, and read by keyboard and in screen reader order.

### Slice 15: Always on

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 3

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** A member can turn on starting at login. The server then survives
crashes, plugin updates and the removal of old plugin folders.

The slice covers:

- **Commands.** `dashboard next startup enable`, `disable` and `status`. `disable`
  removes the entry and stops the server. Nothing else adds the entry: not installing,
  updating or opening the dashboard.
- **Installed copy.** Enabling copies the built files to
  `app/versions/<version>-<build>/` and checks their hashes before switching one
  pointer file. Hosts keep plugins in versioned folders that they delete, so a
  login entry must not point into one. The two newest copies stay.
- **Launcher.** A small stable file starts the current copy. The server's exit code
  tells it what happened: asked to stop, so the launcher ends too; handing over, so it
  starts the copy the pointer names; anything else is a crash, so it restarts with
  growing pauses.
- **A build that keeps crashing.** After five crashes in ten minutes the launcher
  records that build ID as failed, returns to the previous copy once, and then stops
  and records why. A failed build is never offered or started again. A different
  build, or `--retry`, is.
- **Updates.** Only `dashboard next` itself, later `dashboard serve`, and `startup
  enable` may offer the plugin's build to a running server. `publish`, `status`,
  `inbox`, `quota` and the hooks never do. The server finishes writes, stops, and the
  new one takes the same port. This works the same without the launcher: the command
  starts the new server. A downgrade, or a different build of the same version, needs
  an explicit flag. Several hosts with different versions settle on the highest.
- **Login adapter.** Windows uses a per-user method that needs no administrator and
  shows no window. Compare the Startup folder, the per-user `Run` key and a per-user
  scheduled task, and choose by test. Start Node.js from `pythonw.exe`, which comes
  with Python and has no console: in a trial on Dec 19, 2026 it ran a Node.js script
  with the no-window flag. `conhost --headless` exited without running it, and Windows
  is retiring VBScript. The pull request names each Windows program used, and the
  out-of-the-box run allows exactly those, by full path. Other systems report "not
  supported yet" and can still run the server by hand.
- **Start menu entry**, added and removed with the login entry. It opens a signed-in
  page, which matters because a PC sign-in ends with the server process.
- The service and route that Slice 11's Startup section uses, with the last crash
  reason.

**Verify** On the Windows CI machine, which is thrown away, a test enables the
entry, starts it the way Windows does, finds a healthy server and no visible window,
then disables it and finds nothing left. It runs in a path with a space and
non-English letters. Other tests cover a crash loop followed by a command from the
same broken plugin, each exit code, a damaged copy, a deleted plugin folder, an update
during a write, two updates at once, a `publish` from a newer plugin, a refused
downgrade, and Node.js or Python missing at login. Off CI these tests refuse to touch
the real login settings.

### Slice 16: Phone access and pairing

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 4, Slice 11

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

Mockup: [Phone and desktop study](mockups/dashboard-4/5.html), Devices, pairing,
the expired code and removal

**Outcome** A member can pair a phone over their own Tailscale network, use the
dashboard there, and remove the phone at any time.

The slice covers:

- The device listener and its route list, as [Security model](#security-model)
  describes, and `dashboard next phone on`, `off` and `status`.
- Turning access on, from the PC only. Upshot shows the exact change first, then
  runs a fixed `tailscale serve` command for one HTTPS port. It reads the current
  settings, refuses a port already in use, and never runs Funnel or a reset. Turning
  access off removes only that port. When Tailscale is missing, signed out, has no
  HTTPS names, or runs this PC as a tagged device with no owner, the page says which,
  and the PC app works as before.
- **A check of the real path.** Before access counts as on, the server requests its own
  Tailscale address once and reads what arrived at the device listener. Tailscale
  1.106.4's source keeps the original `Host` and adds the login, but its
  documentation does not promise the first. If the name, the login or the proof is
  wrong, access stays off and the page shows what was expected and what came. `phone
  status` runs the check again.
- The Funnel check in the threat table. A failed check retries after 5 and 15 seconds,
  then each minute, with the reason in Settings.
- Pairing with the rules in the threat table, a name for the phone, its token, and a
  list with last-seen times. Only the latest code works.
- Removal with confirmation. It ends the phone's stream within a second, and the
  phone deletes its stored data when it is told.
- The QR code of the address only, drawn locally (design choice 7).
- The Devices section in Settings, and install hints for iPhone and Android in plain
  words.

**Verify** A fake `tailscale` program covers every state: missing, signed out, tagged,
port used, denied, Funnel on, a name change, a status that hangs and one that cannot
be read. A stand-in for Serve forwards with the right name, with a changed `Host` and
without a login, and the check passes only the first. Tests guess codes past the
limit, reuse a code, race two phones for one, pair with no active code, use a removed,
an expired and a PC token on the device listener, send another user's login, no login
and a Funnel mark, forge the right login without a token, and request every PC-only
route. All are refused. A journey pairs, receives a live update, is removed, and shows
the signed-out page. Logs and URLs hold no code or token. No test changes real
Tailscale settings.

### Slice 17: Cutover to the new dashboard

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 7, Slice 9, Slice 10, Slice 13, Slice 14, and Slice 16

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** `upshot dashboard` opens the new app, the 3.x page and its server code
are gone, and a member can return to 3.5.

**Changes for members** Asking for the dashboard opens one live page that keeps its
address. It shows the new Timeline, quotas, questions, plans and settings. Starting
at login, reading provider quota and phone access are each off until turned on.
Projects, history, preferences and learning carry over. The old refresh interval and
staged demo files are gone.

The slice covers:

- `dashboard serve`, `status` and `stop` use the new server, and `startup`, `phone`
  and `quota` move under `dashboard`. `--open` stays. `--synthetic` becomes `--demo`,
  and the old name still works with a notice. `next` goes.
- `serve` first stops a running 3.x dashboard server. The new code reads that server's
  record and sends its keyed stop request, because an installed copy has no 3.x
  scripts to run. If the old server does not stop, it says so and starts nothing.
- `dashboard snapshot` still prints JSON for chat. `--stage` goes, with a message
  that names `serve`. `register`, `publish`, `capacity`, `hooks` and `t3-publish`
  keep their behavior.
- Remove `assets/work-dashboard/`, the staging code, the old API and launcher, and
  the dashboard parts of the mockup preview server. Both of its scripts load
  `tools/dashboard/build-hash.cjs` only to compare dashboard builds, so that use goes,
  then the file. The mockup preview itself keeps working, with its tests.
- Going back: `dashboard phone off`, `dashboard startup disable` and `dashboard stop`,
  then install 3.5, which reads the same files. The install guide gives the steps for
  each host.
- `ready` becomes true in `build.json`. `AGENTS.md`, the contributor guide and the
  repository's release skill say that a release rebuilds `dist/` after it bumps the
  version.
- `docs/work-dashboard.md` is rewritten for the new app, and the old capacity steps
  that it replaces go. The privacy page's 4.0 section joins the main text.
  `docs/install.md`, the README, the site, `AGENTS.md`, the scenarios and the
  directory review text follow.
- New README and site images, captured from demo data by a script.
- The two mockup files of this plan go, with the `Mockup:` lines here and in the old
  Timeline plan that still link them. Git keeps them.
- `dist/` is rebuilt.

**Verify** An upgrade test starts with a home written by v3.5.0 and a running 3.x
server, runs `serve`, and checks that the old server stopped and every project,
preference, capacity reading and observation is present. It runs from the plugin and
from an installed copy. A return test runs v3.5.0's commands and server on the home
that 4.0 used, with Plan as the saved view, and gets the same projects, preferences
and work. A release test bumps the version without a rebuild and fails. Every `plans`
command gives unchanged output on the sample repository. The built package passes the
out-of-the-box run, the `npx` job and the ZIP test. All journeys run against the
built files. A paired phone session answers a question end to end. No link or
document names a removed file.

### Slice 18: Agents ask through the dashboard

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 17

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** Brainstorm, Plan, Build, Review and Deliver put their questions on the
dashboard as well as in chat, and read replies and comments at set points.

**Changes for members** An agent's question can be answered from the dashboard or a
paired phone. The same question still appears in chat, and answering there works as
before.

The slice covers:

- One reference page with the rules, linked from the skills: when to ask, how to
  word a question that stands alone on a phone, the checkpoints at which to take
  replies, how long to wait, and what to do when the command is missing.
- Checkpoints: before ending a turn with an open question, after each worker result,
  before a push, and when a session resumes. The private checkpoint keeps the path of
  the session's key file, never the key.
- The same wording in Claude Code, Codex and Antigravity. Nothing depends on T3. An
  unregistered project, a blocked home folder or an older installed build means chat
  only, with no repeated warning.
- Chat and dashboard together: the first answer wins, and the agent closes the other.
- Meaning: the rule in [Contracts](#contracts), with merge, credit, release and
  permission questions asked as chat only. A comment on a merged or running plan is
  feedback to weigh, not permission to change scope.
- The provider pages use `upshot quota read` first, with its pools and costs as
  printed, then today's steps when it gives nothing.
- A plan waiting for review appears in Needs you until it is read or merged.

**Verify** New behavior scenarios, run in each host that is available, cover an
answer by phone, an answer in chat first, a changed question, an idle session, a
reply that tries to approve a merge or run a command, a missing command and an
unregistered project. Package tests check the links and that no skill treats a reply
as merge or credit approval.

### Slice 19: Plan and routing tools in TypeScript

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 17

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** The plan and routing tools are strict TypeScript, and every command and
import that members and pinned projects use still works.

The slice covers:

- `tools/plans/` and `tools/routing/` move to `app/`, with their tests. Behavior does
  not change. Types come from the rules in the code, not from casts.
- `tools/upshot.mjs` and each `tools/plans/*.mjs` and `tools/routing/*.mjs` path that a
  reference tells agents to import stay as short files that load `dist/`. A test
  compares each one's exports with the list in the references.
- `plan-format.md` names the new source file as the source of truth.
- The contributor guide says that a change to these tools takes effect from `dist/`
  only after a build, and gives the command to run the source directly. `plans check`
  in CI runs from source and from `dist/`.
- `dist/` is rebuilt.

**Verify** Output is identical, byte for byte, to the previous commit on every plan in
this repository, on the sample repository and on the 2.0 fixture, for text, JSON and
every error case. Selector results match on every routing fixture. The `npx` job passes
with no added packages, and starts no more than 100 ms slower.

### Slice 20: Dashboard library in TypeScript

- **Status:** in progress
- **Merge:** on green
- **Depends on:** Slice 19

Picked for a build from merged Plan PR https://github.com/octadecimal/upshot/pull/244
(cd8c24eb8c93cf4744823daa5807b603e6ad9c14) on 2026-12-19.

**Outcome** No application code is left in JavaScript. Only lifecycle hooks and skill
scripts stay.

The slice covers:

- The registry, observations, snapshot, plan source and history, worktrees, capacity,
  hook settings and T3 code move to `app/server/`, with their tests. The adapter that
  checked their output becomes plain typed calls.
- The hooks import `tools/dashboard/registry.mjs` and `observations.mjs`, and the
  guide names a T3 adapter import. Those paths stay as short files that load `dist/`. A
  disabled hook still loads nothing.
- Remove code that only 3.x used.
- `AGENTS.md` drops the sentence about unconverted files.
- `dist/` is rebuilt.

**Verify** Snapshots of the fixtures match the previous commit. Hook tests pass against
the built files, including the fast exit. The v3.5.0 return test from Slice 17 still
passes. A test fails any `.js`, `.mjs` or `.cjs` file outside the hooks, skill scripts,
short loading files, `dist/`, build settings and fixtures.

## Final steps for the user

These are not slices, and no slice does them:

1. **Publish 4.0.** A release pull request bumps the version and rebuilds `dist/`.
   Publishing needs separate approval. Slices 19 and 20 change nothing members see, so
   the release may come before them.
2. **Turn things on for this PC:** provider readings, starting at login, then phone
   access.
3. **Check what tests cannot.** Pair a real phone through Tailscale and answer a
   question. Sign out of Windows and back in. Compare each provider's reading with the
   provider's own screen. Antigravity needs this most, because its fields are not
   documented.

## Considered and set aside

- **Building at install time.** npm can build a Git package, but it would download
  hundreds of packages onto each member's machine and run their code there.
- **Running TypeScript directly.** Node.js refuses to strip types under
  `node_modules`, which is where pinned `npx` puts Upshot.
- **Rebuilding `dist/` in every slice.** Parallel slices would conflict on files that
  nobody can merge by hand.
- **Provider sign-in tokens** for quota. The providers' terms do not allow it.
- **WebSockets.** Updates go one way. An event stream with ordinary posts is simpler
  and reconnects by itself.
- **A replay log for missed events.** Sending current state again is smaller than
  proving that a replay is complete.
- **Telling phones from the PC by address or header.** Both arrive from loopback, and a
  header rule fails open when it is forgotten. A second listener does not.
- **A sign-in cookie**, also at a name of its own such as `upshot.localhost`. A cookie
  ignores the port, so any program on another port of that name receives it.
- **Keeping PC sign-ins across restarts.** A program that took the port while the server
  was stopped could then use a token it had collected.
- **Minified built files.** They are smaller, but a reviewer or a scan cannot read them.
- **Queuing replies on the phone.** A reply sent hours later could answer a question
  that has moved on.
- **Push notifications, merge approval and start buttons** are not in 4.0.

## Risks

- **Slices merge without hands-on testing.** Built-file journeys, the Gemini reviews
  and the opt-in name until cutover limit what a mistake can reach. The final steps
  list what only a person can check.
- **Claude's `/usage` text can change.** The strict parser then shows "no reading". It
  never shows a wrong number.
- **Tailscale Serve can change what it forwards.** Slice 16 checks the real path each
  time access is turned on, and says what is wrong instead of refusing in silence.
  Pairing a real phone is still a final step.
- **A PC shared with someone untrusted** is only partly protected, as the threat table
  says. A stopped server cannot hold its port.
- **The file limit is close.** The budget leaves about ten files for other work until
  the cutover. A slice that needs more removes some first.
- **The server is one more thing running all day.** Slice 15 reports its memory and
  processor use at rest. Aim for under 150 MB and no measurable load with no page open
  and quota off.
- **Cutover is large.** Most of it is deletion, the views are already in use behind
  `next`, and the upgrade and return tests run against v3.5.0 itself.
- **Antigravity and thread title work is planned too.** Those plans edit skills,
  provider pages and `PRIVACY.md`. Slices 1, 17 and 18 rebase on whatever has merged.
