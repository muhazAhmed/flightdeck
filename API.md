# Flight Deck — API contracts

Two protocols matter: the **agent stream** (what `claude` emits and how it reaches the
browser) and the **HTTP/WS routes**. The route list is exactly what `server/index.ts` registers: projects,
workflows, runs, hooks, mcp, chats, settings, tools, update, terminal, user. Everything about the agent stream below was
captured from a real run against Claude Code 2.1.233 — see
[`docs/stream-sample.jsonl`](./docs/stream-sample.jsonl).

---

## 1. The agent stream

### Invocation

```ts
spawn('claude', [
  '-p',
  '--output-format', 'stream-json',
  '--input-format',  'stream-json',
  '--include-partial-messages',
  '--verbose',                      // required for stream-json to emit fully
  '--session-id', chat.sessionId,   // must be a valid UUID
  '--permission-mode', chat.permissionMode,
], { cwd: project.path })
```

Resume an existing conversation with `--resume <sessionId>` instead of `--session-id`.
`--fork-session` resumes into a *new* session id — that is how "branch this chat" would
work if we ever add it.

Output is NDJSON on stdout: one JSON object per line. Never assume a line is complete
before a `\n` — buffer partial lines.

### Event families (verified)

| `type` | Meaning | Key fields |
|---|---|---|
| `system` / `init` | session handshake, first line | `cwd`, `session_id`, `model`, `permissionMode`, `tools[]`, `slash_commands[]`, `skills`, `claude_code_version` |
| `system` / `status` | coarse lifecycle | `status` (e.g. `requesting`) |
| `system` / `hook_started`, `hook_response` | user hooks firing | `hook_name`, `output`, `stdout`, `stderr`, `exit_code`, `outcome` |
| `stream_event` | raw Anthropic streaming events, wrapped | `event`, `parent_tool_use_id`, `ttft_ms` |
| `assistant` | one complete assistant message per turn | `message.content[]`, `request_id` |
| `user` | tool results being fed back | `message.content[]` (`tool_result` blocks), `tool_use_result` |
| `rate_limit_event` | quota state | `rate_limit_info.{status, resetsAt, rateLimitType, overageStatus}` |
| `result` / `success` \| error subtypes | terminal summary, last line | `is_error`, `result`, `num_turns`, `duration_ms`, `total_cost_usd`, `usage`, `permission_denials[]`, `stop_reason` |

Inside `stream_event`, `event.type` is the standard Anthropic set:

- `message_start` — new assistant message; carries `message.model`, `usage`
- `content_block_start` — `content_block` is `{type:"text"}` or
  `{type:"tool_use", id, name, input:{}}`
- `content_block_delta` — `delta` is `{type:"text_delta", text}` for prose or
  `{type:"input_json_delta", partial_json}` while a tool's arguments stream in
- `content_block_stop`, `message_delta` (`stop_reason`, `usage`), `message_stop`

`parent_tool_use_id` is non-null when the output comes from a subagent — use it to nest
or hide, never to drop silently.

### Mapping to UI events (SSE)

The server translates the above into a small, stable event set. The browser must never
see raw `stream_event` objects — keeping the translation server-side means a CLI format
change touches one file.

| SSE event | Payload | Rendered as |
|---|---|---|
| `session` | `{sessionId, model, cwd, permissionMode, tools}` | chat header |
| `text` | `{delta}` | streamed prose (batched — see below) |
| `tool_start` | `{id, name, input}` | new collapsed tool card |
| `tool_input_delta` | `{id, partialJson}` | optional: "…" on the card while args stream |
| `tool_result` | `{id, content, isError}` | card body: diff, stdout, or error state |
| `turn_end` | `{stopReason, usage}` | thinking indicator off |
| `rate_limit` | `{status, resetsAt, rateLimitType}` | quota chip in the status bar |
| `done` | `{isError, result, numTurns, durationMs, costUsd, denials}` | run summary line |
| `error` | `{message, stderr}` | danger banner + toast, stderr verbatim |
| `agent_start` | `{id, agentId, role, description, prompt}` | a delegated agent's lane (the client does not render these today) |
| `agent_progress` | `{id, description, toolUses, totalTokens}` | the lane's current line (not rendered today) |
| `agent_end` | `{id, status, summary}` | the lane's report (not rendered today) |
| `denied` | `{toolName, message, agentId}` | a blocker (not rendered today) |

The last four come from `system` records the CLI emits when a session delegates — `task_started`,
`task_progress`, `task_notification` and `permission_denied` — verified against a real delegated run on
Claude Code 2.1.287. `id` is the `tool_use_id` of the lead's `Agent` call, which is also the
`parentToolUseId` on every tool call the specialist makes. A session that delegates emits **several**
`done` events, one each time the lead is woken; only the process exiting ends a run.

**Text batching contract:** the server may coalesce consecutive `text_delta`s into one
`text` event (~50ms window). The client additionally buffers into a
`requestAnimationFrame` flush. Both layers matter — one keeps the wire quiet, the other
keeps React sane.

### Tool card content, per tool

`tool_result.content` is a string. Render by `name`:

| Tool | Card shows |
|---|---|
| `Edit`, `Write`, `NotebookEdit` | file path + the diff for that file (from `git diff -- <path>`, not from the tool text) |
| `Read` | path + line range, collapsed by default |
| `Bash` | the command as a mono one-liner, stdout/stderr in a scrollable pre |
| `Glob`, `Grep` | pattern + match count, list on expand |
| `Task` | subagent label; nest its events by `parent_tool_use_id` |
| anything else | name + pretty-printed JSON input, raw text result |

### Permission modes — what actually works headless

`--permission-mode` accepts `acceptEdits`, `auto`, `bypassPermissions`, `manual`,
`dontAsk`, `plan`.

**Important:** this CLI version exposes no `--permission-prompt-tool`, so there is no
documented channel to answer an interactive approval from our UI in `-p` mode. Treat
`manual` as unavailable in v1 rather than shipping a dropdown option that hangs.

Supported in v1: **`acceptEdits`** (default), **`plan`** (read-only — good for "what
would you change?"), **`bypassPermissions`** (explicit opt-in, warn banner while active).

If real in-UI approval cards become a requirement, that is the reason to revisit the
**Claude Agent SDK**, which exposes a `canUseTool` callback for exactly this — and at
that point verify whether it authenticates with the subscription or bills by API key.

### Cost and usage

`result.total_cost_usd` is present per run (the sample run reported `0.457`). On a
subscription you are **not** billed that amount — it is the notional API-equivalent
cost. Useful as a *relative* signal ("this chat is expensive") and for a run summary;
never present it as money charged.

`rate_limit_event` is the honest quota signal: `rateLimitType` (e.g. `five_hour`),
`status`, and `resetsAt` (unix seconds). Surface it — knowing a five-hour window resets
at 14:30 is exactly what you want before starting a big task.

---

## 2. HTTP routes

All JSON except the chat stream (SSE) and the terminal (WebSocket). All errors follow one shape so the client
has a single error path. `detail` is the raw stderr or the OS error, verbatim, never paraphrased; `code` is a
short machine-readable string when one is useful:

```jsonc
{ "error": { "message": "human sentence", "detail": "raw stderr, verbatim", "code": "NOT_A_REPO" } }
```

One route does not follow it: `POST /api/tools/gh/login` returns `{message, detail, code}` at the top level
with a 400. `client/lib/http.ts` only reads `body.error`, so a refused token reaches the user as the bare status
line rather than gh's words — a mismatch between server and client, recorded here so it gets fixed rather than
copied. Built with `badRequest` / `notFound` /
`serverError` in `server/errors.ts`.

Paths never come from the client except in one place: `POST /api/projects` takes the folder you picked and
`GET /api/fs/browse` takes the directory you are browsing. Everything that spawns anything resolves its working
directory server-side from a project id, a chat id, or a constant.

### Projects

`GET /api/projects` -> `Project[]`
`GET /api/fs/browse?dir=` -> `{dir, parent, entries: [{name, path, isDir, isRepo}]}` (hidden folders omitted;
remembers the last directory in `state.lastBrowsedDir`; with no `dir`, reopens there or at the home directory)
`POST /api/projects` `{path, name?}` -> `Project`
`PATCH /api/projects/:id` `{name?, defaultPermissionMode?}` -> `Project` (no page calls this)
`DELETE /api/projects/:id` -> `{ok: true}` (also removes that project's chats; never touches the folder)

`POST` refuses with `BAD_REQUEST`-style messages for a missing or relative path, a path that does not exist
(`ENOENT`), a file rather than a folder, a folder with no `.git` (`NOT_A_REPO`) and a repeat (`DUPLICATE`). The id
is derived from the folder name and de-duplicated (`web`, `web-2`). A `.git` *file* counts, so linked worktrees
import.

The reserved id `@flightdeck` is never in this list. It is resolved by `resolveProject` in `server/state.ts` to
Flight Deck's own install directory (`appRoot()`), and `@` cannot appear in a generated id.

### Workflows

`GET /api/workflows` -> `WorkflowSummary[]` (`{id, name, description, stepCount, trigger, updatedAt}`, newest edit first)
`GET /api/workflows/:id` -> `Workflow`
`POST /api/workflows` `{name, description?}` -> `Workflow`
`PATCH /api/workflows/:id` `{name?, description?, trigger?, steps?, edges?, allowPush?}` -> `Workflow`
`DELETE /api/workflows/:id` -> `{ok: true}`

Types are in `shared/workflows.ts`. Name is required, at most 80 characters; description at most 300. A new
workflow has `trigger: {kind: 'manual', config: {}}`, empty `steps` and `edges`, `version: 1`.

Stored one file per workflow at `~/.flightdeck/workflows/<uuid>.json`, written to a temp file and renamed. The id
is generated by the server, and every read, update and delete checks it against a UUID pattern before it is used
in a path — a caller-supplied id would otherwise be a path. The list skips a file that will not parse and leaves
it on disk. Nothing reads these routes except the Workflows page and its editor. Running one is the next section.

`PATCH` replaces whole `trigger` / `steps` / `edges` values, and validates whichever are present through
`server/workflowShape.ts` (`graphProblem`) before anything is written. The canvas sends the whole graph, debounced
700ms after an edit:

```json
{
  "trigger": { "kind": "manual", "config": {}, "position": { "x": 0, "y": 0 } },
  "steps": [
    { "id": "s1", "kind": "agent", "name": "Fix it", "position": { "x": 240, "y": 0 }, "config": { "prompt": "..." } },
    { "id": "s2", "kind": "branch", "name": "Clean?", "position": { "x": 480, "y": 0 }, "config": { "left": "...", "operator": "is-not-empty" } }
  ],
  "edges": [
    { "id": "e1", "from": "trigger", "to": "s1" },
    { "id": "e2", "from": "s2", "to": "s3", "branchLabel": "false" }
  ]
}
```

What is checked: the trigger kind, a config object and an on-canvas position; each step's kind, a unique id that
is not `trigger`, a name, a position and a config object of bounded size; each edge's endpoints, which must be
the trigger or a step that exists (so edges sent without steps are checked against the steps already saved);
`branchLabel` set only on edges leaving a branch; and the counts and lengths in `WORKFLOW_LIMITS`
(`shared/workflows.ts`: 100 steps, 300 edges, step name 60, text 8000, url 2000, 20 headers, coordinate 100000).
`name` and `description` keep their own limits and plain `BAD_REQUEST` errors.

A graph that fails is refused with HTTP 400 and the usual error envelope, `code: 'BAD_GRAPH'`, and a `message`
naming the first problem (for example `Step "Fix it" carries too much config.`). Nothing is written, so the
file on disk is still the last good graph. Step configs are checked for size and shape, not for meaning: a
step with an empty prompt is storable, and the editor shows it as a warning instead.

A trigger may carry an optional `name` (at most `WORKFLOW_LIMITS.stepName` characters); the canvas shows it on
the trigger node.

**`allowPush`** is a boolean on the workflow itself, not on the graph, and `PATCH` takes it on its own:
`{ "allowPush": true }`. Anything that is not a boolean is a 400 with the message "allowPush is true or false."
and no `code`. It is absent (off) on a new workflow. The runner copies it when a run starts, so a `PATCH` during a
run does not change that run. It gates the write operations of the `git` step, below.

**`agent` and `git` steps, project.** `config.projectId` on either kind may be a template
(`{{ steps.triage.output }}`), filled in when the step runs and matched against the stored projects by id and then
by name. It is never joined into a path, so a template can only select a project already imported. A value that
matches nothing, or a name that two projects share, fails the step with a message saying so. The graph check on
`PATCH` checks a config for size and shape, not for whether its project exists.

**`GitStepConfig`**: `{projectId?, operation?, message?, branch?}`. `operation` defaults to `status`.

| `operation` | Runs | Needs `allowPush` | Uses |
|---|---|---|---|
| `status` | `git status --porcelain` | no | |
| `diff` | `git diff` | no | |
| `stage-all` | `git add --all`, then reports `status --porcelain` | no | |
| `branch` | `git switch -C <branch>` (creates it from HEAD, or resets it to HEAD if it exists) | yes | `branch`, required |
| `commit` | `git commit -m <message>` | yes | `message`, required |
| `push` | `git push --set-upstream origin <branch>` | yes | `branch`, else `HEAD` |
| `open-pr` | `gh pr create --title <title> --body <body>` | yes | `message`, required: the title is the text before the first blank line, the body is the rest (the title again if there is none). `branch` is passed as `--base`; absent, the repository's default branch. |

`message` (at most `WORKFLOW_LIMITS.message`, 2000 characters) and `branch` (at most `WORKFLOW_LIMITS.branch`, 200)
are templates, like every other step text. `PATCH` refuses, with `BAD_GRAPH`, a git step whose `operation` is not
one of the seven or whose `message` or `branch` is over its limit; a missing `message` or `branch` is storable and
fails the step when it runs. Every operation is an argv array run in the resolved project's folder.
There is no force-push, no `reset --hard` and no rewrite of history, whether the workflow is armed or not.

A write operation on a workflow without `allowPush` fails the *step* (the run is `failed`), not the request, with
`error.code` `PUSH_NOT_ALLOWED` on the run step and a `detail` saying where the switch is. Two outcomes that look like
failures are reported as success: `commit` with nothing to commit ("Nothing to commit — the working tree is clean.")
and `open-pr` when a pull request already exists for the branch (the output carries its URL). Any other git or `gh`
failure is a failed step with git's own stderr as `detail`.

**`AgentStepConfig.continueProjectChat`** (boolean, off by default). Off, the step runs in a throwaway session and
writes nothing to `state.chats`. On, it uses one chat per project with the id `workflow:<projectId>`, titled
"<project name> · workflows", created on first use. The first turn claims the chat's session id with `--session-id`
and every later one passes `--resume`, so the conversation carries across runs and across workflows pointed at the
same project. Because it is a real chat, `GET /api/chats?projectId=<projectId>` lists it and the chat routes below
work on it; the Chat page itself only lists `@flightdeck`, so it does not show there. It grows without bound; nothing
trims it.

### Runs

Types are in `shared/runs.ts`. A run is `{id, workflowId, workflowName, version, status, startedAt, endedAt,
steps: RunStep[], error?, startedBy?, triggerBody?}`; each `RunStep` is `{stepId, name, kind, status, startedAt, endedAt, output, error?,
branchTaken?, attempts?}`. `attempts` is how many times the step was tried; absent or 1 means once. Only the last attempt's `output` and
`error` are kept. `RunStatus` is `running | succeeded | failed | stopped`; `RunStepStatus` is
`running | succeeded | failed | skipped`. Errors inside a run are `{message, detail?, code?}`, `detail` being the
real stderr, HTTP body or exception text. `startedBy` is `manual | webhook | schedule` and is optional: a run file
written before webhooks existed has none. A run started by a schedule trigger's timer has `startedBy: 'schedule'`;
there is no schedule endpoint, and such a run appears in the endpoints below like any other. `triggerBody` is the webhook body as delivered, truncated to 20000
characters, and is absent on a manual run. `RunSummary` carries `startedBy` too.

`GET /api/workflows/:id/runs` -> `{runs: RunSummary[], runningId: string | null}` (newest first; a summary has no steps)
`POST /api/workflows/:id/runs` -> `Run` (the new run, already `running`)
`GET /api/workflows/:id/runs/:runId` -> `Run` (live, or read from disk)
`POST /api/workflows/:id/runs/:runId/stop` -> `{ok: true}`
`GET /api/workflows/:id/runs/:runId/stream` -> **SSE** of `RunEvent`

Errors: 404 with a message and no `code` for a missing workflow or run, and for a stop on a run that is not
going (`{"error":{"message":"That run is not going."}}`); 409 `BUSY` from
`POST` when that workflow already has a run in flight (the message says so; `runningId` on the list names it) —
the same status a webhook delivery gets for the same refusal.

The stream's events, framed like the chat stream (`data: <json>\n\n`):

| `type` | Payload | When |
|---|---|---|
| `snapshot` | `run` | First, on every connection, so a late or re-attaching client never guesses what it missed |
| `step-start` | `step` | A step begins |
| `step-output` | `stepId`, `chunk` | Agent text, pooled server-side over 60ms |
| `step-end` | `step` | A step finishes, with its final status, output and any error |
| `run-end` | `run` | The run is over; the server then closes the stream |

A run that has already finished is answered with `snapshot` then `run-end` and the stream ends.

**The stream is a subscription, not the run.** This is the opposite of the chat stream, where a closed
connection aborts its agent. Closing the tab detaches a listener and the run carries on; only
`POST .../stop` or a server shutdown ends it early. The workflow is read once when the run starts, so editing it
mid-run changes nothing for that run.

Stored at `~/.flightdeck/runs/<workflowId>/<runId>.json`; both ids are checked against a UUID pattern before
they reach a path. The last 20 runs per workflow are kept, oldest by file write time deleted first.

**A run file exists from the moment the run starts.** It is rewritten when each step starts, when each step ends
and when the run ends, so a file whose status is `running` is either a run in flight or one the server died under.
At startup the server marks every such file `stopped`, with `error.message` "Flight Deck stopped while this run was
going." and a `detail` saying nothing was resumed and the repository should be checked, and marks any step still
`running` as `skipped` with the output "Interrupted.". The list endpoint prefers the in-memory copy of a run over its
file when both exist, since the memory copy is the newer. No endpoint was added for any of this; the history list
in the editor is `GET /api/workflows/:id/runs` and `GET /api/workflows/:id/runs/:runId`, unchanged.

**Retries.** An `agent` or `http` step's `config` may carry `retries`: an integer from 0 to 5 (`WORKFLOW_LIMITS.retries`),
the extra attempts after a failure. `PATCH /api/workflows/:id` refuses anything else with `BAD_GRAPH` ("asks for a number
of retries between 0 and 5"). Other step kinds do not offer it, and the runner ignores it there. Retry n waits
`RUN_LIMITS.retryDelayMs` (2000 ms) times n, so 2s, 4s, 6s; a stop ends the wait at once. While it waits the stream
sends a `step-output` chunk saying which attempt failed and how long until the next; that chunk is not kept in the stored
output.

### Webhooks

The only route group meant for a caller that is not the Flight Deck page: a service, a script or `curl`. Types for
the trigger are in `shared/workflows.ts` (`WebhookTriggerConfig`, `normaliseHookPath`, `WEBHOOK_PREFIX`). The
server is bound to `127.0.0.1`, so an outside service reaches it only through a tunnel you point at the port. The
Vite dev server proxies `/hooks` to it.

`POST /hooks/<path>` -> **202** `{ok: true, runId, workflowId, workflowName}`

- **Path.** The stored path is a bare slug (lowercase letters, numbers, dash, underscore and slash, at most 80
  characters). A workflow's trigger claims it with `config.path`; a pasted full URL or a leading `/hooks/` is
  trimmed when matching.
- **Body.** Any content type, read as text (1 MiB cap), then parsed if it is JSON or form-encoded. A form's
  `payload` field holding JSON (GitHub's format) is unwrapped. A body that parses as neither is still passed whole.
  The parsers are replaced for this route group only.
- **Secret.** If the workflow's trigger has a secret, send it as the `X-Flight-Deck-Secret` header or `?secret=`
  on the URL. It and the `authorization`, `cookie` and `proxy-authorization` headers are removed before any step
  can read the delivery.
- Steps read the delivery with `{{ trigger.body }}`, `{{ trigger.<field> }}`, `{{ trigger.headers.<name> }}` and
  `{{ trigger.query.<name> }}`; see SPEC.md.

Refusals use the usual error shape. Nothing is queued.

| Status | `code` | When |
|---|---|---|
| 403 | `FORBIDDEN` | The request carries an `Origin` header. A page in any tab can reach localhost; a real sender sends none. `detail` quotes the origin. |
| 404 | `NO_HOOK` | No workflow claims the path, or the path is not a valid slug. |
| 409 | `AMBIGUOUS_HOOK` | Two or more workflows claim the path; `detail` names them. |
| 401 | `UNAUTHORIZED` | The workflow has a secret and the delivery does not carry it, or carries the wrong one (`timingSafeEqual`). |
| 409 | `BUSY` | That workflow is already running. Refused, not queued; a sender that retries gets through once the run ends. `POST /api/workflows/:id/runs` answers the same condition the same way. |
| 405 | `METHOD_NOT_ALLOWED` | `GET` on any `/hooks/*` path. Deliberate: an `<img>` tag can send a GET, and nothing a page can send should start a run. `detail` says whether a workflow listens there. |

A body over 1 MiB is refused by the body limit before the handler runs: **413** `FST_ERR_CTP_BODY_TOO_LARGE`,
with Fastify's own message as the `detail`. This route group has an error handler that puts Fastify's failures
into the same `{error:{message, detail, code}}` shape as everything else, because the thing reading them is a
machine that will log whatever it gets.

### Chats

`GET /api/chats?projectId=` -> `Chat[]`
`GET /api/chats/running` -> `string[]` (ids with a live process)
`GET /api/chats/:id/history` -> `UiEvent[]` (replayed from the CLI's transcript; empty if the chat has not run)
`POST /api/chats` `{projectId, title?, parentChatId?, permissionMode?, model?}` -> `Chat`
`PATCH /api/chats/:id` `{title?, permissionMode?, model?}` -> `Chat` (an empty `model` clears the pin)
`DELETE /api/chats/:id` -> `{ok: true}` (aborts a live run, removes sub-chats)
`POST /api/chats/:id/abort` -> `{ok: true}`, or 404 if it is not running
`POST /api/chats/:id/message` `{text}` -> **SSE** stream of `UiEvent`s (section 1)

`projectId` may be an imported project or `@flightdeck`; the chat page uses only the latter. A new chat's
permission mode is the project's default, its model is the request's, else `settings.defaultModel`, else absent
(the CLI default — never `--model ""`). The session id is a server-made UUID. The first message claims it with
`--session-id`; every later one passes `--resume`. A chat that is already running answers 400 `BUSY`. If the
browser disconnects the run is aborted, and `settings.maxTurns` is passed as `--max-turns` when above 0.

The SSE framing is written by hand (`data: <json>\n\n`, `X-Accel-Buffering: no`) so nothing between the
server and the browser buffers it.

### Settings

`GET /api/settings` -> `Settings` · `PATCH /api/settings` `{...partial}` -> `Settings` · `POST /api/settings/reset` -> `Settings`

Preferences live in `state.json` beside the project list, not in browser storage: the server is the only thing
that survives a reload, a second tab or a restart. **Every field is validated against its allowed values**, and
a model id must be one `MODEL_OPTIONS` offers — a free-text model would reach the CLI as `--model claude-opus-6`
and fail once per run with an error that reads like a Flight Deck bug. Ranges: terminal font 9–24, turn cap 0–200
(0 = no cap). Reset restores the defaults, all of them.

Defaults: theme `light`, accent `violet`, density `comfortable`.

| Setting | Effect |
|---|---|
| `theme` (`light` \| `dark`), `accent` (`violet` `cyan` `blue` `green` `amber` `pink` `red`), `density` | one `data-*` attribute each on `<html>`; see DESIGN.md |
| `defaultModel` | `model` for chats created without one |
| `defaultPermissionMode` | seeds `project.defaultPermissionMode` as a project is imported; existing projects keep theirs |
| `maxTurns` | `--max-turns` on every run; 0 omits the flag |
| `terminalShell` | shell profile for a new terminal socket (a `?shell=` query overrides it) |
| `terminalFontSize`, `terminalCursorBlink` | mutated on the live xterm instance, never by recreating it |
| `checkForUpdates` | whether the client checks at launch, and whether `POST /api/update/check` answers |
| `gitIdentities` | `GitIdentity[]`, default `[]`: `{ id, label, name, email }`. The identities a workflow's `commit` step can sign as |
| `commitIdentity` | string, default `''` (git decides). The `id` of the identity that signs automated commits |

`gitIdentities` is replaced as a whole by a PATCH. At most 10; each needs a non-empty `label`, `name` and `email`,
each at most 200 characters, and the email must look like `a@b` (no whitespace, one `@`). **The server assigns the
`id`** of any identity sent with a blank one (`id: ''`); the client reads the saved list back. An identity that
already has an id keeps it. `commitIdentity` must be `''` or the id of an identity in the list the patch leaves
behind, so a brand-new identity cannot be selected in the same request that creates it: save the list, then select.
Refusals are `400` with a specific `message`, for example `That identity does not exist.` (an unknown `commitIdentity`) and
`"<value>" is not an email address.` The others: `gitIdentities must be a list.`, `That is more than 10 identities.`,
`An identity needs a label.` (or `name`, `email`), `An identity's label is too long.` and
`commitIdentity must be a string.`

Neither field touches any git config. A `commit` step passes the identity as `git -c user.name=… -c user.email=…`
for that one command, and the identity is read once when a run starts, so a change mid-run does not reach a run
already going. A `commitIdentity` that no longer matches an identity (deleted since) resolves to nothing and git
decides. It does not change which GitHub account pushes or opens a pull request.

Every field above drives something. The settings that outlived their features in the rebuild —
`confirmLevel`, `commitSignoff`, `draftModel`, `restoreLastProject`, `lastProjectId` — were deleted from the
contract rather than left in it as controls that do nothing. A state file written before the rebuild may still
hold the old keys; they are ignored.

### Terminal

`GET /api/terminal/shells` -> `{profiles: ShellProfile[], defaultId}` (detected once, cached)
`POST /api/terminal/stop` -> `{stopped: boolean}` (idempotent)
`GET /ws/terminal?shell=` -> **WebSocket**

There is one shell. Its session key is the constant `'universal'` and its working directory is the home
directory (`homeDir()` in `server/platform.ts`). The socket is JSON in both directions:

```ts
// client -> server
{ type: 'input'; data: string } | { type: 'resize'; cols: number; rows: number } | { type: 'stop' }
// server -> client
{ type: 'ready'; shell; shellId; cwd; scrollback; restored: boolean }
{ type: 'output'; data: string; replay?: true }   // replay = buffered history on reattach
{ type: 'exit'; code: number }
{ type: 'error'; message: string; detail?: string }
```

**A closing socket detaches; it does not kill.** That is what lets a dev server survive leaving the page or a
reload. The shell dies on `{type: 'stop'}`, on `POST /api/terminal/stop`, when it exits, or with the server
(`pty.disposeAll()` on SIGINT/SIGTERM). Reattaching replays up to 512 KB of buffered output, flagged `replay` so
the client renders it but never acts on it — a device-code banner revived from an old login would otherwise offer
to press Enter into whatever the shell is running today. An unknown shell id falls back to the default profile
instead of failing, since a profile can vanish when a shell is uninstalled. `FLIGHTDECK_SHELL` overrides the
detected default.

### External tools

`GET /api/tools?refresh=1` -> `{tools: ToolStatus[], checkedAt}`
`POST /api/tools/gh/login` `{token}` -> re-probed `{tools, checkedAt}`, or 400 `GH_LOGIN_FAILED`

Whether `gh` is installed and signed in, with an install command for *this* machine (winget, choco, scoop, brew,
dnf, pacman, zypper, apk — whichever is present). Probed on demand, cached, and re-probed with `?refresh=1`
because a user pressing "try again" has just installed something. Nothing is ever installed by Flight Deck. The
login route passes the token to `gh auth login --with-token` on stdin; it is never written, logged or returned,
and a failure returns gh's own words. The sidebar reads the first route; no page currently calls the second.

### User

`GET /api/user` -> `{name: string | null, email: string | null}`

The machine-wide `git config --global user.name` / `user.email`, read from the home directory so it works before
any project exists. No page calls it today.

### Updates

`GET /api/update` -> `UpdateStatus` (local only, no network)
`POST /api/update/check` -> `UpdateStatus` (fetches first)
`POST /api/update/apply` -> `{message, detail, status}`, or 400 with `{error, status}`

Whether this copy is behind **its own remote**, asked of git rather than of a web API. The alternative needs a
hardcoded repository — which makes a fork check the wrong one — plus a token, a rate-limit story, and a
third-party request from an app that claims to make none of its own. The install is already a clone with a
remote, so `@{u}` is the honest question.

States: `up-to-date`, `behind`, `ahead`, `diverged`, `no-upstream`, `not-a-repo`, `error`. Each is a state, not
a failure: a copy downloaded as a zip reports `not-a-repo` rather than erroring, and a branch tracking nothing
says so.

`incoming` carries the actual commits (sha, subject, author, date, newest first, capped at 20) because a bare
count does not tell anyone whether to bother. `lastFetchedAt` comes from the mtime of `.git/FETCH_HEAD`, so it
survives a restart.

**Apply is `git merge --ff-only` and nothing else.** It refuses a dirty tree (the person most likely to press it
is someone editing Flight Deck itself), refuses a diverged fork rather than merging, and never resets, rebases
or stashes. Dependencies are not installed and the server is not restarted — both would kill the process serving
the request — so the response says to do it.

The client reads locally on every launch and only fetches when the last fetch was over six hours ago, or when
the user presses Check now. With `settings.checkForUpdates` off, the route refuses too, so the setting means what
it says.

Verified against real repositories in `test/update.test.ts`: a bare remote plus two clones covering behind,
ahead, diverged, no-upstream, not-a-repo, dirty, a successful fast-forward, and both refusals leaving `HEAD`
untouched. On this machine the real fetch against `origin` took ~1s.


### Where transcripts live

`~/.claude/projects/<encoded cwd>/<sessionId>.jsonl`, where the encoding replaces **every character that is not
a letter or a digit** with a dash — separators, underscores, dots and spaces alike. `C:` then a path of `repos`
and `my_app` becomes `C--repos-my-app`: three characters, three dashes, nothing collapsed. Read by history
replay through `resolveTranscriptDir` / `findTranscript`, and a test asserts nothing computes the path itself —
one wrong directory name once broke several features at once, and each looked like a separate bug.

Two fallbacks, because this format is observed rather than documented: a case-insensitive directory match (the
CLI records `E--…` or `e--…` depending on how the shell spelled the drive; Windows resolves either, Linux does
not), and a scan of the project directories for `<sessionId>.jsonl` — the session id is ours and unique, so the
file is the transcript wherever it was filed.

### Storage

| Path | What |
|---|---|
| `~/.flightdeck/state.json` | projects, chats, settings, `lastBrowsedDir`, `layout`. Atomic write; a corrupt file is moved aside as `state.corrupt-<n>.json`. |
| `~/.flightdeck/workflows/<uuid>.json` | one workflow each |
| `~/.flightdeck/runs/<workflowId>/<runId>.json` | one run each, last 20 per workflow |
| `~/.claude/projects/…` | the CLI's transcripts. Not ours; read only. |

No messages are stored by Flight Deck, and nothing is written inside your repositories.

---

## 3. The MCP endpoint

`POST /mcp` -> a JSON-RPC 2.0 response, or 202 with no body
`GET /mcp` -> 405

Flight Deck as an MCP server, so a chat can build a workflow instead of describing one. Like `/hooks` it is not under
`/api`, because its caller is not the Flight Deck page: it is a `claude` process this app started, handed the address
on its command line (below). It is bound to 127.0.0.1 with the rest of the server and has no auth, the same trade the
whole app makes.

**Transport.** The simple half of MCP's streamable HTTP, written by hand in `server/mcp.ts` and `server/routes/mcp.ts`
with no SDK. A JSON-RPC message goes in a POST body and the answer is plain JSON in the reply. A body may be an array
of messages, and the answer is then an array of the responses. A notification (no `id`, a method starting
`notifications/`) is answered 202 with no body, and so is a batch made only of them. A body that is not an object or
an array is a 400 with a `-32700` parse error. An unknown method is `-32601`. This server never pushes to a client, so
there is no event stream, and `GET /mcp` says so with a 405 rather than holding a socket open.

**Methods.** Only the ones a client needs:

| Method | Answer |
|---|---|
| `initialize` | `protocolVersion` (echoing the one the client asked for, or `2025-06-18` when it asked for none), `capabilities: {tools: {listChanged: false}}`, `serverInfo` (`flightdeck`), and a line of `instructions` |
| `ping` | `{}` |
| `tools/list` | the six tools below, each with its `inputSchema` |
| `tools/call` | the tool's output as one text block |

Anything else, including resources and prompts, is `-32601` rather than faked.

**Tools.** They appear to the agent as `mcp__flightdeck__<name>`.

| Tool | What it does |
|---|---|
| `workflow_help` | Returns the shape of a workflow: every step kind and its config, the template syntax, layout conventions, limits |
| `list_projects` | Imported repositories as `{id, name}`. The path is not returned |
| `list_workflows` | Every workflow's summary, plus whether it is armed |
| `get_workflow` | One workflow's whole graph |
| `create_workflow` | An empty workflow (manual trigger, no steps, not armed); returns its id |
| `set_workflow_graph` | Replaces the trigger, steps, edges and groups that are sent |

There is no tool to run a workflow, delete one or arm one. Arming is the owner's act in the trigger inspector, and
`set_workflow_graph` refuses a workflow whose `allowPush` is already on, so a chat can draft a graph that would push
once armed but can never change one that is. A write goes through the same `graphProblem` check the editor's own save
does, and a refused one leaves the stored graph untouched.

**A tool failure is a tool result, not an RPC error.** It comes back as a normal response whose result has
`isError: true` and the reason as text, including for an unknown tool name and for a crash. The agent can read a result
and try again; an RPC error only ends the call.

**What the CLI is given.** Every Chat-page turn adds these to the invocation in section 1 (`mcpArgs()` in
`server/mcp.ts`, passed from `server/routes/chats.ts`):

```
--mcp-config '{"mcpServers":{"flightdeck":{"type":"http","url":"http://127.0.0.1:<port>/mcp"}}}'
--allowedTools mcp__flightdeck__workflow_help mcp__flightdeck__list_projects mcp__flightdeck__list_workflows
               mcp__flightdeck__get_workflow mcp__flightdeck__create_workflow mcp__flightdeck__set_workflow_graph
--append-system-prompt '<one paragraph: you are inside Flight Deck; use its tools rather than writing files>'
```

The allowlist is what makes the calls work at all: headless has no way to ask a human (see "Permission modes"), so a
tool that is not pre-approved is denied. `--strict-mcp-config` is deliberately not passed, because it would hide the
user's own MCP servers. Workflow runs do not get any of this; only chat turns do.
