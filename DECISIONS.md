# Decisions

Append-only. One entry per call, with the reasoning that produced it. The point is that
neither of us re-litigates a settled question — and that when we *do* revisit one, we
know what we thought at the time.

Format: date · decision · why · what would change it.

**Pruned in the 2026-12 rebuild.** Entries that existed only to support features since removed (the Changes
panel and diff renderer, staging and commit flows, branch/identity/stash/merge/history operations, the deck,
PR and branch review, usage accounting, attachments, session import, scripts and slash commands, the old dark
palette and its font changes, the per-project workspace, and the Lead-Engineer Workflow) were deleted rather
than left to mislead. They are in git history. Entries that remain may still mention those features in passing;
read them for the reasoning, and read the code for what exists. "The rebuild" at the bottom says what changed.

---

### 2026-08-18 · Build a local console instead of a multi-agent harness

We first tried an existing multi-agent harness (Munder Difflin): an orchestrator agent
routing work to four per-repo agents in isolated git worktrees. It worked, but the
overhead was all in the parts we did not need — worktree bootstrap, per-agent
`npm ci`, `.env` copying, agent-to-agent routing, and an hourly scheduled mission
spending tokens on nothing. For one developer working on one thing at a time, a single
strong session beat four coordinated ones.

Flight Deck keeps the one thing that was genuinely valuable — many projects in one
window — and drops the orchestration.

*Would change it if:* work regularly needs two agents progressing in parallel for hours
on separate repos.

---

### 2026-08-18 · Agent transport: `claude` CLI headless, not the Agent SDK

`claude -p --output-format stream-json` runs on the existing Claude subscription (OAuth
credentials in `~/.claude/.credentials.json`, `subscriptionType: team`) — no API key, no
per-token billing. The Claude Agent SDK is a nicer typed interface but its auth path was
not verified; if it requires `ANTHROPIC_API_KEY` we would be paying metered rates for
what the CLI gives us free.

Mitigation: all spawning is isolated in `server/agent.ts`, so switching transport is one
file.

*Would change it if:* we need in-UI tool approval (the SDK's `canUseTool` callback), or
the SDK is confirmed to use subscription auth.

---

### 2026-08-18 · No `manual` permission mode in v1

This CLI version (2.1.233) exposes no `--permission-prompt-tool`, so there is no
documented way to answer an interactive approval from our UI in `-p` mode. Shipping a
`manual` option that silently hangs or denies is worse than not offering it.

v1 offers `acceptEdits` (default), `plan`, and `bypassPermissions`.

*Would change it if:* an approval channel appears in the CLI, or we move to the Agent
SDK.

---

### 2026-08-18 · Vite + Fastify, not Next.js

The terminal needs WebSockets, and App Router route handlers cannot do protocol
upgrades without a custom server. Nothing in this tool benefits from SSR or server
components — it is a single-user localhost app. Vite gives faster HMR and no
server/client component semantics to reason about.

*Would change it if:* the terminal were dropped and we wanted Next's conventions.

---

### 2026-08-18 · The agent never commits; the human does

The agent edits the working tree. It does not commit, push, or switch branches. There
are no `push`, `reset --hard`, or `merge` routes.

This one rule removes an entire category of machinery: no worktrees, no `agent/*`
branches, no per-agent dependency installs, no env-file copying. The working tree is the
sandbox, `git diff` is the audit log, `git restore` is the undo. It is also what makes
`acceptEdits` a safe default on live client repos.

*Would change it if:* nothing foreseeable. This is the safety model.

---

### 2026-08-18 · Manual project list, not auto-scan

The author’s projects folder contains ~22 git repos, several nested (`parent/web/*`) and
several disposable (`temp/`, tutorials). An auto-scanner would have to guess which are
real projects and would surface noise on every launch. Adding a project takes one
folder pick.

*Would change it if:* the list grows past the point where adding them by hand is the
annoying part.

---

### 2026-08-18 · Store no message history; replay Claude Code's transcript

Claude Code already persists a JSONL transcript per session under
`~/.claude/projects/<encoded-cwd>/`. Duplicating that into our own store would mean two
sources of truth that can disagree. Flight Deck stores only projects, chats, and session
ids; history is rendered from the transcript.

*Would change it if:* the transcript format churns often enough that reading it becomes
a maintenance cost.

---

### 2026-08-18 · No built-in projects directory

The picker reopens wherever you last browsed and falls back to the home directory. There
is no default projects root anywhere in the code, and `server/platform.ts` is the only
module allowed to know anything machine-specific.

The reason is portability: this may be open-sourced, and a hardcoded path that happens to
exist on one machine is both wrong for everyone else and annoying to retrofit later. A
wrong guess in a file picker is worse than an obvious starting point.

*Would change it if:* never. Defaults like this belong in state, owned by the user.

---

### 2026-08-18 · Resolve the `claude` binary instead of spawning `claude`

`spawn('claude')` fails with `ENOENT` on Windows even though `claude` runs fine in a
shell: npm installs the CLI as a `claude.cmd` batch shim, and `CreateProcess` cannot
execute a `.cmd`. Confirmed by the first end-to-end run of this project.

The usual workaround — spawning through `cmd.exe /c` — drags a shell parser into every
launch, which is the class of bug that truncates prompts at newlines and breaks on paths
with spaces. Instead `server/cli.ts` reads the shim, extracts the executable it actually
wraps, and spawns that directly, so no shell is involved. Resolution order is
`CLAUDE_BIN` → a real executable on `PATH` → decoded shim → `cmd.exe` as a last resort.

On this machine the shim pointed at a native
`node_modules/@anthropic-ai/claude-code/bin/claude.exe`; the resolver also handles the
`.js`-target form by spawning it with `process.execPath`.

*Would change it if:* the CLI ships a real `claude.exe` on `PATH` everywhere, at which
point step 2 always wins and the rest is dead code worth deleting.

---

### 2026-08-18 · Origin set to github.com/muhazAhmed/flightdeck

The repository is initialised with `main` as the default branch and that remote
configured. Nothing has been pushed yet — publishing is a deliberate act, and
`docs/stream-sample.jsonl` should be sanitised first (it contains real local paths and the
author's installed tool and skill list).

---

### 2026-08-18 · Two bugs found by running the thing

**Transcript path encoding.** `transcriptDirFor` collapsed runs of separators
(`/[\/:]+/`), so `C:\repos\app` encoded as `C-repos-app` while the real
directory is `C--repos-app` — the drive colon and the following backslash are two
characters and therefore two dashes. History replay found nothing and reported no error,
because a missing transcript is legitimately "no history". Fixed to replace each character,
and pinned with tests, since the failure mode is silence.

**Inherited editor variables.** simple-git refuses to run when `GIT_EDITOR`, `EDITOR` or
`VISUAL` is present in the child environment (it could hand git an arbitrary program), and
the server inherits `GIT_EDITOR` from whatever shell launched it. Push failed with
`Use of "EDITOR" is not permitted without enabling allowUnsafeEditor`. Stripped those three
variables for remote operations rather than opting into `allowUnsafeEditor`; none of them
needs an editor.

Both were invisible to typechecking and to unit tests written against fixtures. They only
appeared when the routes ran against a real repository — which is why CLAUDE.md requires it.

---

### 2026-08-18 · Remote and config operations spawn `git` directly

simple-git ships a guard that refuses to run whenever the environment handed to it contains
a variable that could make git execute another program — `GIT_ASKPASS`, `GIT_EDITOR`,
`SSH_ASKPASS` and relatives. Sound protection against untrusted input, but our environment
is simply whatever shell started the server, and VS Code sets `GIT_ASKPASS` as a matter of
course. Push failed with
`Use of "GIT_ASKPASS" is not permitted without enabling allowUnsafeAskPass`, and the opt-out
flags are not in the published typings.

Notably this was invisible in the first round of testing: `routes/git.ts` never passes a
custom env, so no guard runs there, while `routes/remote.ts` did — status worked and push
did not, from the same library.

`server/git-exec.ts` now spawns `git` with an argv array and an environment we build
ourselves: the program-executing variables are stripped, `GIT_TERMINAL_PROMPT=0` so a
prompt fails fast instead of hanging, and `LC_ALL=C` so output is parseable regardless of
locale. Git's own credential helpers live in git config rather than the environment, so real
pushes still authenticate.

simple-git stays for reads and staging, where it saves genuine parsing work and is never
handed a custom env.

Status for these routes is read with `git status --porcelain=v2 --branch`, parsed in
`routes/status.ts` — the branch, upstream and ahead/behind counts arrive in one call, and the
format is the one git promises not to change. Nine tests cover it, including a rename line
(whose field count differs by one from an ordinary change — caught by a failing test).

---

### 2026-08-18 · The prompt goes on stdin, never on argv

Commit-message drafting returned a 500 the first time it met a real repository. Cause: the prompt
was passed as a command-line argument, and Windows caps a command line at ~32,767 characters. The
staged diff in this project was **164,385 characters**; even against the original 60k cap the
prompt sailed past the limit and `spawn` failed with `ENAMETOOLONG` before the model was ever
reached.

Reproduced directly — a 40k argv prompt fails with `ENAMETOOLONG`, an 80k prompt on **stdin**
succeeds. `claude -p` with no prompt argument reads from stdin, which has no such limit, so the
prompt now goes there and the cap rose to 120k characters (kept only because context costs money,
not because of any platform limit).

Verified on the exact input that failed: 164k staged diff, 11 seconds, an accurate message
describing branch management, session import and the drafting feature itself, correctly flagged as
`truncated`.

**Why my own testing missed it.** I verified against a purpose-built scratch repo whose staged diff
was about a kilobyte. The failure needed a *realistic* diff, and a small fixture cannot produce
one. Pinned now by a test that asserts the prompt never appears in argv at all, rather than
asserting anything about size — the size is incidental, putting content on a command line is the
actual mistake.

This is the same class of error as the earlier `--verbose` and `GIT_ASKPASS` bugs: everything
typechecked, the unit tests passed, and the defect only appeared when the code met real data on a
real machine.

---

### 2026-08-18 · One accent value could not do two opposite jobs

Buttons were unreadable: white-ish text on a bright cyan fill. The cause was using a single
`--accent` for two requirements that pull in opposite directions — a **fill** must be dark enough
for the label on top of it, while a **mark on a dark surface** (icon, link, focus ring) must be
bright enough to stand off the panel.

Now split: `--accent` is `#0E7490`, which carries white at 5.4:1 (the old `#06B6D4` gave 2.4:1 and
failed outright), and `--accent-bright` stays `#22D3EE` for marks, at 9.6:1 against a panel. Hover
is `#10809E`, chosen because it still holds white at 4.6:1 — brightening on hover is only worth
doing while the label stays readable.

**Count badges took three attempts, and the lesson is the same each time.** Surface-on-surface
(`--surface-3` on `--surface-2`) is a 1.1:1 difference and reads as nothing; adding a border helped
a little; what actually works is a filled accent chip with a white label. Adjacent dark surfaces
cannot distinguish a small element on fill alone — use a fill that is a different *hue*, or a
border, not another step of the same grey. A zero count keeps the neutral bordered chip, since a
filled badge is a call to attention and zero has nothing to attend to.

All six affected pairs were measured after the change rather than eyeballed.

---

### 2026-08-18 · Markdown in the transcript

The agent writes markdown and the transcript printed it literally: `##` and `**` on screen, side by
side with the IDE extension rendering the same text properly. `react-markdown` + `remark-gfm` now
render it, with every element mapped to a design token — browser defaults would have supplied white
headings, blue links and serif blockquotes.

Three decisions inside it:

- **Headings stay close to body size** (17 / 16 / 14.5 / 14px against 14px prose). This is chat, not
  a document; an h1 that dwarfs its surroundings breaks the reading rhythm.
- **Your own messages are not rendered as markdown.** What you typed is what you see — reformatting
  a user's own words back at them is disorienting, and prompts frequently contain markdown-ish
  punctuation that was never meant as markup.
- **Memoised per text block.** While a response streams, only the final block re-parses on each
  animation frame; everything above it is untouched. Without that, a long conversation re-parses
  itself sixty times a second.

Cost: the bundle went 477 kB → 637 kB (195 kB gzipped). Acceptable for a tool served from
localhost; if it ever matters, the renderer is one dynamic import away from being lazy.

**Verified by rendering, not by inspection.** Eight tests run the component through
`react-dom/server` and assert the syntax is *consumed* — no `##`, no `**`, no backticks in the
output — plus tables, strikethrough, `target="_blank"` with `noopener`, and that every element
carries a class rather than falling back to browser styling.

Two incidental fixes this needed: `test/` was missing from `tsconfig.json`'s `include`, so esbuild
compiled JSX with the classic runtime (`React is not defined`) and the test files were never
type-checked at all. Both are fixed, which means the whole suite is now covered by `tsc` too.

---

### 2026-08-18 · Settings: themes, accents, and what a preference is allowed to turn off

A real settings page, its own left nav, with every planned section listed and the unbuilt ones
visibly disabled — same rule as the placeholder gear before it: showing where a thing will live is
honest, a button to an empty page is not.

**Preferences live on the server**, in `state.json` beside projects. Browser storage would mean a
setting that silently differs between a reload and a second tab, which is worse than no setting.
Every field is validated against its allowed values, because an unknown accent name would reach the
DOM as a `data-accent` attribute matching no CSS rule — leaving the app on the default colour with
nothing to explain why.

**Appearance is applied by attributes on `<html>`**, not by re-rendering: `data-theme`,
`data-accent`, `data-density`, plus `color-scheme` so the browser styles form controls and
scrollbars to match. A colour change is one attribute write and a repaint; no component knows the
theme changed.

**Every accent is a measured pair, not a swatch.** A fill has to carry white text (≥4.5:1) and a
bright variant has to stand off a panel (≥4.5:1) — one hex cannot do both, as the earlier
unreadable-button bug proved. All seven were computed before being offered. Two consequences worth
recording: green's hover goes *darker* rather than lighter, because every lighter green drops white
below 4.5:1; and each accent needs a light-theme companion, since a bright mark on white is
invisible. Green, amber and red are offered with a note that they share a hue with diff additions,
warnings and errors respectively — the user's call, made with the trade-off visible.

**Density touches the type scale only.** Spacing lives in Tailwind utility classes across dozens of
components; driving it from a variable would mean rewriting all of them for one preference. The
setting says so rather than implying more than it does.

**One preference deliberately cannot be turned off.** "Confirm source-control actions" offers *every
action* or *only destructive*, and discard, force-delete and overwriting a typed commit message
always ask regardless of the setting. A switch that removes the guard on unrecoverable operations is
not a preference, it is a trap.

**A test keeps the CSS and the UI in sync**: every offered accent must have a rule, every rule must
be offered, each must redefine the whole variable set (a rule that sets the fill but not
`--accent-bright` leaves icons the previous colour), the light theme must redefine every surface, and
density must not pretend to change spacing.

*Method note:* my first version of that test built its regex by interpolating into a template
literal, which the tooling mangled into a pattern matching nothing — a test that matches nothing
passes for the wrong reason. Rewritten as a plain scan.

---

### 2026-08-18 · Appearance and behaviour are one General section

Splitting them put two clicks between a user and one page of preferences. Both answer the same
question — how the app works for me — so they are two cards under General, and the nav lists only
sections that are genuinely different concerns (git defaults, agent defaults, terminal, shortcuts,
privacy), all still disabled.

Added a render test for the page while making the change: it goes through `react-dom/server` and
asserts Behaviour appears exactly once (a second occurrence would mean it is a nav item again), that
the unbuilt sections still render disabled, that every swatch carries an `aria-label`, that the
selected accent reports `aria-pressed`, and that the startup toggle exposes `aria-checked`.

That test immediately caught something typechecking cannot: `IconButton` uses a Radix tooltip, which
throws outside a `TooltipProvider`. The app has one at its root so nothing was broken, but any future
component rendered outside that provider will fail the same way — worth knowing.

---

### 2026-08-18 · Settings is a view, not a neighbour

The settings page rendered *beside* the workspace instead of replacing it: a sliver of the Changes
panel stayed visible at the right edge, squeezed to a few pixels. Cause: only the sidebar was
guarded by `settingsOpen`, so `Group` still claimed its share of the row.

Now the two are branches of one ternary — settings or workspace, never both — and the settings root
carries `flex-1` so it fills what it is given rather than sizing to content.

Pinned by extending the layout test, and I checked the new assertion actually fails against the old
shape rather than trusting that it would: the buggy source (settings and `Group` as siblings) does not
match the exclusive-ternary pattern the test requires.

That is the second layout bug in this file from the same root cause — assuming a conditional guards
more than it does. Both were invisible to typechecking and to every rendering-free test, which is
why the shell now has structural assertions rather than none.

---

### 2026-08-18 · The switch knob needed an anchor, not a bigger number

The toggle's knob hung off the right edge of its track. The knob was `absolute top-0.5` with **no
`left`**, so its horizontal base was its *static position* — and inside a `<button>`, which centres
its content, that base is the middle of the track. The translate then moved it 22px right of centre
instead of 22px from the left edge.

Fixed by anchoring (`left-0.5`) and moving it by exactly its own travel: track 44 − knob 20 − 2 − 2
= 20px, which is `translate-x-5`. The geometry is now derivable from the classes instead of being a
magic pixel value that happened to look right in one place.

Two tests pin it: the knob must carry a `left` anchor, and the travel must be a scale value rather
than an arbitrary `translate-x-[…]` — an arbitrary number is the shape of a value tuned until it
looked correct, which is what produced the bug.

---

## Terminal profiles are detected, not configured

A picker that lists shells the machine does not have is worse than no picker: every wrong entry is a
terminal that opens and dies. So `server/shells.ts` probes — `existsSync` for each candidate, `git` on
PATH to locate Git Bash (on one machine that was `D:/tools/Git/bin/bash.exe`, nowhere near
Program Files), and `wsl.exe` itself for the distro list. Whatever fails its probe is not offered.

`wsl --list --quiet` writes **UTF-16LE**. Read as UTF-8 it produces NUL-interleaved names — a bug that
would satisfy "returns an array of strings" and then fail at spawn, so the test asserts the decode
call rather than the result.

The chosen profile lives in `settings.terminalShell` because a shell preference is a preference, not a
per-session mood; an id that no longer resolves falls back to the detected default rather than
erroring. `defaultShell()` left `platform.ts` entirely — two places deciding which shell to open is
one too many.

Switching restarts the shell, and the menu says so. A PTY's program is fixed at spawn, and reusing the
xterm instance would leave the old shell's output sitting above a new prompt: one broken session
rather than two clean ones.

Verified by opening a real socket per profile and running a command through it. PowerShell, cmd and
Git Bash worked. WSL reported `ready`, then Ubuntu failed to mount with `E_ACCESSDENIED` — which is
the honest outcome: detection can prove WSL is installed, not that a distro will start, and the real
error reaches the user verbatim. Another entry in the running theme that the interesting failures only
appear against a real machine.

## No setting that does not do something

The settings page shipped with five disabled nav entries — honest while the pages were empty, but the
temptation when filling them is to add plausible-looking switches. Every field added here drives real
behaviour, and the ones that could not were written as *statements* instead of controls: scrollback
says "fixed at 5000 lines", large diffs say "truncated with a warning", pull says
`--ff-only` with no toggle beside it. A card titled "Fixed by design" is more useful than a disabled
switch, and far more useful than a working switch that changes nothing.

Three choices worth recording:

**Font size mutates the live xterm instance.** Putting `appearance` in the creation effect's
dependencies would dispose the terminal on every press of the stepper — and the server kills the shell
when its socket closes, so nudging the font size would end a running build. The value is read through
a ref at creation and applied by a second effect that also re-fits, since cell metrics changed.

**Sign-off goes through `git commit --signoff`, not through the message text.** Appending the trailer
ourselves would mean composing it from an identity we looked up, which can disagree with the author
line git actually writes. Verified on a scratch repo: the trailer matched the repo-local identity, not
the machine default.

**Model ids are validated against `MODEL_OPTIONS`.** A free-text field would let a typo reach the CLI
as `--model claude-opus-6`, failing once per run with an error that reads like a Flight Deck bug.

The turn cap is the one setting with teeth: `--max-turns` ends a runaway loop instead of spending an
afternoon of quota. 0 omits the flag entirely — `--max-turns 0` would end every run before it started.
All new defaults are the inert value, so updating cannot silently change how anyone's runs behave.

The Privacy section names paths and counts rather than describing them, because "attachments are stored
locally" is a claim while `~/.flightdeck/attachments · 14 files · 8.2 MB` with a delete button is a fact.
The purge builds its directory from `stateDir()` server-side; the client cannot name it, which is the
whole safety of a recursive delete.

## Stopping background servers on Windows

Worth recording because it cost a wrong diagnosis: `kill <pid>` on an `npx tsx server/index.ts` job does not
reliably stop the server — npx spawns node as a child, and killing the wrapper leaves the child listening. A
stale dev-mode server then answered requests meant for a production-mode one, and the static assets looked
like 404s when the real cause was that the new process never got the port. Kill by the PID that holds the
port: `netstat -ano | grep :5174`, then `taskkill /PID <pid> /F`.

## The logo, and resizing without a dependency

The supplied mark was 1254x1254 and 1.5 MB — fine as a source, absurd as a favicon. There is no image
library in this project and adding one for a one-off would break the no-new-dependency rule, and no
ImageMagick or Pillow on the machine. (`convert` on PATH here is the Windows *filesystem* converter, which
must never be run by accident.)

So the assets were generated by a throwaway script using `node:zlib` alone: inflate the IDAT stream, undo
the per-scanline filters including Paeth, box-average downscale with premultiplied alpha so transparent
pixels do not drag colour toward black, then re-encode. The script lives in the scratchpad, not the repo —
what is committed is four PNGs (512, 180, 64, 32). Their validity was checked independently in Python:
chunk CRCs, IHDR fields, and inflated size against `height x (width x 4 + 1)`.

The mark carries its own dark haze rather than a transparent background (corner alpha 136), so it sits on a
plain rounded tile in the sidebar; an accent-filled square behind it would fight the gradient.

## A failed run has to say why

Reported as "something is wrong with chat?": a message produced a summary line reading `0 turns · 112ms ·
~$0.000` and nothing else. No error, no text, no explanation.

The cause was in the reducer, not the CLI. A `result` record carries `subtype` (`success`,
`error_during_execution`, `error_max_turns`) and, on failure, the explanation in `result` — and both were
dropped on the floor. `reduce()` set the summary and moved on, so a dead run rendered as a tidy line of
statistics. That is precisely the "something went wrong" this project forbids, arrived at by omission.

Now a `done` with `isError` raises a real error carrying the CLI's own words, and the quieter case is covered
too: a run that reports success but produced no assistant text and zero turns says so, and names the usual
causes (a blocking hook, a session that would not resume, a rejected argument) rather than leaving an empty
transcript under a summary.

Three theories were tested against the real CLI before writing any of this, and all three were wrong —
`--add-dir` does not break `--resume`, resuming a session that another process is holding works, and the
import path already sets `lastMessageAt` so the first message resumes rather than claiming the id. Which is
the point of the fix: the tool has to report what actually happened rather than have someone guess at it
afterwards.

## Update checks ask git, not GitHub

Someone who forks or clones this repository should hear about new commits. The obvious implementation is the
GitHub API, and it is wrong three times over: it needs a hardcoded repository, so a fork would be told about
*this* repo rather than their own; it is a third-party request from an app whose Privacy section says it makes
none of its own; and it brings tokens and rate limits with it.

The install is already a git clone with a remote, so the question is just `HEAD..@{u}`. A fork compares against
the fork, which is where its owner actually pushes and pulls. No key, no service, no hardcoded URL — and it
works for a private mirror or a self-hosted remote without changing anything.

**Every unusual situation is a state rather than an error**: `not-a-repo` for a zip download, `no-upstream` for
a local branch, `ahead` for someone with unpushed work, `diverged` for a fork that has its own commits. Each
gets its own sentence in the UI, because vague status text is what makes people ignore an update prompt.

**`incoming` lists the commits, not just a count.** "3 commits behind" tells you nothing about whether to bother;
three subjects tell you immediately.

**Apply is `merge --ff-only`, and refuses more often than it acts.** A dirty tree is refused because the person
most likely to press that button is someone editing Flight Deck itself. A diverged fork is refused rather than
merged — a merge commit nobody asked for, in someone's own fork, is far worse than a refusal. Nothing resets,
rebases or stashes, and a test asserts those words appear nowhere in the file. Dependencies are not installed and
the server is not restarted, because both would kill the process handling the request; the response says to do
both.

**The network is only touched when what we know is stale.** A local read is free and happens per launch; a fetch
happens at most every six hours, or on demand. The setting to turn it off is enforced on the server as well as
the client, so it means what it says.

Verified against real repositories rather than mocks — a bare remote and two clones covering all seven states
plus the two refusals, confirming `HEAD` was untouched in both. Mocked git would have proved nothing here, since
the whole point of asking git is that git is the source of truth.

## CONTRIBUTING.md

Written from the rules already in force rather than invented for the occasion: the branch prefixes, the
imperative-subject commit format, the dependency-justification rule, and the eight hard rules are the same ones
the maintainer works under, which is why CLAUDE.md is linked rather than paraphrased.

The section that matters most is "say what you ran it against". This project has a documented history of bugs
that typechecked, passed unit tests, and only failed on a real machine — `--verbose`, `GIT_ASKPASS`,
`ENAMETOOLONG`, the shell tool being named `PowerShell` — so "tests pass" is stated outright as insufficient
evidence, with the specific verification each area needs.

## Enter sends

Originally Ctrl+Enter sent and Enter inserted a newline, on the reasoning that prompts here are often several
lines and losing one to a stray Enter is infuriating. In practice the opposite cost was higher: every short
message needed two keys, and every chat interface the user works in sends on Enter. Reversed on request.

Enter sends, Shift+Enter (or Alt+Enter) makes a newline, and Ctrl/Cmd+Enter still sends for the muscle memory
it built. Two details that are easy to miss:

- **An IME composition Enter must not send.** Confirming a candidate would swallow the word being typed. The
  `isComposing` guard comes before the send, and a test asserts that ordering.
- **The commit box keeps Ctrl+Enter.** A commit body is genuinely multi-line, and committing is a git action
  rather than a message. Enter stays a newline there.

The hint beside the input now reads "Shift+Enter for a new line" rather than naming the send key: Enter sending
is discovered on the first message, whereas the newline has to be told.

## A blank screen from editing Flight Deck with Flight Deck

Using Flight Deck on its own repository, an agent added a delete-confirmation dialog to the chat row: it passed
`onConfirm={setConfirm}` but never declared the state and never rendered `<ConfirmDialog>`. `tsc` reported both
errors immediately — but **the dev server does not typecheck**. Vite hands files to esbuild, which strips types
and serves them, so the app booted, the sidebar threw `ReferenceError: confirm is not defined` on render, and
React unmounted the tree: a blank page with no visible error.

Two things follow from it.

**The sidebar now has a render test.** `test/chatInteractions.test.tsx` renders it with a chat and a sub-chat,
which fails loudly on exactly this class of mistake. Verified by reintroducing the bug and watching it fail with
the same ReferenceError before restoring.

**Editing the running app from inside itself is a real hazard**, and worth stating plainly rather than
engineering around: any half-finished client edit takes the window you are working in with it, and the recovery
is a terminal. `npm run typecheck` after an agent touches client code is the cheap guard; doing that work in a
second checkout is the safe one.

## Portability is now enforced, not trusted

Asked directly: why does the repository mention a specific drive and username at all, and would that stop anyone
else running the tool?

**It would not have.** Every occurrence was a comment, a test fixture or the project's own GitHub URL. Nothing
resolved a machine path at runtime — `platform.ts` composes every location from `homedir()` and this module's own
URL, and the audit confirmed not one absolute path literal outside `server/shells.ts`, where `C:\Windows` and
`/bin/sh` are OS constants rather than facts about a machine.

But three of those occurrences were worse than untidy:

**The captured sample leaked client work.** `docs/stream-sample.jsonl` is a real run, so it arrived carrying the
author's home directory, the installed plugin and skill list, and the names and paths of real client
repositories. Two tests read that file, so it was sanitised by substitution with a structural fingerprint —
record types, key sets and value kinds — asserted identical before and after. The tests that read it care about
shapes, not strings, and both still pass.

**A fixture path was quietly broken.** `path: 'E:\muhaz\flightdeck'` in a test contained `\f`, which JavaScript
reads as a formfeed, so the fixture's project path was `E:\muhaz<FF>lightdeck`. Harmless, since nothing touched
disk with it, but it is exactly the failure that makes a Windows path literal a bad idea in the first place.
Fixtures now use forward slashes.

**A real client identity was UI placeholder text.** The git identity fields suggested a client's name and email
address as examples. Now `your name` and `you@example.com`.

The durable part is `test/portability.test.ts`, which turns CLAUDE.md rule 8 from a convention someone has to
remember into a failing build. Nine assertions: no author name outside the repository link, no home-directory
path in shipped code, `platform.ts` composing rather than containing, absolute literals confined to the shell
module and only as OS constants, no assumed projects folder, a clean sample that is still a full capture, no
hardcoded URLs beyond a short allowed list, and a regression list of the client names that leaked once already.

It was written twice. The first version failed on four legitimate cases — the project's own URL, an
`example.com` fixture, a generic `/home/dev/` encoding fixture, and the test naming the terms it searches for.
A guard that cries wolf gets deleted, so the exceptions are named and justified rather than the thresholds
loosened, and the file excludes itself because it necessarily contains the strings it looks for.

Then it was verified by planting `const FALLBACK = 'C:\Users\muhaz\repos'` in a route: three separate assertions
caught it. Worth noting that the *first* attempt to plant it silently did nothing — the anchor string it replaced
did not exist in that file — and the run came back green. A verification that quietly fails to verify is the same
trap as a test that passes for the wrong reason, so the plant now asserts its own presence before the guard is
run.
"""

## The launcher is generated, and two bugs only showed up when it ran

A pinnable icon that starts the dev server and opens the browser. Three scripts, no dependencies —
`launch.mjs` runs it, `make-icon.mjs` builds an `.ico`, `make-shortcut.mjs` writes the platform launcher.

**Generated per machine, never committed.** A shortcut embeds the repository path, the node binary and the icon
path; committing one would be precisely the hardcoded-path problem the portability guard exists to prevent.
`.gitignore` covers `*.lnk`, `*.command` and `*.desktop`, and a test asserts that.

No dependencies on purpose: a launcher that needs `npm install` to have succeeded is no use on the day the
install is what broke.

Three behaviours worth having: it opens the tab instead of starting a second server if one is already up, so
double-clicking the icon twice is harmless; it waits for the client to actually answer before opening the
browser, because opening it immediately shows a connection error for the second or two Vite takes to bind and
that reads as "broken"; and closing the window stops the server, which is what people expect of something they
launched — hence `cmd /k` rather than `/c`, since the console is also the log.

**Vite binds only to `[::1]` on this machine.** The first version polled `http://127.0.0.1:5173` and gave up
after ninety seconds while the server was running perfectly. Measured rather than guessed: `curl 127.0.0.1`
returned nothing, `curl localhost` returned 200, and netstat showed a single `[::1]:5173` listener. Polling
`localhost` lets the resolver pick the family, and it is also the URL Vite itself prints.

**The shortcut looked perfect and did not work.** PowerShell single-quoted strings need no escaping for a double
quote, so the doubled form produced `node ""path""`. Reading the `.lnk` back with WScript.Shell showed exactly
that and it looked plausible; running it gave `Cannot find module`. Fixed to one pair.

Worth recording that the *first* attempt to verify this was itself wrong: running the command through Git Bash
mangles the quoting differently from Explorer, so it failed for a reason the real shortcut would not have had.
The faithful test was `Start-Process` on the `.lnk`, which is how Windows launches it — and that brought both
ports up and opened the browser.

**`~/Desktop` was the wrong place.** The desktop here is redirected to `~/OneDrive/Desktop`, which is a common
Windows setup, so the first shortcut landed in the home directory. Windows knows the answer, so it is asked:
`[Environment]::GetFolderPath('Desktop')` follows the redirection and handles a localised folder name too, with
`~/Desktop` kept as a fallback because a shortcut's location is not worth failing over.

The icon is an `.ico` built by concatenation rather than encoding: since Vista an ICO entry may hold PNG bytes
verbatim, so the three committed logo PNGs are wrapped with a six-byte header and a directory. Nothing is
re-encoded, which means the icon is exactly the artwork already in the repository, and a test walks the entries
to check each one really is a PNG inside the file's bounds.

## Shells belong to projects, not to sockets — reversing an earlier decision

*Update (rebuild): there is now one shell, not one per project; the detach-don't-kill behaviour below is unchanged. See "The rebuild".*

Reported from use: start a dev server in project A, switch to project B, start one there, and A's server is dead. It
looked like the second project had taken over the first.

It had not. Switching projects remounts the terminal, which closes its socket, and a closing socket killed the shell.
That behaviour was deliberate and documented — "a closed tab, a reload, or a dropped connection must take the shell
with it — otherwise it keeps running against the repo with nobody watching" — and it was wrong for the only thing this
terminal is really for. In a tool whose entire premise is working across twenty repositories at once, a shell that
cannot survive changing project is barely a shell.

So sessions are keyed by project and survive detachment. A closing socket now calls `detach`, which only stops
forwarding output; `dispose` happens on an explicit stop and on shutdown.

The reasoning that made the old rule right is kept rather than discarded: a process nobody can reach is a leak, and a
process you started, can see, and can stop is not. Every shell is now visible in the project it belongs to, with a
Stop button beside Clear and a "live" badge when the panel reattached to something already running — otherwise output
above the prompt looks like a bug rather than a server that kept going. `disposeAll` on shutdown is unchanged, and a
test asserts it.

Reattaching replays the shell's recent output, which is what makes it useful rather than merely alive: coming back to a
project shows its server still logging. Half a megabyte per session, trimmed from the front, sent as an ordinary output
message so the client needs no separate path — xterm renders escape codes identically whether they arrive live or from
a buffer. Twenty idle sessions cost ten megabytes at worst.

Two smaller decisions fell out. A second client attaching **takes over** rather than sharing, because two windows
interleaving keystrokes into one PTY reads as a haunted terminal — and `detach` takes the handlers it expects to
remove, so a socket closing late cannot silence the client that replaced it. Choosing a different shell profile
restarts the session, since picking another profile is a request for a different shell rather than for the old one to
carry on.

Verified against the reported scenario before writing any test: A's ticker went from 1 tick to 12 while a socket for B
was open and closed, reattached with `restored=true`, and B's output never appeared in A's.

**Three things went wrong in the tests, all mine rather than the code's.**

Cleanup deleted the temp working directory immediately after `dispose`, and Windows keeps a directory locked while it
is a live process's cwd — seven EBUSY failures that masked whether the assertions had passed at all. Removal now
retries briefly and gives up quietly.

Readiness waited for a `$` prompt. The default profile here is Windows PowerShell, whose prompt is `PS C:\...>`, so
every one of those waits timed out. Prompts, quoting and `echo` semantics all differ across PowerShell, cmd and bash,
so the tests now signal through a Node one-liner, which behaves identically in all three and is guaranteed present.

And the marker never matched: `console.log('TICK', n)` colourises the number, because node applies colour when stdout
is a TTY and a PTY is one — the output was `TICK <ESC>[33m2`. Concatenating into one token fixed it. That also
explained a second failure that looked unrelated, where a leaked session made a later test count three shells instead
of two: the leak came from a `dispose` sitting after the failing assertion instead of in `finally`.

---

### 2026-08-20 · Optional tools are detected where they are used, never installed

Pull request review needs the GitHub CLI, which this project does not ship. The obvious version — a
`postinstall` hook that notices `gh` is missing and offers to install it — is a trap, and worth writing down
so it does not get proposed again.

`npm install` is not a place you can ask a question. It runs non-interactively under `npm ci`, in CI and in
Docker, so a `y/n` there hangs a build with no output explaining why, and that is the first impression a new
contributor gets. "Install gh" is also not one command: winget or choco or scoop on Windows, brew on macOS,
dnf or pacman or a keyring-and-apt-source dance on Linux, several of them privileged. And it would not even
finish the job — `gh auth login` is a browser flow, so the automated half leaves the user at a prompt anyway.

So: **detect, and hand over the command.** The check happens when a feature needs the tool, which is the one
moment the user cares; the sidebar button stays enabled and the page explains itself, because a disabled
button with a tooltip is a dead end. The install button types the official command into the terminal the user
already has — visible, stoppable, consented to by the press — rather than spawning anything privileged behind
their back. `apt` is deliberately not offered: a three-command privileged sequence typed by a button is not
something anyone should accept on trust, so those machines get the documentation instead.

Installed and signed-in are separate states, because they fail differently: `gh` present but not logged in
fails as a permission error mid-request, and telling that user to install what they already have is how a
check loses their trust. `authenticated` is therefore three-valued — null when the tool is absent.

**The bug worth remembering.** The first version resolved commands with `existsSync` over `PATH`, exactly as
`shells.ts` does, and reported that this machine has no package manager — while `winget --version` printed
`v1.29.280`. `winget` lives at `%LOCALAPPDATA%/Microsoft/WindowsApps/winget.exe`, an **app execution alias**:
a zero-length reparse point that `stat` cannot resolve. Measured: `existsSync` false, `statSync` ENOENT,
`execFile` fine. Detection now spawns the command and lets the OS resolve it, treating ENOENT as "not
installed" and any other non-zero exit as an answer. Anything Store-installed has that shape, so this is not a
`winget` quirk — **`shells.ts` has the same blind spot for a Store-installed `wsl.exe`**, which is recorded
here rather than fixed blind, since the WSL detection it feeds is verified working on this machine.

And the failure this feature is most likely to produce is stated in the UI rather than left to be found: a
tool installed a minute ago is invisible to a server that started before it, because a process keeps the PATH
it started with — and a shell it spawns inherits that same environment. "Check again" will keep saying "not
found" until Flight Deck restarts, so the page says exactly that after the first re-check.

**Follow-up, same day: the manager list is per OS.** Asked whether one `winget` command could possibly serve
Windows, macOS and Ubuntu — it could not, and the answer exposed a real hole. The code already chose by
*manager* rather than by OS, which is the stronger test (a Mac without Homebrew gets no command instead of a
broken one), but it probed a single global list, so the first manager found won wherever it came from. MSYS2 and
Git Bash put `pacman` on PATH on Windows: that machine, without winget, would have been told
`sudo pacman -S github-cli` — no `sudo` to run it, in a package set that does not contain that package.

Now there is a table per platform, and only that platform's is probed. Native managers sit above Homebrew on
Linux because their updates arrive with the system's; `brew` never carries `sudo`, since it installs into its
own prefix and refuses to be run privileged; Arch and Alpine get `github-cli` rather than `gh`, which is what
the package is actually called there. An unrecognised platform gets no command at all rather than a guess.

The UI now names the manager beside the command — "Using winget, which is what this machine has" — because an
unexplained command is one the reader has to go and verify before trusting it, and that is the whole thing this
feature was trying to save them.

**Second follow-up: a page that offers a command hosts the terminal that runs it.** Reported immediately from
use — pressing "install" on the PR page switched to the workspace view and ran winget in the last project's
shell. The install worked; the feature still felt broken, because the reader was thrown out of the page they
were on into a project they had not asked for.

The terminal is now built once in `AppShell` and handed to whichever view is showing, so the PR page carries it
at the bottom. Same component, same session — a shell belongs to its project and outlives the panel, so nothing
is duplicated by rendering it in two places. Only one is ever mounted, since these are whole-pane views.

It renders in a `plain` variant there: no build trigger, no fast-forward. A terminal opened to install a
missing tool has no business offering to push an empty commit or move a branch pointer while it does. Clear and
Stop stay, because they are about the shell rather than the repository.

The general rule, written into `ToolGate`: nothing in the gate navigates. A page that offers to run a command
must host a terminal, and `runInTerminal` opens it wherever that page renders it.

**Third follow-up: a one-time code is lifted out of the terminal.** `gh auth login` printed `8FA9-3FF2` and
waited, and the code could not be copied — `Ctrl+C` in a terminal is SIGINT, so reaching for it kills the login
you are trying to finish. Reported from exactly that attempt.

So terminal output is scanned for a device-code prompt and the code is offered as a banner above the shell:
`Copy`, and `Copy and open sign-in` which also presses Enter — which is what the prompt is waiting for, and lets
the CLI open the browser through the OS handler rather than through a popup this page might not be allowed to
make. The URL is captured from the output rather than hardcoded, so an enterprise host sends you to its own, and
the link is the fallback for a session where the CLI cannot open anything (headless, or WSL with no display).

Three constraints shaped it. The clipboard write happens on a real button press, because a write triggered by a
pattern match has no user gesture behind it and browsers refuse those — and a toast claiming "copied" when
nothing was copied is worse than no toast, so both outcomes are reported. ANSI stripping is not optional: gh
prints the code bold, so a match against raw PTY bytes finds `8FA9-` and stops at the escape byte. And the scan
obeys the no-`setState`-per-chunk rule — the tail lives in a ref, the scan sits behind a cheap prefilter, and
React only hears about a code that differs from the one it has, which happens once per login.

The phrase "one-time code" is required rather than a bare `code:`; the first test fixture written for it used
the loose form and had to be corrected, because `npm error code ELIFECYCLE` would otherwise raise a banner in
the middle of a build.

### 2026-08-20 · Pasting a token beats driving a device-code flow through a terminal

The banner from the previous entry was not enough, and the report was blunt: signed in through the browser, came
back, still "not signed in"; restarted the app, tried again, and this time the banner had no link at all. Both
symptoms were real and only one of them was a bug.

The missing link was: gh prints the code and the `Press Enter to open <url>` line in separate PTY chunks, so the
first match had no URL — and the hook only replaced its state when the *code* changed, so the first answer won
permanently. It now also accepts the same code with a URL it did not have.

The failed sign-in was not a bug, and that is the point. The terminal showed `^C`: gh had been interrupted, so
it never polled GitHub, so authorising in the browser had nothing left to talk to. **That failure mode is
structural.** A device-code flow needs a long-lived interactive process, a code copied out of a terminal where
`Ctrl+C` means interrupt rather than copy, and a browser round trip the CLI does not own — and when any of it
goes wrong, the screen looks exactly the same as when it went right. No amount of presentation fixes a flow
whose success and failure are indistinguishable.

So the primary path is now a token: a link to GitHub's token page with gh's stated minimum scopes prefilled
(`repo`, `read:org`, `gist`), a password field, one button. It has no interrupt to survive, no clipboard to
fight, and it works over a connection where nothing can open a browser.

Handing a token to a local web app deserves care, so: **stdin, never argv** — argv is visible to anything that
can list processes. `gh` stores it in the system credential store, and Flight Deck keeps no copy anywhere: not
in `state.json`, not in a log, not in the response. Validated as a single line under 512 characters before gh
sees it, because a pasted-wrong token otherwise returns a confusing error about a token that was never sent. A
failure returns gh's own words, verbatim — a real 401 reads `error validating token: HTTP 401: Bad credentials`,
which is a sentence you can act on.

The terminal route is kept, demoted to "or run `gh auth login` in the terminal", for anyone who prefers the
CLI's own flow. The device-code banner stays too: it is generic, it is tested, and the next CLI to print a code
in that terminal will be caught by it.

### 2026-08-21 · One wrong character in a directory name broke three features

"When I open a new chat and refresh the page, that prev chat won't be visible." The chat was there. Its
transcript was there. The directory name we computed for it was not.

Claude Code files transcripts under `~/.claude/projects/<encoded cwd>/<sessionId>.jsonl`, and the encoding
replaces **every character that is not a letter or a digit** with a dash. We replaced only `[\/:]` — so any
project whose path contains an underscore resolved to a directory that does not exist. Four of the five projects
on this machine have one. The transcript was on disk the whole time, one character away.

The same wrong path is used by three features, and all three were broken in ways that each looked like their own
separate bug:

- **History replay** returned an empty array, so a refreshed chat showed the empty state and its conversation
  appeared lost.
- **The import dialog** said "no un-imported sessions for this folder" while four sat in the directory it failed
  to find — reported in the same message, as a second symptom of what turned out to be one cause.
- **Per-project usage from transcripts** silently under-reported, which is the worst of the three: it produced a
  number that looked plausible.

Fixed, and then made hard to break again in three layers, because this encoding is *observed rather than
documented* and will change again:

1. `transcriptEncode` now matches the CLI, and is tested against the shapes that actually occur — underscores,
   dots, spaces, and a drive prefix that must stay two dashes rather than being collapsed to one.
2. `resolveTranscriptDir` falls back to a case-insensitive match, because the CLI records `E--` or `e--`
   depending on how the shell spelled the drive. Windows resolves either for free; Linux would not, and this
   project has to run there.
3. `findTranscript` falls back to **scanning** for `<sessionId>.jsonl`. A session id is ours and unique, so the
   file is the transcript wherever the CLI decided to file it. Costs one readdir on a miss and nothing at all in
   the common case.

A test also asserts that all three readers go through the resolver, so a fourth reader cannot quietly compute the
path itself.

Verified live at each step: history 0 → 144 events, the import dialog 0 → 4 sessions, and transcript usage now
reporting for five projects rather than two.

The lesson worth keeping: the original comment on that function warned in detail about the *other* way to get
this wrong (collapsing runs) while being wrong itself. A comment explaining a derived format is not evidence
that the format was checked — only a fixture from a real machine is.

---

### 2026-12-17 · The rebuild: a workflow builder, not a git client

Flight Deck began as a console for twenty repos: pick one, chat, review the diff, commit. Over time it grew
a Changes panel with a diff renderer, staging, commit drafting, branches, stash, history, a cross-project
deck, branch and pull-request review, usage and cost accounting, attachments, session import, scripts, a
command palette, and a Lead-Engineer task page. The app has been rebuilt around a different job: **building and
running your own development workflows across the repos you import**. The five pages are Workflows, Projects,
Chat, Terminal, Settings.

**Why the per-project workspace, deck, PR and usage views were dropped.**

- They answered "what is happening in each repo", and an editor, a terminal and `gh` already answer that.
  Re-implementing git well is a large, never-finished job (most of this file's older entries are the evidence),
  and it was the part of the tool that least needed to be ours.
- The new purpose needs repos as *targets* — something a step acts on — not as things to inspect. Keeping the
  inspection surface would have made the app two products with one sidebar.
- Less code to understand in one sitting is a stated goal (hard rule 7). Roughly the whole git route surface,
  `server/review.ts`, `server/usage.ts`, `server/transcriptUsage.ts`, `server/workflow.ts`, `server/tasks.ts`
  and their tests went with the views.
- What was removed is not lost: it is in git history, and the safety rule that those features were built under
  (the agent never commits, pushes or switches branches) is kept.

**Why workflows are files, not rows in `state.json`.** One JSON file per workflow under
`~/.flightdeck/workflows/<uuid>.json`.

- A graph is the largest thing the user will own, and it will be rewritten on every node drag. Rewriting the
  whole state file (projects, chats, settings) to save a position is wasteful and makes every save a risk to
  the project list.
- A corrupt file then costs one workflow, not everything. The list skips a file it cannot parse and leaves it on
  disk to be looked at.
- A file can be read, copied to another machine, or committed to a repo by the user. That is the closest thing
  to an export this app needs, and no database is needed for it.
- The id is generated by the server and matched against a UUID pattern before it is used in a path, because a
  caller-supplied id would be a path.

*Would change it if:* workflows need querying across each other (run history, search), at which point one file
per workflow stops being the right unit for the history, though perhaps not for the definition.

**Why one chat bound to Flight Deck's own repo.** The chat page talks to Claude about Flight Deck itself: the
reserved project id `@flightdeck`, resolved server-side (`SELF_PROJECT_ID`, `resolveProject`) to the install
directory and never stored, since the install can move. Per-project chats existed to discuss each repo, which
is now the job of a workflow step (`agent`) rather than a conversation, and building the app is exactly the case
where you want Claude beside it. The `@` cannot appear in an id derived from a folder name, so it cannot
collide. The server routes still accept any imported project's id; the UI does not offer it.

**Why one universal terminal.** A single shell, keyed `'universal'` in `server/pty.ts`, started in the home
directory. A shell per project made sense when the project was the page you were on. Now no page is "about" one
repository, so a shell with no project has no better place to start than home, and one shell is easier to find
than twenty. The keep-running behaviour from the earlier terminal decisions is unchanged: closing the socket
detaches and the shell keeps going, so a dev server survives navigating away.

**What deliberately stays the same.** The stack, the `claude` CLI as the agent (spawned only in
`server/agent.ts`; the only shell spawn in `server/pty.ts`), the no-database rule, the token-only colour rule,
and the standing constraint from the earlier multi-agent decisions: **Flight Deck runs one `claude` session per
task and does not build its own orchestrator, message bus, worktrees or per-agent branches.** (The previous
Lead-Engineer Workflow page was an experiment in delegation inside one session. It was removed with the rest;
that decision is only kept as this constraint.)

**What was not built at the time.** The workflow node editor and the runner (the editor and the runner have since
been built; see the entries below). Then, the Workflows page listed, created and deleted workflows; nothing edited
a graph and nothing executed one. `shared/workflows.ts` declares the shape
(triggers `manual`/`webhook`/`schedule`, step kinds `agent`/`http`/`git`/`branch`/`note`) so the editor and runner
have a stable thing to be built on. A declared kind is not an implemented one.

**Leftovers, and what happened to them.** Several settings outlived the features they served
(`confirmLevel`, `commitSignoff`, `draftModel`, `restoreLastProject`, `lastProjectId`), as did `AppState.layout`.
A setting that controls nothing is a lie told in a settings page, so they were deleted from the contract and the
UI rather than left as inert rows; `state.json` gains a version and a one-time migration, and an old file's
leftover keys are simply ignored. `ToolGate`'s card was given a home: the GitHub section of Settings, which is
where signing in now lives. Still genuinely unused: `simple-git` in `package.json` and `GET /api/user`.

---

### 2026-12-17 · Workflow outputs vs. the no-push rule — RESOLVED, reading 2

**Status: decided by the owner, same day. Reading 2 applies, with the conditions set out at the bottom of this
entry. CLAUDE.md rule 6 has been rewritten to match, and the code is in.**

The intended example of a workflow ends: take a ticket, change a repo, check it, **push to GitHub and update
the ticket**. The standing hard rule (CLAUDE.md rule 6, and the 2026-08-18 entry "The agent never commits; the
human does") says the agent never commits, pushes or switches branches, and that no `push` route exists. A
workflow that ends in a push contradicts that as written.

The two readings, set out so the choice is informed:

1. **The rule stays, and the push is the human's.** A workflow runs up to the point where there is a change in a
   working tree and a drafted description, and stops. You review the diff and push from a terminal. "Update the
   ticket" can still be an `http` step, since that touches no repository. This costs the "one click, all the way"
   story and keeps the whole safety model (`git diff` as audit log, `git restore` as undo, no worktrees).
2. **The rule is narrowed for workflow steps.** A `git` step may commit and push, under conditions someone has to
   define: which branches (never the default branch?), whether a workflow must be explicitly marked as allowed
   to, whether the human approves each push in the UI, whether force and `reset --hard` stay absent regardless.
   This buys the full automation and gives up the property that nothing reachable by an agent can publish work.
   Note the workflow type already declares a `git` step kind with the comment "never a push"; that comment would
   be changed by this decision.

What is true either way: the Chat agent and any `agent` step keep their current permission modes; and the
only fast-forward outside this is the self-update of Flight Deck's own install.

**The decision, and the conditions it came with.**

The owner chose reading 2, in these words: *"you can add a trigger in the flow asking this option... before the
flow starts, i'll set yes or no, based on that can push to main and merge migration n all"*. So:

- **A switch, set before the run, per workflow.** `Workflow.allowPush`, off unless turned on, in the trigger
  inspector. It is **persisted rather than asked at start time**, and that is the whole reason it works: a
  schedule trigger fires with nobody at the keyboard, so a prompt would mean the unattended case — the case
  this exists for — could never finish.
- **Snapshotted when the run starts** (`Live.allowPush`), not read per step. A run executes under the
  permission it was armed with, so editing the switch mid-run cannot widen what is already going.
- **Main is allowed.** The owner asked for it explicitly. Not restricted to non-default branches, and merges
  are in scope.
- **Four operations, no more:** `branch` (`switch -C`), `commit`, `push --set-upstream` and `open-pr` through
  `gh`. Staging stays its own step, so what gets committed is something you drew.
- **Force-push, `reset --hard` and every other history rewrite stay absent**, armed or not. This was not asked
  for, and it is the line the decision does not cross: arming a workflow lets it publish work, never destroy
  work that cannot be got back. `test/gitWrites.test.ts` is there so the line cannot move by accident.

**What this gives up**, stated plainly because reading 1 listed it as the cost: it is no longer true that
nothing reachable by an agent can publish work. An armed workflow can push to main at 3am. What is left in its
place is the run log, `git log`, and the fact that arming is a deliberate per-workflow act rather than a
global setting.

*Decided by:* the owner, 2026-12-17.

---

### 2026-12-17 · A step's project may be a template, and a step may keep a conversation

**Decision.** Two changes to the `agent` step, both opt-in, both made for the same workflow that settled the
push question: an unattended run that picks up whatever ticket is assigned to you and works it in whichever
repository it belongs to.

**`projectId` may be a template.** It used to be a literal id chosen on the canvas, which meant the repository
was fixed when you drew the graph. A ticket decides the repository, so the alternative was a condition per
project fanning out to a near-identical agent step each — a graph that grows a branch every time a repo is
added. Now the field goes through the same template filler as the prompt, and what it resolves to is matched
by `state.resolveProjectRef` against the stored project list: exact id, then name, then id case-insensitively.

Rule 5 is untouched and this is the part worth being precise about: **the path still comes from the stored
project**. A template selects one of the projects already in `state.json` or it fails the step. It cannot name
a folder that is not on that list. An ambiguous name — two projects called the same thing — also fails, rather
than picking one, because guessing which repository to write to is exactly the thing that must not happen now
that a workflow can push.

**`continueProjectChat` keeps one chat per project.** The runner's comment used to say a synthetic chat was
right because "the run is not a conversation", and for a one-shot workflow it is. For this one it is wrong:
what the agent works out about a repository — how its migrations run, what its front end deploys to — is worth
more than the ticket that prompted it, and throwing it away every run means re-teaching it every run. Armed,
the step reuses `workflow:<projectId>`, claims the session id on the first turn and `--resume`s every turn
after.

**Costs, accepted.** The conversation grows without bound and nothing prunes it. Every step pointed at a
project shares one chat, so two workflows interleave in it. The chat is a real entry in `state.chats` and
`GET /api/chats?projectId=<id>` returns it, but the Chat page lists only the reserved `@flightdeck` project,
so there is no way to browse it in the UI — a gap, not a decision, and worth closing, because a conversation
an agent is accumulating unattended is exactly the one you want to read. Off by default, so none of this
happens to anyone who did not ask for it.

---

### 2026-12-17 · The workflow canvas is hand-built, not React Flow

**Decision.** The node editor draws its own canvas: pan, zoom, drag, ports, bezier edges and the connect gesture
are about a dozen small files in `client/features/workflows/editor/`. No React Flow, no other graph library.

**Why.**

- **No new dependency.** CLAUDE.md rule 7 asks for a reason for every dependency, and "it draws boxes and
  lines" is the reason a library would have given. React Flow brings its own stylesheet, store and node model
  to bend around our tokens (rule 1: no hardcoded colour) and our shape in `shared/workflows.ts`.
- **Small enough to read in one sitting.** The graph here is five step kinds, one trigger and edges. The code
  for that is smaller than the configuration needed to teach a general-purpose library our connection rules.
  A reader can follow a drag from pointer event to saved JSON without learning a framework.
- **Geometry and rules stay pure and testable.** `geometry.ts` (coordinate spaces, zoom about a point, edge
  paths, fit) and `graph.ts` (edits, what may connect to what, warnings) take plain values and return plain
  values, so `test/workflowGeometry.test.ts` and `test/workflowGraph.test.ts` run them with no DOM. The server
  validates the same shape in `server/workflowShape.ts`. A library would put these rules inside its own state.
- **The file is the model.** A workflow is one JSON file whose nodes already carry `position`; the canvas
  reads and writes exactly that, with no mapping layer between a library's node objects and ours.

**Cost accepted.** No minimap, no multi-select, no box-select, no edge rerouting, no auto-layout, and keyboard
and touch handling are only what was written. If those become needed, that is the moment to reconsider, with
this entry as the baseline. This decision is about drawing and editing only; the runner is the next entry.

---

### 2026-12-17 · The workflow runner: sequential, in-process, one agent session per agent step

**Decision.** A workflow runs in the server process, one step at a time, walking the graph depth first from the
trigger (`server/workflowRun.ts`, with the pure parts in `server/runLogic.ts`). Each run is a file under
`~/.flightdeck/runs/<workflowId>/<runId>.json`, the last 20 per workflow kept.

**Why sequential and in-process.** There is no queue, scheduler or second process because there is nothing to
schedule: one person pressing Run on one machine. Sequential execution makes `{{ steps.<name>.output }}` mean
something (the earlier step has finished) and makes the run panel a list in order. A branch follows only the side it chose.

**One agent session per agent step, and nothing else.** An `agent` step hands its prompt to one `claude` session
through `server/agent.ts` and waits. That is the standing rule (CLAUDE.md, "Do not build agent routing") applied
to the runner: the runner does not decide which agent runs, pass messages between agents, or run agents side by
side. A workflow is a script that calls one session at a time; it is not an orchestrator, and the step order
is the whole of its logic.

**A run outlives its HTTP stream.** The stream is a subscription: closing the tab detaches a listener and the run
carries on, and reopening attaches to the live run (`snapshot` first). The chat stream does the opposite and
kills its agent, which is right there (a chat is a conversation with someone watching). A workflow is something
you start and walk away from. The cost is that an unwatched run keeps spending until it finishes or is stopped;
Stop is explicit, and server shutdown stops every run so nothing is orphaned.

**A failed step ends the run.** The run is `failed` and nothing after runs. No retry and no continue-on-error:
either would need a policy per step, and a half-finished workflow that carried on past an error is harder to
reason about than one that stopped. Stop is a separate status (`stopped`) because it is not a problem, and the
step killed by a stop is `skipped`, not `failed`, for the same reason.

**A step cap instead of cycle detection.** The editor allows a cycle (a graph is just nodes and edges, and
refusing one would need rules the user cannot see). Detecting one statically cannot tell a loop that ends from
one that does not, so the run counts steps and stops at 200 (`RUN_LIMITS.steps`) with a message that says so.
It is a number the user can be told, where an undetected cycle is a hang.

**Triggers.** At the time of the runner, only the Run button started a run. Webhooks have since been built
(see "Webhook triggers" below), and so have schedule triggers (see "Schedule triggers" below).

**The git step is read and stage only.** `status`, `diff` and `stage-all`, through `server/git-exec.ts`, with the
folder resolved server-side from a project id (CLAUDE.md rule 5). It does not commit, push or switch branches.
**CLAUDE.md rule 6 is unchanged by this decision**, and "Workflow outputs vs. the no-push rule" above stays
open: nothing here is a step toward a push.

**Cost accepted.** No parallel steps, no retries, no resume after a server restart (a run in flight when the
server dies is lost, and its file keeps saying `running`), and a failed run cannot be continued from the failed
step.


## Webhook triggers

**What was decided.** `POST /hooks/<path>` starts a run of the workflow whose webhook trigger claims the path
(`server/routes/hooks.ts`). It is the one route on this server meant for a caller that is not the Flight Deck page,
so it has a longer doorway than the rest. The choices below are the ones someone will want to reverse later.

**No enable switch; the path field is the switch.** A trigger with a valid path is live, and one with an empty path
listens to nothing. A second control would be a second place for the state to disagree with the URL the inspector
shows. The cost: saving a path is enough to expose it, which is why the inspector says so beside the secret.

**A delivery during a run is refused, not queued.** The answer is 409 `BUSY`, the same one-run-per-workflow rule
the Run button has. A queue would hold deliveries, decide their order and decide what happens when the server
restarts; that is a scheduler, and CLAUDE.md says Flight Deck does not build one. A sender that retries gets
through once the run ends. The cost: a sender that does not retry loses the delivery, and nothing records that it
arrived.

**Any request carrying an `Origin` header is refused (403).** The server is on localhost, and localhost is reachable
from every tab the user has open, so a page could post a form to it and start an agent in a repository. A
real sender (GitHub, a CI job, `curl`, a tunnel) sends no `Origin`; a browser always does on a cross-site POST.
This is cheaper and stricter than an allow-list. The cost: a webhook can never be tested from a page's own
JavaScript.

**POST only.** A GET answers 405 with a sentence saying so, and never starts a run, because an `<img>` tag on any
page can send a GET. The 405 beats a 404 that would look like a typo in the path.

**The secret is optional.** The port is bound to `127.0.0.1`, so out of the box only this machine can reach it, and
forcing a secret on every trigger would make the local case worse for nothing. The moment a tunnel points at the
port, the secret stops being optional: the inspector says so, and has a Generate button. It is checked with
`timingSafeEqual`, accepted as a header or `?secret=`, and stripped (with `authorization`, `cookie` and
`proxy-authorization`) before any step can read the delivery, so a template cannot echo it into an API call.

**The body is read as text, then parsed.** The sender chooses the content type, and GitHub sends form-encoded by
default; Fastify's JSON parser would reject some deliveries before a workflow saw them. The catch-all parser is
registered inside the hooks plugin so it affects nothing else. The cost: a body that is neither JSON nor a form is
available only whole, as `{{ trigger.body }}`.

**A 3-second poll, not a second stream, for runs the page did not start.** The open editor asks
`GET /api/workflows/:id/runs` every 3 seconds and follows a run it finds. A stream for runs that do not exist yet
would need a channel per workflow and reconnect logic for one machine and one person. The cost: a webhook run can
appear up to 3 seconds late, and a run that starts and ends between two polls is shown from its file instead of
streamed.

**Still not built.** Parallel steps, retries, resuming a run after a server restart, a delivery queue and a log of
webhook deliveries. (Schedule triggers firing were on this list and are now built, below.) Reaching the endpoint
from the internet means pointing a tunnel at the port; Flight Deck does not open one.


## Schedule triggers

**What the rule was.** CLAUDE.md said Flight Deck has no scheduled or remote runs, and this file said adding
scheduled runs "would need a decision first". Until now a `schedule` trigger was stored and never fired.

**What was decided.** The owner asked for schedule triggers to work, and that request is the decision. This entry
records it so the rule is not quietly worn away. CLAUDE.md's wording is edited separately by the owner.

**What is now allowed.** An in-process timer (`server/schedule.ts`) that, once a minute, starts a run through the
same `startRun` the Run button uses. The run is one pass over one graph, like any other.

**What is still forbidden.** An orchestrator, a message bus between agents, worktrees or per-agent branches, remote
runs, a queue, and catch-up. None of those is implied by a timer calling `startRun`, and a change that wants one
needs its own decision.

**One timer re-armed from the clock, not an interval.** Each tick sets the next `setTimeout` to the next turn of
the minute (plus 250 ms). A 60 second interval drifts, and after a sleeping machine wakes it fires at whatever
second it happens to be. A per-workflow record of the last minute fired means a tick that lands twice cannot run a
workflow twice. The timer is `unref`'d so it is not what keeps the process alive, and it starts only after the
server is listening.

**Local time.** `0 9 * * 1-5` means nine in the morning where the person is. There is no timezone setting.

**No catch-up.** A minute that passes while Flight Deck is closed or the machine is asleep did not happen. Waking up
to a backlog of runs editing a repository is the behaviour nobody wants from a tool on their own laptop, and "it
runs when I am running" is something a person can hold in their head. The cost: a schedule is not a guarantee. A
job that must run exactly once a day should not depend on this.

**A busy workflow skips the minute.** If the last scheduled run is still going, `startRun` answers `BUSY`, the skip
is logged and nothing is held. Queueing it would make this a scheduler, which is the line CLAUDE.md draws. The same
one-run-per-workflow rule applies to the Run button and to webhooks.

**Cron is hand-written and shared.** `shared/cron.ts` is a parser of about sixty lines rather than a dependency
(CLAUDE.md rule 7). It reads a star, numbers, ranges, steps, comma lists and three-letter month and day names, and
refuses `@daily`-style macros, `L`, `W`, `#` and a seconds field, because accepting a rare form half-working is
worse than refusing it. Sunday is 0 or 7. When both day fields are restricted a day matches if either does, which
is cron's surprising rule and the one every other implementation follows; disagreeing with the crontab people
already know would be worse. It is shared with the client so the editor's "next fire times" come from the code
that fires, not a second copy that could disagree.

**A malformed expression is refused on save, and ignored by the timer.** `triggerProblem` rejects one with the
parser's sentence, because a schedule that quietly never fires is the worst thing a schedule can do. An empty one is
allowed, since that is a workflow still being written. The timer skips an unparseable expression without logging,
rather than once a minute.

**Verified.** A workflow scheduled for the next minute fired at exactly that minute, recorded `startedBy: schedule`
and produced exactly one run.

**Still not built.** Catch-up, a queue, retries, second-level or macro cron syntax, a timezone setting, and anything
firing while Flight Deck is closed.

## Step retries, interrupted runs, and run history

**Retries only where a failure can pass.** A `retries` count (0 to 5 extra attempts) exists on `agent` and `http`
steps and nowhere else. Those two fail for reasons that go away: a rate limit, a service that was restarting. A
`git` read or a `branch` condition fails the same way every time, so a retry there only delays the bad news. The cap
is 5 because past that it is not a retry, it is a loop, and the run already has a 200-step limit for loops. The waits
are fixed at 2s, 4s, 6s (2 seconds times the attempt number) and the inspector states them, because a step that sat
silent before reporting a failure would look hung. A stop ends the wait at once; waiting out a backoff for a run the
user has abandoned is the opposite of what the button means. Only the last attempt's output and error are kept, with
the count on the record: what failed three times in a row failed for one reason, and three copies of it is more reading
for no more information. A Claude step is started again from its prompt, not resumed. This is a retry of one step, not of a run, and not a "continue on error": a step that is
still failing after its retries ends the run as before. A failed scheduled run is still not run again.

**No resume, only an honest record.** A run holds a live `claude` process, and that process dies with the server, so
there is nothing to pick up. What was wrong was the record: a run was written only when it ended, so one the server
died under left no file at all, and a workflow that was halfway through editing a repository looked as though it had
never run. A run is now written when it starts, when each step starts and when each step ends, and at the next start
`recoverInterrupted` marks any file still saying `running` as `stopped`, and any step still `running` as `skipped` with
the output "Interrupted.". The message says nothing was resumed and the repository should be checked, because the step
it died in may have finished its work. Resuming would mean re-running a step that may already have changed the files.

**History is a list in the panel, not a page.** The server already kept the last 20 runs per workflow and
`GET /api/workflows/:id/runs` already listed them; nothing on the server API changed. Twenty rows are short enough to
read and long enough to find the one that failed yesterday, and the run panel is where the person already is. A page
would be a second place to look at the same run, and a navigation target for a thing opened from one workflow. While
an old run is being read the 3-second watcher does not replace it; a run that actually starts still does, because a
live run matters more than the one being read.

**Two bugs found on the way.** Pruning kept "the last 20" by sorting filenames, which are uuids, so it deleted runs in
a random order, the newest included; it now sorts by file write time. And `listRuns` now prefers a run's in-memory copy
over its file, since a run is on disk from its start and both exist at once.

### 2026-12-17 · Flight Deck's own commits have their own identity

**The problem.** An armed workflow can now commit and push (see "Workflow outputs vs. the no-push rule"). A commit
carries an author address, and some deployment hosts only build a commit whose author they recognise as a member of
the team. So the address on a commit Flight Deck makes can decide whether a deployment happens at all, and git's own
answer (whatever `user.email` says on that machine) may be the wrong one for that repository. A workflow whose push
silently builds nothing is worse than one that fails.

**Two ways to do it.** Write `user.name` and `user.email` into the repository's git config before committing, or pass
them for the one command with `git -c user.name=… -c user.email=… commit`. The first is the obvious reading of
"switch identity", and it is wrong for a tool that shares the repository with a person: it changes who the person's
own next commit is attributed to, and it leaves state behind that has to be put back, including when the run is
stopped or the server dies halfway. `-c` writes nothing. There is no repository or global config to restore, the
person's own identity is untouched, and the choice cannot be left in the wrong state because it is never stored in
git. That is why it won.

**What was built.** Settings holds up to 10 named identities and one selected, or "Let git decide", which is the
default and changes nothing. The selection is read once when a run starts, with `allowPush`, so editing it mid-run
cannot change who a running job commits as. An identity deleted after being selected resolves to nothing and git
decides; failing a run over a stale preference would punish the wrong thing. The server assigns the ids.

**What it does not change.** Which account pushes, and which account opens the pull request, is still whoever `gh` and
the stored git credentials are signed in as. The request that prompted all this was phrased as switching GitHub
account, and that turned out not to be the thing that was blocking anything — the author address was. Making the
account selectable as well would mean switching `gh` accounts around a run: machine-wide state, left behind when a
run stops or the server dies, with exactly the problems that ruled out writing the repository config. It stays out
until something actually needs it. None of this touches commits made in the terminal or by hand.

**Alongside it: `--allow-empty`.** A deployment triggered by a push needs a commit to push, and when a workflow
changed nothing, an empty commit is the only honest way to ask for one. A `commit` step may set `allowEmpty` (off by
default, commit only). It adds a commit and rewrites nothing, which is the line rule 6 draws, so it is allowed; it
still needs the workflow armed. `test/gitWrites.test.ts` now asserts on the real argv: no operation produces a
`--force`, `--hard` or `--amend`-style flag, `--allow-empty` appears only when asked and only on `commit`, and a commit
with a blank message is refused.

### 2026-12-17 · Groups: a box around steps, and nothing else

**The problem.** The ticket-to-PR workflow reached eleven nodes, five of which — branch, stage, commit, push,
open-pr — are one idea wearing five boxes. The owner drew what they wanted instead: four stages, one of them a
rounded container with the parts inside it. The graph was not too complicated; it was drawn at the wrong altitude.

**What a group is.** A box drawn around some steps, with a name, that can be collapsed to one node-sized box. It is
NOT a step. It lives in its own `groups` list on the workflow rather than in `steps`, and `server/workflowRun.ts`
never loads it, so no graph can behave differently for having one. Edges are stored between steps always: collapsing
changes where a line is drawn, never which steps are joined. `test/workflowGroups.test.ts` asserts that collapsing
leaves `steps` and `edges` deep-equal, which is the whole safety argument.

**A group has no position.** It is wherever its members are, and its box is derived from their bounds every render.
The alternative — storing a rectangle and keeping the members inside it — means two copies of the layout and a
permanent job of keeping them agreeing, with the failure mode of a box that has drifted off its contents. Collapsed,
the box keeps the same top-left, so shutting one moves nothing else on the canvas.

**Three smaller calls.** Deleting a group deletes the box and keeps the steps: a container that takes its contents
with it is a trap, and the undo does not undo the moment of thinking five configured steps are gone. Expanding drops
the `collapsed` key rather than storing `false`, so collapsing and expanding leaves the file byte-identical — open is
the absence of a decision. And a group that loses its last member is removed, because an empty group cannot be drawn,
and a box nobody can see is a box nobody can delete; it would sit in the file counting against the limit of 20 with
no way to reach it.

**The layout consequence, stated plainly.** Because collapsing moves nothing else, a group whose members are laid out
left to right leaves a hole the width of its members when it shuts. Stacking members vertically avoids that — the box
is one node wide either way, so a row of boxes stays a row — at the cost of the edges inside an expanded group
zigzagging, since ports are on the left and right. The stacked layout is what "Ticket to PR" uses.

### 2026-12-17 · A chat can build a workflow because Flight Deck is an MCP server to it

**The problem.** A chat is `claude` headless with its working directory set to a repository. It does not know Flight
Deck is running, where workflows are stored or what a step looks like, so asking it for a workflow got a file in the
repository describing what it would have built. The tool that would build it was one tab away and invisible to it.

**Three ways to close the gap, and why this one.**

- *Let it write `~/.flightdeck/workflows/*.json` itself.* It would be guessing the shape from nothing, writing outside
  the project it was started in, and skipping the check the editor's own save goes through. A file the editor refuses
  to open is the likely result.
- *Have it `curl` the HTTP API.* Better, but a shell command only guesses at a body, and the first thing it needs is a
  port and a permission to run `curl` at all.
- *Expose Flight Deck as an MCP server.* A tool schema teaches the shape where a command line only guesses, and the
  refusal text of a rejected write comes back as something the agent can read and act on. The tools also have names, so
  they can be pre-approved with `--allowedTools`. That matters more than it sounds: headless has no permission-prompt
  channel at all (API.md, "Permission modes"), so a tool that is not on the list is simply denied, and nothing a person
  could click would change that.

**No dependency.** MCP's streamable HTTP lets a server that never pushes to its client answer a POST with plain JSON.
That half is `initialize`, `ping`, `tools/list` and `tools/call` over JSON-RPC, a few dozen lines in `server/mcp.ts`,
so the SDK was not added (rule 7). Anything else is `-32601` rather than faked, and `GET /mcp` is a 405 because there
is no event stream.

**The safety line, as part of the decision.** There are six tools: help, list projects, list workflows, get a workflow,
create one, and replace a graph. There is no tool to run a workflow, to delete one or to arm one, and
`set_workflow_graph` refuses outright when the workflow's `allowPush` is already on. An armed workflow is read-only from
a chat. This is the other half of the narrowing of rule 6 earlier today: that decision rests on arming being a human act
at the keyboard, and an agent that could set `allowPush` on its own graph would make the switch decorative. As it stands
a chat may draft a graph that would push once the owner arms it, and its prompt says to tell them so; it may not change
what a workflow the owner already trusted will do. Writes go through the same `graphProblem` check as the editor, so a
refused one leaves the stored graph untouched.

**Two smaller calls.** `--strict-mcp-config` is not passed: it would hide the user's own MCP servers, which is where
the work a chat is asked to turn into a workflow often comes from. And a tool failure, including a crash, is returned
as a tool result with `isError: true` rather than an RPC error, because the agent can read a result and try again,
where an RPC error only ends the call.

**What it does not change.** Only Chat-page turns are given the tools; a workflow's own agent steps are not. Nothing is
queued or retried, and the Workflows page does not poll, so a graph written from a chat appears after a reload.

**What would change it.** A reason for a chat to run a workflow would reopen the line above and should be decided on
its own, not slipped in as a seventh tool. A client that needs server-sent events would mean writing the other half of
the transport, or finally paying for the SDK.
