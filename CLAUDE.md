# Working on Flight Deck

Instructions for any Claude session building this project. Read
[SPEC.md](./SPEC.md) for architecture, [FEATURES.md](./FEATURES.md) for what exists and what does not,
[DESIGN.md](./DESIGN.md) for the visual system, [API.md](./API.md) for contracts, and
[DECISIONS.md](./DECISIONS.md) for why things are the way they are.

## What this is

A local, single-user console for building and running your own development workflows across the
repositories you import. Runs on `localhost`. No auth, no deploy, no database.

Five pages behind one sidebar: **Workflows** (the landing page), **Projects**, **Chat**, **Terminal**,
**Settings**.

Be exact about how far it has got. A workflow is a graph stored as one JSON file. The Workflows page lists,
creates and deletes them; the canvas editor draws them; the runner executes one pass, one step at a time, and
writes the result to `~/.flightdeck/runs/`. A run starts from the Run button or from a webhook delivery to
`POST /hooks/<path>`, or from a schedule trigger when a timer in this process reaches its minute. **There is
no queue, no retry, no catch-up for a schedule whose minute passed while the app was closed, and a run does
not survive restarting the server.** Do not write code, comments or docs that assume any of those exist.

## Stack

- **Vite + React 19 + TypeScript** (client) · **Fastify** (server) · one repo, two dev processes
- **Tailwind v4** with CSS-variable tokens (`client/styles/tokens.css`, `themes.css`) · **sonner** for toasts ·
  a handful of Radix primitives (dialog, dropdown, collapsible, tooltip) · **Zustand** for the one piece of
  global client state (`client/store/workspace.ts`)
- **`server/git-exec.ts`** (direct `spawn`, argv arrays) for the git that is still read: the self-update check
  and the global git identity behind `GET /api/user`. simple-git blocks inherited `GIT_ASKPASS`/`GIT_EDITOR`
  (DECISIONS.md), and nothing imports it any more even though it is still listed in `package.json` — drop it
  or use it, but do not assume it is the git layer
- **`node-pty` + `xterm.js`** over a WebSocket for the terminal (lazy chunk)
- Agent = the **`claude` CLI headless**, one process per chat turn
- Storage: `~/.flightdeck/state.json` (projects, chats, settings) and `~/.flightdeck/workflows/<uuid>.json`
  (one file per workflow). No database.

## Hard rules

1. **Never hardcode a color.** Every color comes from a token in DESIGN.md. If a value
   you need does not exist, add the token — do not inline a hex.
2. **Green and red are semantic only.** Added/succeeded and removed/failed. The accent therefore defaults to
   violet; green and red exist as accent choices in Settings only because people ask for them, and picking
   one costs you the distinction. A decorative green anywhere else is a bug.
3. **Never `setState` per streamed chunk.** Accumulate in a ref, flush on
   `requestAnimationFrame`. This is the difference between smooth and unusable.
4. **Never "Something went wrong."** Surface the real `git`/`claude` stderr, verbatim,
   with a copy button. Errors carry `{message, detail, code}`.
5. **Git paths resolve server-side from a project id.** A path from the client is never passed to
   `simple-git` or a spawn. The same applies to workflows: ids are generated server-side and a request-supplied
   id is only ever matched against a UUID pattern, never joined into a path unchecked.
   A workflow step's `projectId` may be a *template*, so a triage step can choose the repository, and that
   changes nothing here: what it resolves to is matched against the stored project list by id and then by name
   (`state.resolveProjectRef`), and the path still comes from the stored project. A template can only ever
   select a project you have already imported; a value matching none fails the step, and an ambiguous name
   fails it too rather than guessing which repository to write to.
6. **The agent never commits, pushes, or switches branches — except from a workflow the owner has armed.**
   In a chat, on the Chat page, in the terminal: never. It edits the working tree; the human reviews and
   commits. A workflow is the one exception, and only when its `allowPush` is on: that switch is off by
   default, set per workflow in the trigger inspector, and snapshotted when a run starts. Armed, its `git`
   steps may `branch`, `commit`, `push` (to any branch, including the default one) and `open-pr` through `gh`.
   This narrowing is the owner's decision of 2026-12-17 — see DECISIONS.md, "Workflow outputs vs. the no-push
   rule", which is now resolved.
   **Force-push, `reset --hard` and every other history rewrite stay absent at every level**, armed or not:
   arming a workflow lets it publish work, never destroy work that cannot be got back. `test/gitWrites.test.ts`
   enforces the line and will fail the build if a new operation is added without deciding which side it is on.
   The one fast-forward outside all this is the self-update (`server/update.ts`), which is `--ff-only` on
   Flight Deck's own install and refuses on a dirty tree or a divergence.
7. **No new dependency without a reason in the commit message.** This tool should stay
   small enough to understand in one sitting.
8. **No machine, client or personal name anywhere.** Not in code, not in a comment, not in a fixture, not in a
   doc example, not as placeholder text. `test/portability.test.ts` enforces this and will fail the build —
   including a regression list of names that leaked once already. Use `C:/repos/app`, `/home/dev/app`,
   `you@example.com`.
9. **Windows first, never Windows-only.** Always pass argv arrays, never concatenated
   command strings. Paths have backslashes and sometimes spaces. Every platform-specific
   or machine-specific value belongs in `server/platform.ts` — a path literal anywhere
   else is a bug, because this project is intended to be open-sourced and must run on a
   machine that looks nothing like the author's.

## Conventions

- **Structure:** `client/` (React), `server/` (Fastify), `shared/` (types used by both).
  - `client/app/` shell and sidebar · `client/features/{workflows,projects,chat,terminal,settings,tools,updates}/`
    one folder per page or concern · `client/shared/ui/` the six primitives (Button, IconButton, ConfirmDialog,
    EmptyState, Skeleton, PageHeader) · `client/hooks/`, `client/lib/`, `client/store/`, `client/styles/`
  - `server/routes/` one file per route group: `projects`, `workflows`, `runs`, `hooks`, `mcp`, `chats`,
    `settings`, `tools`, `update`, `terminal`, `user`. Wired in `server/index.ts`; nothing else is registered.
    `hooks` and `mcp` are the two meant for a caller that is not the Flight Deck page — a webhook sender, and a
    `claude` process this app started — and the only two outside `/api`, under `/hooks` and `/mcp`.
- **Spawning lives in two files.** Anything that starts the `claude` CLI is in `server/agent.ts`; anything that
  starts a shell is in `server/pty.ts`. (`server/git-exec.ts`, `server/tools.ts` and `server/update.ts` spawn
  `git`/`gh` for short reads; they never start an agent or a shell.)
- **Types are shared, not duplicated.** UI event and API shapes live in `shared/types.ts`; the workflow shape
  lives in `shared/workflows.ts`. Both halves import them.
- **Server modules are thin and testable.** Stream parsing (NDJSON → UI events) is a pure
  function over lines; test it against `docs/stream-sample.jsonl`.
- **No barrel files.** Import from the module that defines the thing.
- **Components:** one per file, named export, colocated with nothing else. Hooks in
  `client/hooks/` (or beside the feature that owns them).
- **State:** local React state and one small Zustand store. No Redux, no React Query — this is one machine and
  a handful of endpoints. Server data is fetched where it is used, not mirrored into the store.
- **Navigation:** `view` in the workspace store (`'workflows' | 'projects' | 'chat' | 'terminal' | 'settings'`),
  not a router. One field, so two pages can never be open at once.
- **Comments explain *why*.** The what is in the code. Non-obvious constraints (the rAF
  batching, the PTY disposal, the `--verbose` requirement) deserve a sentence.

## Verify before saying done

```bash
npm run typecheck                                  # tsc --noEmit, both halves
npm run build                                      # vite build
npx tsx --test test/*.test.ts test/*.test.tsx      # same as `npm test`
```

There is **no `npm run lint` script**. Do not tell anyone to run one.

Anything touching the agent stream must also be exercised against a real run, not only
the sample file. Anything touching git must be tried on a scratch repo, never on one of the user's real
project repos — those are live client work.

## Do not

- Do not add Next.js, an ORM, a state-management framework, or a component library. The UI primitives are our
  own six in `client/shared/ui/`.
- Do not add smooth-scrolling libraries (Lenis, Locomotive). They fight virtualisation
  and native scroll.
- Do not animate per-token text, or add spring/bounce motion anywhere.
- Do not introduce a `manual` permission mode until an approval channel is verified to
  exist (see API.md — this CLI has no `--permission-prompt-tool`).
- Do not build agent routing. Flight Deck runs **one `claude` session per task** and shows what it does. No
  orchestrator process of our own, no message bus between agents, no worktrees or per-agent branches, no
  remote runs. A previous attempt at that is why this line exists; see DECISIONS.md. A step that needs an
  agent hands it to one session and waits — it does not become a scheduler.
  - This line used to forbid scheduled runs too. The owner asked for them, so a `setTimeout` in
    `server/schedule.ts` now calls the same `startRun` the Run button calls (DECISIONS.md, "Schedule
    triggers"). That is the whole of what was allowed: still no queue, no catch-up for a minute that passed
    while the app was closed, no retries, and nothing dispatched to anywhere but this process.
- Do not put a database behind workflows. They are files on purpose (DECISIONS.md).
- Do not describe a delivery queue, a retry, a caught-up schedule or a resumed run as existing until they do.
- Do not run experiments against the user's real project repos while developing Flight
  Deck itself. Create a scratch repo.

## Reference

`docs/stream-sample.jsonl` is a real captured `claude -p --output-format stream-json`
run. It is the source of truth for event shapes — prefer it over recollection, and
re-capture it if the CLI version changes.
