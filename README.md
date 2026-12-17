<div align="center">

<img src="public/logo.png" alt="Flight Deck" width="96" height="96" />

# Flight Deck

**A local console for building and running your own development workflows across the repositories you import.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-5FA04E.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6.svg?logo=typescript&logoColor=white)](./tsconfig.json)
[![Runs locally](https://img.shields.io/badge/runs-localhost%20only-22D3EE.svg)](#security-and-privacy)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-6D28D9.svg)](#requirements)

[What it is](#what-it-is) · [What exists](#what-exists-today) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Development](#development) · [FAQ](#faq)

</div>

---

Flight Deck drives the [Claude Code](https://claude.com/claude-code) CLI you already have installed, and gives
you one place to keep the repositories you work on, a Claude chat, a terminal, and — as the main idea —
workflows: multi-step routines you define once and run on demand against those repositories.

No account, no deploy, no database. Nothing leaves `localhost`.

## What it is

A local, single-user console with five pages behind one sidebar:

- **Workflows** (the landing page) — list, create and delete workflows. Each is a graph stored as one JSON file.
- **Projects** — import and remove local git repositories. These are what workflows act on.
- **Chat** — one Claude session whose working directory is Flight Deck's own install, for talking to Claude
  about (and editing) Flight Deck itself.
- **Terminal** — one universal shell, started in your home directory, that keeps running while you are on
  another page.
- **Settings** — General (theme, accent, density), Assistant, Terminal, Updates.

It used to be a git client with a chat attached: a changes panel, diff viewer, commit box, PR review and a
cross-project deck. Those were removed in a rebuild; see [DECISIONS.md](./DECISIONS.md), "The rebuild".

## What exists today

**The workflow node editor and the workflow runner are not built yet.** Be clear-eyed about what that means:

| | State |
|---|---|
| List / create / delete workflows | works |
| Workflow stored as `~/.flightdeck/workflows/<uuid>.json` | works |
| Drawing a graph (canvas, adding steps, wiring them) | **not built** — a workflow is created empty |
| Running a workflow (triggers, steps, run history) | **not built** — nothing executes |
| Import / remove projects | works |
| Chat with Claude about Flight Deck, with history replay after a reload | works |
| Universal terminal that survives navigation | works |
| Light and dark themes, seven accents, two densities | works |
| Update check and fast-forward of this install | works |

The data model for workflows (triggers `manual`/`webhook`/`schedule`; step kinds `agent`/`http`/`git`/`branch`/`note`)
is declared in [`shared/workflows.ts`](./shared/workflows.ts). Declared is not implemented.

## Requirements

| | |
|---|---|
| **Node.js** | 20 or newer |
| **[Claude Code](https://claude.com/claude-code)** | installed and authenticated, `claude` on your `PATH` |
| **git** | on your `PATH` |

Flight Deck drives the CLI you already use, so it runs on whatever plan or key that CLI is
configured with. **There is no separate API key to add.**

Tested on Windows 11, and written to be portable: every platform-specific value lives in
[`server/platform.ts`](./server/platform.ts), argv is always an array, and no path literal
appears anywhere else.

## Quick start

```bash
git clone https://github.com/muhazAhmed/flightdeck.git
cd flightdeck
npm install
npm run dev
```

Open **<http://localhost:5173>**. The landing page is Workflows; go to **Projects** and import any folder that is a
git repository.

### A pinnable launcher

```bash
npm run shortcut
```

Writes a desktop launcher for this checkout — a `.lnk` on Windows (right-click → Pin to Start, or drag it
to the taskbar), a `.command` on macOS, a `.desktop` entry on Linux. Clicking it starts the dev server,
waits until the client actually answers, then opens the browser. If it is already running it just opens
the tab. The console window it opens is the log; closing it stops the server.

Generated, never committed: a shortcut embeds absolute paths, so everyone runs it once for their own
checkout.

`npm run dev` runs two processes: Vite on `:5173` and Fastify on `:5174`. For a single
process serving both:

```bash
npm run build
npm start            # http://localhost:5174
```

## Configuration

Everything is optional — Flight Deck detects what it can and asks for the rest in the UI.

| Variable | Default | What it does |
|---|---|---|
| `CLAUDE_BIN` | resolved from `PATH` | Path to the `claude` binary, for unusual installs |
| `FLIGHTDECK_SHELL` | best shell detected | Overrides the terminal's shell entirely |
| `PORT` | `5174` | Server port |

Preferences you set in the UI live in `~/.flightdeck/state.json`, alongside your project list and chats.
Workflows are one file each in `~/.flightdeck/workflows/`. Nothing is written inside your repositories.

## How it works

```
browser (React) ──SSE──►  Fastify  ──spawn──►  claude   (cwd = the chat's project)
                ──WS───►           ──spawn──►  a shell  (node-pty, cwd = your home directory)
                ──fetch─►          ──────────►  ~/.flightdeck/{state.json, workflows/*.json}
```

The server exposes ten route groups: projects, workflows, runs, hooks, chats, settings, tools, update,
terminal, user (see [API.md](./API.md)). All but `hooks` live under `/api` and are called by the page itself;
`hooks` is the webhook doorway an outside sender posts to. The chat is one `claude` session; its `stream-json` output is translated server-side
into a small event set — a pure function over lines, tested against a captured real run — and pushed to the
browser over SSE, where prose streams inline and every tool call is a collapsible card. The terminal is a
WebSocket to a `node-pty` shell.

### The safety model

> **The agent edits your working tree. It never commits, never pushes, never switches
> branches.**

You review the diff and commit. There are no worktrees and no agent branches: `git diff` is the audit log and
`git restore` is the undo. No `push` or `reset --hard` route exists.

One open question is recorded rather than decided: a workflow whose last step is "push to GitHub" conflicts with
this rule. It is unresolved pending the owner's call — see DECISIONS.md, "Workflow outputs vs. the no-push
rule". Until then the rule stands.

## Project structure

```
client/
  app/            shell and sidebar
  features/       workflows · projects · chat · terminal · settings · tools · updates
  shared/ui/      Button, IconButton, ConfirmDialog, EmptyState, Skeleton, PageHeader
  lib/ hooks/ store/ styles/   (styles/tokens.css + themes.css are the design tokens)
server/
  index.ts        Fastify wiring
  agent.ts        the only module that spawns claude
  pty.ts          the only module that spawns a shell
  workflows.ts    workflow files on disk
  state.ts        state.json, and the reserved @flightdeck project
  cli.ts          locating the claude binary across platforms
  stream.ts       NDJSON → UI events (pure, tested)
  shells.ts       which shells this machine actually has
  platform.ts     every platform-specific value, in one place
  routes/         projects · workflows · chats · settings · tools · update · terminal · user
shared/           types.ts, workflows.ts — contracts used by both halves
test/             unit tests, run with node:test via tsx
```

## Development

```bash
npm run dev          # Vite :5173 + Fastify :5174, both watching
npm run typecheck    # tsc --noEmit, both halves
npm test             # node:test via tsx (npx tsx --test test/*.test.ts test/*.test.tsx)
npm run build        # bundle the client
```

There is no `npm run lint` script.

A few rules this codebase actually holds itself to — the full set, with reasoning, is in
[CLAUDE.md](./CLAUDE.md):

1. **Never hardcode a color.** Every color is a token from [DESIGN.md](./DESIGN.md).
2. **Green and red are semantic only** — added/succeeded and removed/failed. The accent defaults to violet.
3. **Never `setState` per streamed chunk.** Accumulate in a ref, flush on `requestAnimationFrame`.
4. **Never "something went wrong."** Surface the real stderr, verbatim, with a copy button.
5. **The agent never commits, pushes, or switches branches.**
6. **No new dependency without a reason in the commit message.**
7. **Windows first, never Windows-only.** Always argv arrays; every machine-specific value in
   `server/platform.ts`.

Several of this project's real bugs (`--verbose` being required, `GIT_ASKPASS` being blocked) typechecked
cleanly and passed unit tests, and only appeared against real data on a real machine. So anything touching the
agent stream must also be exercised against a live run, and anything touching git must be tried on a
**scratch repo** — [`docs/stream-sample.jsonl`](./docs/stream-sample.jsonl) is a captured real run for the parts
that can be tested offline.

## Not built, and not planned

Recorded so the project does not drift:

- **The workflow editor and runner** are the next real work, but they do not exist; nothing here is a schedule.
- **No git client.** Use your terminal or editor for diffs, staging and commits.
- **No orchestrator, no multi-agent routing, no agent-to-agent messaging.** One `claude` session per task.
- **No worktrees or per-agent branches.**
- **No scheduled or background runs.** Nothing happens unless you press something.
- **No remote access, tunnel, or phone control.** `localhost` only.
- **No auth, no multi-user, no deploy.** One machine, one person.

## Security and privacy

- The server binds to `127.0.0.1`. It has **no authentication**, because it is not meant to
  be reachable — do not expose the port or put it behind a tunnel. It can start shells and agents.
- No telemetry, no analytics. The only outbound traffic is whatever the `claude` CLI, `gh` and `git` make on
  your behalf, plus the optional update check against this install's own `origin` (turn it off in Settings).
- Your code is never copied anywhere. Flight Deck reads your repositories in place and
  writes only to `~/.flightdeck/`.

## FAQ

**Does this need an API key?**
No. It spawns the `claude` CLI you already authenticated, so it uses whatever plan that CLI
is signed in with.

**Can I draw and run a workflow yet?**
No. The editor and runner are not built. You can create and delete workflows and the file format exists.

**Can the agent commit or push my work?**
No. Those routes do not exist. It edits files; you review and commit.

**Why does Chat only talk about Flight Deck?**
Its working directory is Flight Deck's own install, by design. Acting on your other repositories is what
workflows are for.

**Can I run it on a server and use it from my phone?**
Not supported, and deliberately so — there is no auth. It is a `localhost` tool.

## Documentation

| File | What is in it |
|---|---|
| [SPEC.md](./SPEC.md) | architecture, the five pages, safety model |
| [FEATURES.md](./FEATURES.md) | what exists, what is partial, what is not built |
| [DESIGN.md](./DESIGN.md) | design tokens (light first), typography, layout, primitives |
| [API.md](./API.md) | the CLI stream schema (captured from a real run) and every route |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | branching, commits, PR expectations, what will be turned down |
| [CLAUDE.md](./CLAUDE.md) | conventions and hard rules for working on this codebase |
| [DECISIONS.md](./DECISIONS.md) | why things are the way they are, and what would change each one |

## Contributing

Issues and pull requests are welcome. Before opening a PR:

1. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and the hard rules in [CLAUDE.md](./CLAUDE.md);
   [DECISIONS.md](./DECISIONS.md) probably explains why something odd is the way it is.
2. Run `npm run typecheck`, `npm run build` and `npm test`.
3. If you touched the agent stream or git, say in the PR **what you ran it against** — a real run, a scratch
   repo. "Tests pass" is not enough here.
4. New dependency? Justify it in the commit message.

Bug reports are most useful with the verbatim error text — Flight Deck shows you the real
`git`/`claude` stderr specifically so it can be pasted.

## License

[MIT](./LICENSE)
