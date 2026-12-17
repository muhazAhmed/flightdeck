# Flight Deck — features

What exists, what is partial, and what is deliberately not here. Status words: **done** (works end to end),
**partial** (works, with the stated gap), **not built** (nothing exists; listed so nobody assumes it does).

Flight Deck is a console for building and running your own development workflows across the repositories you
import. It used to be a git client with a chat attached; that version's features are gone, not hidden — see
DECISIONS.md, "The rebuild".

---

## Workflows (the landing page)

| Feature | Status | Notes |
|---|---|---|
| List workflows | **done** | A card per workflow: a tile in the trigger's colour, name, description, step count, trigger (word and icon, never colour alone) and last-edited time, most recently edited first. Summaries only; the list never loads whole graphs. |
| Search and filter the list | **done** | Above two or more workflows: a search field matching name and description, a chip per trigger kind with its count (chips for a kind nobody uses are not shown), and a grid/list toggle. All of it is client-side over the summaries already fetched; nothing is persisted, so the page opens unfiltered in the grid. The chips filter on the real trigger — there are no draft or archived states to filter by, because workflows do not have them. |
| Create a workflow | **done** | Name (max 80 characters) and an optional one-line description (max 300). A new workflow has the manual trigger and no steps. |
| Delete a workflow | **done** | Confirms first; removes the file. Reachable from the card's `…` menu and from the editor's `⋮` menu, which returns to the list afterwards. |
| View the stored JSON | **done** | `</>` in the editor header opens the workflow exactly as it sits in `~/.flightdeck/workflows/<uuid>.json`, read-only, with its path and a copy button. Read-only on purpose: the canvas already owns the graph, and two editors of one file is two sources of truth. |
| Stored as one JSON file each | **done** | `~/.flightdeck/workflows/<uuid>.json`, written atomically. A corrupt file is skipped by the list and left on disk, so it costs one workflow and not all of them. Ids are generated server-side. |
| The workflow shape | **done** | `shared/workflows.ts`: trigger (`manual`, `webhook`, `schedule`), steps (`agent`, `http`, `git`, `branch`, `note`) with positions and a free-form `config`, and edges. It is a declaration of the shape, not an implementation of any kind. |
| Node editor (canvas) | **done** | Opening a workflow shows a hand-built canvas (`client/features/workflows/editor/`, no graph library). Pan, ctrl+wheel zoom (0.4 to 2), zoom controls and fit-to-screen, 8px grid snapping, drag nodes. Add steps from a palette: `agent` (Claude), `http`, `git`, `branch` (if/else, outputs `true` and `false`) and `note` (no ports). One trigger node per workflow, kind `manual` by default, which cannot be deleted. Connect by dragging from a node's output port onto another node; a refused connection shows a card saying why. Click a node to edit it in an inspector panel; Delete/Backspace removes the selection, Escape deselects. Undo and redo (Ctrl/Cmd+Z, Shift+Z or Ctrl+Y), 50 deep. Edits autosave 700ms after the last change via `PATCH /api/workflows/:id`. Limits live in `WORKFLOW_LIMITS` (100 steps, 300 edges). |
| Graph validation | **done** | `server/workflowShape.ts` checks trigger, steps and edges before anything is written; a malformed graph is refused with `BAD_GRAPH`. The client enforces the same connection rules (`editor/graph.ts`) and shows warnings on incomplete nodes. |
| Webhook trigger | **done** | The inspector sets a trigger to `webhook` with a path and an optional secret, and shows the URL to POST to (with a copy button), a Generate button for the secret and a ready-to-paste `curl`. There is no enable switch: the URL is live as soon as the path is valid. A path is a bare slug under `/hooks/` (lowercase letters, numbers, dash, underscore and slash, at most 80 characters); a pasted full URL or a leading `/hooks/` is trimmed. An empty path is allowed while a workflow is being written and means nothing listens. See the Runner table for what a delivery does. |
| Schedule trigger | **done** | The inspector sets a trigger to `schedule` with a five-field cron expression, read in local time, and shows the next three times it will fire, computed by the same code the ticker fires on. A malformed expression is refused on save with a sentence naming what could not be read; an empty one is allowed while a workflow is being written. See the Runner table for what the clock does. |
| Name the trigger | **done** | The trigger can be given a name (at most 60 characters, `WORKFLOW_LIMITS.stepName`), shown on the trigger node with its kind above it. Unnamed, the node shows the kind label as before. |

## Runner

| Feature | Status | Notes |
|---|---|---|
| Run a workflow | **done** | A Run button in the editor header starts one run from the trigger. Steps execute one at a time, depth first, in this process. A workflow that is already running answers `BUSY`; there is one run per workflow at a time. |
| Step kinds | **done** | `agent` hands its prompt to exactly one `claude` session and waits for it. `http` makes the request (30 second timeout; a non-2xx status is a failure; the body is kept as output). `git` runs `status`, `diff` or `stage-all` in the project's folder, resolved server-side from a project id, and, only when the workflow is armed (next row), `branch`, `commit`, `push` and `open-pr`. `branch` follows only the side it chose. `note` is skipped. |
| Repository writes, behind a per-workflow switch | **done** | A workflow has `allowPush`, off by default, set in the trigger inspector and saved on its own (`{ allowPush: boolean }`). It is read once when a run starts, so turning it on mid-run does not widen a run already going. Off, the four write operations fail the step with `PUSH_NOT_ALLOWED` and say where the switch is. `branch` is `git switch -C` (so a re-run lands on the same branch), `commit` is `-m` with the step's message (staging is its own step), `push` is `--set-upstream origin` of the named branch or `HEAD`, and `open-pr` is `gh pr create` with the message as the title and anything after the first blank line as the body, the optional branch being the base. A commit with nothing to commit succeeds and says so; a pull request that already exists succeeds and reports its URL. Armed, a workflow can push to any branch including the default one. There is no force-push, no `reset --hard` and no history rewrite, armed or not; `test/gitWrites.test.ts` enforces it. DECISIONS.md, "Workflow outputs vs. the no-push rule". |
| Empty commit | **done** | A `commit` step may set `allowEmpty` (off by default; the field shows in the inspector only when the operation is `commit`), which adds `--allow-empty`. It exists because a deployment triggered by a push needs a commit to push, and when nothing changed an empty one is the only honest way to ask for one. It adds a commit and rewrites nothing. It still needs the workflow armed, like every other write; with it off, a commit with nothing to commit succeeds and says so, as before. |
| Who automated commits are signed as | **done** | Settings holds up to 10 named git identities (label, name, email) and a "Sign automated commits as" choice; the default, "Let git decide", changes nothing. A `commit` step runs `git -c user.name=… -c user.email=… commit`, so **nothing is written to any repository's config or to the global git config**, and commits you make yourself are unaffected. The choice is read once when a run starts, like `allowPush`, so editing it mid-run does not change who a running job commits as. An identity deleted after being chosen resolves to nothing and git decides; the run does not fail. This is the commit author only: **it does not change which GitHub account pushes or opens the pull request**, which is still whoever `gh` is signed in as. It matters because some deployment hosts only build a commit whose author they recognise as a member of the team. DECISIONS.md, "Flight Deck's own commits have their own identity". |
| Project chosen by a template | **done** | An `agent` or `git` step's project may be a template such as `{{ steps.triage.output }}`. It is resolved when the step runs against the stored project list, by id and then by name. It is never joined into a path, so it can only pick a project you have already imported; no match, or a name two projects share, fails the step and says which. |
| Continue a project's chat | **done** | An `agent` step may set `continueProjectChat` (off by default). On, the step reuses one chat per project, id `workflow:<projectId>`, which claims its session id on the first turn and is resumed after, so the agent keeps what it learned about that repository. The chat is a real entry in `state.json` and its messages are in the CLI's transcript, but **the Chat page only lists `@flightdeck`**, so it is not shown there; `GET /api/chats?projectId=<id>` finds it. The conversation grows without bound, and two workflows pointed at one project share it. Off, the step is a throwaway session and writes nothing to the chat list. |
| Templates | **done** | Step text can use `{{ steps.<name>.output }}` (or `.status`) from an earlier step. The name is matched ignoring case and spaces, dashes and underscores. A name that matches nothing fills in as empty text. |
| Run panel | **done** | A 340px panel beside the canvas: per-step status, elapsed time, output (agent text streams in) and, for a failure, the real error detail with a copy button. Nodes on the canvas carry a status mark. |
| Stop | **done** | Stops the run and kills the step in flight. The run is `stopped`; the interrupted step is recorded `skipped`, not failed. |
| Failure ends the run | **done** | A failed step, once its retries (if any) are used up, marks the run `failed` and nothing after it runs. There is no "continue on error". |
| Retries | **done** | Offered on Claude and HTTP steps only, the two that fail for reasons that pass (a rate limit, a service that was restarting). Not on `git`, `branch` or `note`, where a retry only delays the bad news. The inspector's **On failure** select gives 0 to 5 extra attempts, stored as `retries` in the step's config and refused on save outside that range. Waits are 2s, 4s, 6s and so on (2 seconds times the attempt number), and Stop cuts a wait short. A Claude step that failed is started again from its prompt, not resumed. Only the last attempt's output and error are kept; the step records how many attempts it took and the run panel says "N attempts" only when N is above 1. A retry notice is streamed into the step's output while it waits. Verified: a GET against a 404 with `retries` 2 ran 3 attempts in 6.6 seconds and the run then failed. |
| Run history | **done** | Each run is a file under `~/.flightdeck/runs/<workflowId>/`, the last 20 per workflow kept (the oldest by file write time goes first). |
| Run history in the editor | **done** | The panel opens on the run in flight, else the most recent one. Its header has a History button, shown only when there are older runs, that opens a list of them: status mark, how long ago, how it started, duration. Picking one loads it with `GET /api/workflows/:id/runs/:runId`. While you are reading an old run the 3-second watcher does not replace it; a run that actually starts still takes over, because a live run matters more than the one being read. |
| Interrupted runs are recorded | **done** | A run is written to disk when it starts, after every step starts and after every step ends, not only when it finishes. At startup any file still saying `running` is marked `stopped` with the message "Flight Deck stopped while this run was going."; a step still `running` is marked `skipped` with the output "Interrupted.". The run lists the steps that finished and the one it died in. Verified on a run interrupted mid-step. |
| Survives a closed tab | **done** | Watching a run is a subscription. Closing the tab does not stop it; reopening the editor reattaches. Shutting the server down stops every run. |
| Limits | **done** | 20000 characters of output kept per step, 200 steps per run (this is also what ends a cycle), 20 runs kept per workflow (`RUN_LIMITS`). |
| Webhook triggers fire | **done** | `POST /hooks/<path>` starts a run of the workflow that claims the path and answers 202 at once. The server is bound to `127.0.0.1`, so a service on the internet reaches it only through a tunnel you point at the port, and that is when the secret stops being optional. Refused, not queued: a delivery that carries an `Origin` header (403), a path no workflow claims (404), two workflows claiming one path (409), a missing or wrong secret when the workflow has one (401), a workflow that is already running (409 `BUSY`), and any method but POST (405). The body is read as text whatever its content type (1 MiB cap), parsed if it is JSON or form-encoded; GitHub's form `payload=<json>` field is unwrapped. Secret-bearing headers and `?secret=` are stripped before any step can read them. |
| Trigger data in templates | **done** | `{{ trigger.body }}` or `{{ trigger }}` is the raw body; `{{ trigger.ticket.title }}` (or the long `{{ trigger.body.ticket.title }}`) a field of the parsed body; `{{ trigger.tags.0 }}` an array element; `{{ trigger.headers.x-event }}` and `{{ trigger.query.name }}`. Unknown paths fill in empty, like unknown step names. A manual run has no payload, so every trigger template is empty. |
| Webhook runs in the editor | **done** | A run records `startedBy` (older run files have none) and, for a webhook, `triggerBody` (truncated to `RUN_LIMITS.output`). The run panel says "from a webhook" and has a collapsible Payload block. An open editor checks `GET /api/workflows/:id/runs` every 3 seconds, attaches to a run it did not start and opens the run panel by itself for a webhook run. |
| Schedule triggers fire | **done** | One timer in the server process, re-armed from the clock each minute, checks every workflow with a schedule trigger and starts a run through the same code the Run button uses. Syntax (`shared/cron.ts`, hand-written): `*`, numbers, ranges, steps after a slash, comma lists, and three-letter month and day names; Sunday is 0 or 7. When both day-of-month and day-of-week are restricted, a day matches if either does, as in every other cron. Not supported: `@daily`-style macros, `L`, `W`, `#`, a seconds field. A minute fires a workflow at most once. A workflow that is already running is skipped for that minute and the skip is logged, not queued. A malformed expression is ignored by the timer rather than logged every minute. The timer starts after the server is listening and stops on shutdown. |
| Schedule runs in the editor | **done** | A run records `startedBy: 'schedule'`; the run panel says "on a schedule", and an open editor opens the panel for a scheduled run it did not start, the same way as for a webhook. |
| Catch-up for missed minutes | **not built** | Local time only, and only while Flight Deck is running. A minute that passes while it is closed or the machine is asleep is skipped, never replayed. There is no timezone setting. |
| Schedule queue and run retries | **not built** | A skipped minute is not held for later, and a failed scheduled run is not run again. (Per-step retries exist; see the Runner table.) |
| Delivery queue | **not built** | A delivery that arrives while the workflow is running is refused, never held. A sender that retries gets through once the run ends. |
| Webhook delivery log | **not built** | Only the runs a delivery started are kept; a refused delivery leaves no record. |
| Parallel steps | **not built** | One step at a time. A node with two outgoing edges runs them one after the other. |
| Resume after a server restart | **not built** | A run in flight when the server dies is not resumed. It held a live `claude` process, which died with the server. What happens instead: the next start marks it `stopped` and says so (see "Interrupted runs are recorded"), and a step that was mid-flight may have changed the repository, so check it before running again. |

## Projects

| Feature | Status | Notes |
|---|---|---|
| Import a repository by folder | **done** | A folder browser that marks which directories are git repositories and opens where you last browsed (your home directory on a fresh install). Rejects a non-repository, a relative path, a missing folder and a duplicate, each with its own reason. |
| Remove a project | **done** | Confirms first. Never touches the folder on disk; also drops that project's chats. |
| Rename a project, change its default permission mode | **partial** | `PATCH /api/projects/:id` accepts both. No page calls it. |
| Nested repositories as separate projects | **done** | `acme/web/storefront` and `acme-server` are two projects. No special casing. |

Projects are not browsed or inspected in the UI. They exist so workflows have something to act on.

## Chat

| Feature | Status | Notes |
|---|---|---|
| One chat, working directory = Flight Deck's own install | **done** | The reserved project id `@flightdeck` is resolved server-side to the install's directory. There is no project picker and no per-project chat. The newest chat for that id is reopened; a new one can be started. |
| Streaming transcript | **done** | Prose streams inline (batched on `requestAnimationFrame`); every tool call is a collapsible card; Markdown is rendered. |
| History replay after a reload | **done** | Read from Claude Code's own transcript file; Flight Deck stores no messages. |
| Build a workflow by asking | **done** | Every turn is given Flight Deck's own MCP tools (`POST /mcp`, API.md section 3): list projects and workflows, read one, create one, and replace a graph. A chat can draft and edit workflows. It **cannot run, delete or arm one**, and it **cannot touch an armed one at all** — `set_workflow_graph` refuses until the owner turns "Repository writes" off in the editor. A rejected graph leaves the stored one unchanged. The Workflows page does not poll, so reload it to see the result. |
| Stop a running turn | **done** | Aborts the `claude` process (SIGTERM, then SIGKILL after 2 s). Closing the tab also aborts it. |
| Permission mode, model, turn cap | **partial** | A chat has a permission mode and an optional model; new chats take them from Settings (`acceptEdits`, CLI default model, no turn cap). **The chat page has no picker for either**; the routes accept them. |
| Sub-chats (`parentChatId`) | **partial** | Stored and honoured on delete; nothing creates one. |
| Chat against an imported project | **not built** | The routes would accept it; the UI only uses `@flightdeck`. |

## Terminal

| Feature | Status | Notes |
|---|---|---|
| One universal shell | **done** | Starts in your home directory, keyed `'universal'` server-side. |
| Survives leaving the page | **done** | Closing the socket detaches; the shell keeps running, and the last 512 KB of output is replayed when you come back. Dies with the server or an explicit Stop. |
| Shell profiles detected per machine | **done** | PowerShell, cmd, Git Bash, WSL, bash, zsh, whatever is present. `FLIGHTDECK_SHELL` overrides. |
| One-time codes out of the terminal | **done** | A device-code login prints a code and waits, and a terminal is where you cannot casually copy from. The code is read out of the output and offered as a banner (copy, or copy and press Enter). Replayed output never triggers it. |
| Font size, cursor blink | **done** | Applied to the live terminal, never by recreating it (that would kill the shell). |

## Settings

Sections: **General**, **Assistant**, **GitHub**, **Git identity**, **Terminal**, **Updates**. Nothing else.

| Section | What it holds |
|---|---|
| General | Theme (light by default, dark), accent (violet by default; seven choices), density (comfortable / compact). Also a source-control confirmation level and "reopen last project" — see "Leftovers" below. |
| Assistant | Default model for new chats, default permission mode for newly imported projects, turn cap. |
| GitHub | The `gh` connection and the card that takes a token. |
| Git identity | Add and delete identities (deleting confirms first) and pick which one signs Flight Deck's automated commits, or "Let git decide". See the Runner table. |
| Terminal | Shell profile, font size, cursor blink, scrollback. |
| Updates | Whether this install is behind its remote, what is incoming, a fast-forward-only apply, and the switch for checking at all. |

## Shell and housekeeping

| Feature | Status | Notes |
|---|---|---|
| Sidebar with five pages, collapsible | **done** | Workflows, Projects, Chat, Terminal, Settings, grouped as Build and Work with Settings below a hairline. Collapses to a 64px icon rail. Carries the product mark, drawn in `currentColor` so it follows the accent. |
| Keyboard shortcuts for the pages | **done** | Alt+1…5 (⌥1…5 on a Mac) switch pages; the hint appears on a row when you hover it. Not bound to Cmd/Ctrl+digit, which the browser owns. A text field keeps its keys; the terminal does not, so you can always leave it. |
| GitHub sign-in status in the sidebar | **done** | Shows the `gh` account or "Not signed in"; click goes to Settings. |
| Sign in to GitHub by pasting a token | done | Settings → GitHub shows the connection and, when it is missing or signed out, the card that takes a token. The token goes straight to `gh auth login --with-token`; Flight Deck never stores it. |
| Update check and fast-forward | **done** | Asks git against `origin`, not GitHub. Refuses on a dirty tree, a divergence or no upstream; never merges, resets or discards. |
| Real errors | **done** | Failures show the actual stderr with a copy button. |
| Launcher | **done** | `npm run shortcut` writes a desktop launcher for this checkout. |
| Keyboard shortcuts | **not built** | `useHotkey` exists in `client/hooks/`; nothing uses it yet. |

## Leftovers (code that outlived its feature)

These are in the code and the settings contract and do nothing meaningful now. They are listed so nobody
mistakes them for working features:

- `AppState.identities`, and whatever an older `state.json` still holds (`layout`, `tasks`, `lastRateLimit`,
  the removed settings keys): read and ignored, never written again. The settings that outlived their
  features — `confirmLevel`, `commitSignoff`, `draftModel`, `restoreLastProject`, `lastProjectId` — are gone
  from the contract and from the UI.
- `simple-git` in `package.json`: nothing imports it.
- `GET /api/user` (global git name and email): the route exists, nothing in the client calls it.

## Explicitly not in this tool

Recorded so we don't drift back into it:

- **No git client.** No changes panel, diff viewer, staging, commit box, branch switcher, history, stash,
  remote operations, or PR review. Use a terminal or your editor. The agent itself never commits or pushes; a
  workflow's `git` step can, but only when that workflow has `allowPush` turned on.
- **No per-project workspaces or cross-project dashboard.**
- **No usage or cost accounting.**
- **No agent routing of our own.** Flight Deck runs no orchestrator process and passes no messages between
  agents. One `claude` session per task.
- **No worktrees or per-agent branches.** The working tree is the sandbox.
- **No remote runs, and scheduled ones only while it is open.** A run starts from the Run button, from a webhook
  delivered to this machine, or from a schedule trigger's timer in this process (DECISIONS.md, "Schedule
  triggers"). Nothing fires while Flight Deck is closed, and nothing is caught up afterwards. There is no remote
  access; a webhook from the internet needs a tunnel you set up yourself.
- **No database behind workflows.**
- **No remote access, tunnel, or phone control.** `localhost` only. Flight Deck does not open a tunnel for
  webhooks; if you point one at the port, set the trigger's secret.
- **No auth, no multi-user, no deploy.** One machine, one person.
