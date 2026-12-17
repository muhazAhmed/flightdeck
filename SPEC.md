# Flight Deck

A local, single-user console for building and running your own development workflows across the
repositories you import. One window, one sidebar, five pages.

Not deployed. Not multi-user. No auth. Runs on `localhost` on one machine.

**Status, plainly:** the app shell, project import, a Claude chat, a universal terminal and settings are
built. A workflow is a graph stored as a JSON file, and the Workflows page can list, create and delete
them, and opening one shows a node editor (a canvas) that edits and autosaves the graph. **The runner is
built:** a Run button executes a workflow, one step at a time, and the run is kept as a file. Three things start
a run: that button, a webhook delivery (a webhook trigger fires when something POSTs to `/hooks/<path>`), and a
schedule trigger (a timer in the server process fires a cron expression, in local time, while Flight Deck is
running). Missed minutes are not caught up, steps do not run in parallel, and a run is not resumed after a server
restart: it is recorded as interrupted instead.

---

## Why this exists

The author works across ~20 repositories and a handful of outside systems (an admin portal, a ticket
tracker, GitHub). The repeated cost is not the editing, it is the same multi-step routine done by hand
every time: take a ticket, change a repo, check it, report back. Flight Deck is where that routine is
meant to be drawn once and run on demand, against the repos you have imported.

An earlier version of this tool was a git client with a chat attached (changes panel, diff viewer, commit
box, PR review, usage and a cross-project deck). It was rebuilt around workflows and those views were
removed; the reasoning is in DECISIONS.md, "The rebuild".

**Explicit non-goals:** replacing VS Code, being a git client, being a hosted service.

---

## Why there is a server at all

One app, two halves:

- **Browser half** — React. Renders everything.
- **Node half** — Fastify. Does what a browser cannot: spawn `claude`, open a PTY, read and write
  `~/.flightdeck/`, browse folders for the project picker, run `git`/`gh` for short reads.

No database, no deploy target, no port to expose. In dev it is two processes (Vite on `:5173`, Fastify on
`:5174`); in production Fastify serves the built `dist/` itself, so running Flight Deck is one command
(`npm run build && npm start`) and a `localhost` tab. The server listens on `127.0.0.1` only.

---

## Decisions (locked)

| Decision | Choice | Why |
|---|---|---|
| Stack | **Vite + React 19 + Fastify**, one repo | The terminal needs WebSockets, which a framework route handler cannot do without a custom server. Nothing here benefits from SSR. |
| Pages | **Workflows, Projects, Chat, Terminal, Settings** | One `view` field in a Zustand store, not a router: the pages are mutually exclusive and there are no deep links to preserve. |
| Project discovery | **Manual import** | You add each repo by folder. Nothing appears unasked. The picker reopens where you last browsed and falls back to your home directory; no projects root is assumed. |
| Agent transport | **`claude` CLI, headless** | Runs on the existing Claude subscription (OAuth) — no API key. |
| Chat | **One chat, bound to Flight Deck's own repo** | See "Chat" below. |
| Terminal | **One universal shell, in the home directory** | See "Terminal" below. |
| Workflow storage | **One JSON file per workflow** | See DECISIONS.md, "The rebuild". |
| Default permission mode | **`acceptEdits`** | Edits apply without prompting; bash still asks. |
| Commits | **Never by the agent** | The agent edits a working tree; a human commits. |

---

## The safety model (one rule)

The agent edits the working tree. **It never commits, never pushes, never switches branches.**

That rule is why there are no worktrees, no `agent/*` branches, no per-agent `npm ci`. The working tree is the
sandbox, `git diff` (run by you, in the Terminal) is the audit log, `git restore` is the undo.

- `bypassPermissions` stays a deliberate per-chat choice, never a default.
- The terminal is *yours*. The agent never gets a PTY — it runs commands through its own Bash tool.
  Nothing agent-reachable touches `server/pty.ts`.
- No `push` and no `reset --hard` route exists. The only fast-forward is the self-update of Flight Deck's
  own install (`server/update.ts`, `--ff-only`, refuses on a dirty tree or divergence).
- **Open question:** a workflow whose last steps are "push to GitHub and update the ticket" conflicts with
  this rule. It is unresolved, and the rule has not been relaxed. See DECISIONS.md, "Workflow outputs vs.
  the no-push rule".

---

## Architecture

```
browser (React, Vite)
   |  SSE          (chat stream)
   |  WebSocket    (terminal bytes: /ws/terminal)
   |  fetch        (everything else, /api/*)
   v
Fastify (Node, 127.0.0.1)
   |-- spawn: claude -p --output-format stream-json   (server/agent.ts, cwd = the chat's project)
   |-- node-pty: one shell, key 'universal'           (server/pty.ts, cwd = home directory)
   |-- spawn: git / gh for short reads                (server/git-exec.ts, server/tools.ts, server/update.ts)
   +-- fs: ~/.flightdeck/state.json, ~/.flightdeck/workflows/*.json
```

### The five pages

- **Workflows** (landing page). Lists workflows (name, description, step count, trigger, last edited), creates
  them (`NewWorkflowDialog`) and deletes them. Opening one (the store's `selectedWorkflowId`) shows the node
  editor in `client/features/workflows/editor/`, a canvas built by hand with no graph library:
  `WorkflowEditor` (page), `Canvas` (pan, zoom, drag, connect), `StepNode` / `TriggerNode`, `EdgeLayer`,
  `Inspector`, `StepPalette`, `fields`. Two modules are pure and tested: `geometry.ts` (coordinate spaces, zoom,
  bezier edge paths, fit) and `graph.ts` (graph edits, connection rules, warnings). `useWorkflowEditor` loads the
  workflow, keeps 50 undo steps and autosaves through `PATCH` 700ms after the last edit.
- **Projects.** Import a local git repository from a folder browser, or remove one (removal also drops that
  project's chats and never touches the folder). The server also has a rename / default-permission-mode PATCH
  that no page uses. These are what workflows are meant to act on.
- **Chat.** One Claude session; see below.
- **Terminal.** One shell; see below.
- **Settings.** General (theme, accent, density), Assistant (default model, permission mode for new projects,
  turn cap), Terminal (shell profile, font size, cursor, scrollback), Updates.

The sidebar also shows whether `gh` is signed in (`GET /api/tools`), because workflows that touch GitHub
will depend on it. That is a fact about the machine, so it sits in the frame rather than on a page.

### Chat

One chat page whose working directory is Flight Deck's own install. The client asks for the reserved project
id `@flightdeck` (`SELF_PROJECT_ID`); the server resolves it in `resolveProject` (`server/state.ts`) to
`appRoot()` and never stores it, because the install can move and a stored path would go stale. The `@`
cannot occur in an id derived from a folder name, so it cannot collide with an imported project.

The purpose is to talk to Claude about Flight Deck itself (and to have it edit this repo). Chats are still
ordinary records in `state.json` with a `projectId`, so the server route accepts any imported project's id;
the UI only ever uses the reserved one.

### Terminal

One shell, started in the user's home directory (`homeDir()` in `server/platform.ts`), keyed `'universal'`
in `server/pty.ts`. A closing socket **detaches** and does not kill: leave the page, reload, and the shell
carries on, with its last 512 KB of output replayed on reattach (flagged `replay` so the client does not act
on old prompts; the xterm scrollback is a separate 5000 lines). It dies with the server or an explicit Stop. Shell profiles are detected per machine
(`server/shells.ts`), not configured.

### Agent transport — verified against Claude Code 2.1.233

```bash
claude -p \
  --output-format stream-json \
  --input-format stream-json \
  --include-partial-messages \
  --verbose \
  --session-id <uuid> \
  --permission-mode acceptEdits
```

- `cwd` of the spawned process **is** the project. That is the whole "project scoping".
- The prompt goes to stdin as a JSON message. The first turn claims the session id with `--session-id`;
  every later turn re-enters with `--resume <sessionId>`.
- Emits JSON lines (text chunks, tool calls, tool results), translated server-side by `server/stream.ts` and
  forwarded over SSE.
- `--model` is passed only when a chat pins one; `--max-turns` only when the setting is above 0.
- **Do not use `--bare`** — its own docs state OAuth is never read and an API key is required.

Every `claude` invocation stays inside `server/agent.ts`.

### History replay

Reopening a chat shows its past messages. Flight Deck stores no message history of its own: Claude Code
persists transcripts under `~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl`, and `server/transcript.ts`
replays them into the same UI events the live stream produces. The encoded directory name replaces **every**
non-alphanumeric character with a dash (`C:\repos\my_app` becomes `C--repos-my-app`); `platform.ts` has the
function and a case-insensitive fallback scan.

### State

`~/.flightdeck/state.json` — one file, written atomically (temp file + rename). A corrupt file is moved
aside as `state.corrupt-<n>.json` rather than overwritten.

```jsonc
{
  "version": 2,                  // bumped by a migration; 2 is the light-first rebuild
  "lastBrowsedDir": null,        // where the folder picker reopens
  "projects": [
    { "id": "api-server", "name": "API server", "path": "C:\\repos\\api-server",
      "addedAt": "2026-08-18T00:00:00Z", "defaultPermissionMode": "acceptEdits" }
  ],
  "chats": [
    { "id": "...", "projectId": "@flightdeck", "parentChatId": null, "title": "Flight Deck",
      "sessionId": "7f3a...", "permissionMode": "acceptEdits", "model": "claude-opus-5",
      "createdAt": "...", "lastMessageAt": "..." }
  ],
  "settings": { /* see shared/types.ts, Settings */ }
}
```

`~/.flightdeck/workflows/<uuid>.json` — one file per workflow, written the same way. Shape in
`shared/workflows.ts`: `id`, `name`, `description`, `version`, a `trigger`, `steps`, `edges`, timestamps.

```json
{
  "id": "<uuid>", "name": "...", "description": "...", "version": 1,
  "trigger": { "kind": "manual", "config": {}, "position": { "x": 0, "y": 0 } },
  "steps": [ { "id": "...", "kind": "agent", "name": "...", "position": { "x": 0, "y": 0 }, "config": {} } ],
  "edges": [ { "id": "...", "from": "trigger", "to": "<step id>", "branchLabel": "true" } ],
  "createdAt": "...", "updatedAt": "..."
}
```

The trigger (`manual` | `webhook` | `schedule`) is stored beside `steps` and not in it, because every graph has
exactly one and it cannot be deleted, but it has a position like any node. Step kinds are `agent` | `http` |
`git` | `branch` | `note`, each with a position and a `config` for its kind. An edge's `from` is a step id or
`trigger`; `branchLabel` (`true` | `false`) appears only on edges leaving a `branch`. The server validates the
graph on every `PATCH` (`server/workflowShape.ts`, error `BAD_GRAPH`). These shapes are what the editor writes
and the runner reads. A trigger may carry an optional `name`. A new workflow starts with the manual trigger and no steps. See API.md for the routes.

### Runs

`~/.flightdeck/runs/<workflowId>/<runId>.json` — one file per run, written the same atomic way, the last 20 per
workflow kept, the oldest by file write time deleted. Shape in `shared/runs.ts` (`RUN_VERSION = 1`):

```json
{
  "id": "<uuid>", "workflowId": "<uuid>", "workflowName": "...", "version": 1,
  "status": "succeeded", "startedAt": "...", "endedAt": "...",
  "startedBy": "webhook", "triggerBody": "{\"ticket\":{\"title\":\"...\"}}",
  "steps": [
    { "stepId": "...", "name": "...", "kind": "agent", "status": "succeeded",
      "startedAt": "...", "endedAt": "...", "output": "...", "branchTaken": "true", "attempts": 2 }
  ]
}
```

A step's name and the workflow's name are copied in when the run starts, so a finished run still reads
sensibly after either is edited or deleted. Output is truncated to 20000 characters a step. `startedBy`
(`manual` | `webhook` | `schedule`) is optional: a run file written before webhooks existed has none, and a
missing one means somebody pressed Run. `triggerBody` is the webhook body as delivered, truncated to the same
limit, and is absent on a manual run.

Two server modules do the work. `server/runLogic.ts` is pure: `fillTemplate` (`{{ steps.<name>.output }}` and
`.status`; names are matched with case and spaces, dashes and underscores ignored; an unknown name fills in as
empty text; `{{ trigger... }}` reads the delivery, see Webhooks below), `evaluateBranch` and `compare`, `nextStepIds` and `startStepIds` (which edges to follow), and
`resolvePath` / `normaliseKey`. `server/workflowRun.ts` is the executor and the in-memory registry of live
runs. It walks the graph from the trigger depth first, one step at a time, and follows only the side of a branch
that was chosen. A `note` is `skipped`. A failed step ends the run as `failed`. A person can stop a run
(`stopped`); the step killed by that is recorded `skipped`, not `failed`. A graph may contain a cycle, and the
200-step cap is what stops it.

- `agent` hands the prompt to one `claude` session through `server/agent.ts` and waits. It is not a
  scheduler or an orchestrator.
- `http` uses `fetch` with a 30 second timeout; a non-2xx response is a failure and the body is the output.
- `git` runs `status`, `diff` or `stage-all` through `server/git-exec.ts`, in a folder resolved from a project
  id on the server. It never commits, pushes or switches branches (CLAUDE.md rule 6).
- `branch` compares two values and picks `true` or `false`.

**Retries.** `runWithRetries` wraps `runStep`. `retriesFor` reads `config.retries` for `agent` and `http` steps only,
and clamps it to 0..`RUN_LIMITS.retries` (5) whatever the file says; every other kind gets 0. After a failure it emits
a notice as `step-output`, waits `RUN_LIMITS.retryDelayMs` times the attempt number through `sleepUnlessStopped` (which
polls every 100 ms, so Stop ends the wait and the retrying), then runs the step again. Only the last attempt's outcome
is recorded, and `RunStep.attempts` is set when there was more than one try. A step stopped by the user is recorded
`skipped` as before. `WORKFLOW_LIMITS.retries` bounds the field on save (`stepsProblem` in `server/workflowShape.ts`).

**Persistence points.** `persist` writes the whole run file and then prunes. It is called when the run starts
(`startRun`), when each step starts, when each step ends and in `finish`. Prune sorts by file write time, because a
run id is a uuid and sorting by name deleted runs in a random order, the newest included. `listRuns` reads the files
and lets a run in `live` replace its own file's copy, since both can exist at once.

**Recovery at startup.** `server/index.ts` calls `recoverInterrupted` before `app.listen`. It scans every run file,
and for one still `running` sets the run `stopped` with an explanatory `error`, and any step still `running`
`skipped` with the output "Interrupted.". It resumes nothing: the run held a live `claude` process that died with the
server.

The run stream is a subscription: a closed tab does not abort the run, unlike the chat stream. Server shutdown
stops every run. Routes are in `server/routes/runs.ts`; see API.md.

### Webhooks

`server/routes/hooks.ts` is the tenth route group and the only one meant for a caller that is not the Flight Deck
page. `POST /hooks/<path>` finds the one workflow whose webhook trigger claims the path
(`normaliseHookPath` in `shared/workflows.ts` is the single definition of a valid path, used by the server to
match and by the editor to show the URL) and calls `startRun` with `{kind: 'webhook', payload}`. The route
refuses before anything runs: any request with an `Origin` header, an unknown or ambiguous path, a missing secret
when the workflow has one (compared with `timingSafeEqual`), and a workflow that is already running. Nothing is
queued. The server stays bound to `127.0.0.1`; the Vite dev server proxies `/hooks` to port 5174 so the URL the
editor shows works in development.

**Content types.** The route plugin removes Fastify's content type parsers and installs one catch-all that reads
the body as a string (1 MiB). Parsers are encapsulated per plugin, so this affects `/hooks/*` and nothing else.
The text is parsed afterwards if the content type says JSON or form-encoded, or the body starts with `{` or `[`;
for a form, a `payload` field holding JSON (GitHub's format) is unwrapped. A body that is neither stays available
only as raw text.

**Where trigger data enters.** The route builds a `TriggerPayload` (`body`, `json`, `headers`, `query`;
`server/runLogic.ts`) with `x-flight-deck-secret`, `authorization`, `cookie`, `proxy-authorization` and `?secret=`
removed, and it becomes `RunContext.trigger`. `resolveTrigger` reads it for `{{ trigger... }}`: no path or `body`
is the raw body, `headers.<name>` and `query.<name>` read those maps, and any other first part is a field of the
parsed body (a numeric part indexes an array). Anything unknown is empty text. A manual run has no payload.

An open editor learns about a run it did not start by polling `GET /api/workflows/:id/runs` every 3 seconds
(`useWorkflowRun.ts`), then following the run stream as for any other run.

### Schedules

`server/schedule.ts` is one `setTimeout`, re-armed from the clock after every tick (not a 60 second interval, so a
slow tick or a sleeping machine cannot walk the fire time off the top of the minute). Each tick, shortly after the
turn of the minute, it lists every workflow, takes those whose trigger is `schedule`, and for each whose cron
expression matches the current local minute calls `startRun(workflow, {kind: 'schedule'})`, the function the Run
button's route calls. `tick(now)` takes the time as an argument so the decision can be tested at any time of day.
A per-workflow record of the last minute fired stops a tick that lands twice from starting two runs. A workflow
already running answers `BUSY` from `startRun`; the minute is skipped and the skip is logged. It is not queued.
An expression that does not parse is skipped silently, because the editor already says so under the field and
saving one is refused (`triggerProblem` in `server/workflowShape.ts`; an empty expression is allowed). The timer
is started in `server/index.ts` only after `app.listen`, so a run cannot begin before the page it belongs to can
be opened, and is stopped on shutdown before the runs are.

`shared/cron.ts` holds the grammar and is shared, not server-only, because the editor shows the next fire times
with the same code the timer fires on. `parseCron` returns `{fields}` or `{problem}`; `cronMatches(fields, date)`
decides one minute; `nextCronTimes(fields, after, count)` walks forward skipping whole days that cannot match and
gives up after a year, so `0 0 30 2 *` yields nothing. All of it is local time. There is no catch-up: a minute
that passes while the server is down or the machine is asleep is skipped. A run started this way carries
`startedBy: 'schedule'`.

---

## API surface

Ten route groups, registered in `server/index.ts` and nothing else: **projects** (with `/api/fs/browse`),
**workflows**, **runs**, **hooks** (`/hooks/*`, for outside callers), **chats**, **settings**, **tools**,
**update**, **terminal**, **user**. Contracts are in
[API.md](./API.md).

---

## Risks and things to get right

- **Streaming render cost.** Never `setState` per chunk; accumulate in a ref and flush on
  `requestAnimationFrame`.
- **Orphaned processes.** An agent or shell left running after the server dies keeps working with nobody
  watching. `index.ts` disposes the shell and aborts agents on SIGINT/SIGTERM; closing a chat's stream aborts
  its run.
- **Windows spawning.** argv arrays only; `node-pty` needs a native build; shell detection is per machine.
- **The CLI's surface drifts.** Re-capture `docs/stream-sample.jsonl` when the CLI version changes.
- **Workflow shape churn.** `WORKFLOW_VERSION` exists so a reader can tell a file written before the shape
  changed. Nothing migrates yet, because only the list page, the editor and the runner read these files. A run
  stores `RUN_VERSION` for the same reason.
- **A run with nobody watching.** It carries on when the tab closes (that is the point), so a long agent step
  keeps spending after you leave. Stop it from the run panel; shutdown stops every run.

## Not built (and not promised)

- Catch-up or backfill for schedules missed while Flight Deck was closed, a queue for schedules or deliveries
  that arrive mid-run, a timezone setting (local time only), cron macros and a seconds field, parallel steps,
  "continue on error", resuming a run after a server restart (an interrupted run is recorded, not resumed), and a log
  of webhook deliveries.
- Anything that makes a workflow's outputs reach GitHub or a ticket tracker (see the open question above).
