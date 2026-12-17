# Flight Deck — design system

The source of truth is two files: `client/styles/tokens.css` (the light palette and everything that does not
change with the theme) and `client/styles/themes.css` (the dark override, the accents, density).
`client/styles/index.css` imports both and exposes them to Tailwind v4 in an `@theme inline` block, so
`bg-surface-1`, `text-text-muted`, `rounded-card` and friends are utilities over the same variables. If this
document and those files disagree, the files win — fix the document.

**Rule one: never hardcode a colour.** A hex or `rgb()` literal in a component is a bug. If a value you need
does not exist, add a token. (Known violations are listed at the end.)

---

## Principles

1. **Light first.** Flight Deck is a workbench you leave open beside an editor, and what it mostly shows is
   cards, lists, text and (eventually) a canvas. A white ground gives those the most contrast and the least
   noise. Dark is a second block of values for the same design, not a different one. New installs are light.
2. **Colour is information.** Green means succeeded or added, red means failed or removed, amber warns, blue
   informs. None of them is ever decoration. Status is carried by a word or an icon as well as colour, so a
   chip reads in grayscale.
3. **Separation by surface, not by shadow.** The ground is a hair off-white and cards are white, so a card
   reads as a card without a shadow. Shadows are then free to mean real elevation (menus, dialogs).
4. **Quiet motion.** Short, linear-ish, never springy.
5. **Honest empty and error states.** A page with nothing on it says what it is for and offers the next action;
   an error shows the real stderr.

---

## Tokens

### Surfaces and borders (`tokens.css`, light)

| Token | Value | Use |
|---|---|---|
| `--bg-base` | `#f7f8fa` | the app ground |
| `--surface-1` | `#ffffff` | cards, panels, dialogs |
| `--surface-2` | `#f1f3f7` | inset areas, hover on a card, skeleton rows |
| `--surface-3` | `#e7eaf0` | pressed or selected neutral |
| `--border-subtle` | `#e9ecf1` | divides things already grouped by space |
| `--border` | `#d3d8e2` | outlines a control the user can hit; clears 3:1 against both the ground and a white card |

### Text

Measured against `--surface-1`:

| Token | Value | Contrast | Use |
|---|---|---|---|
| `--text-primary` | `#13161d` | 16.8:1 | body and headings |
| `--text-secondary` | `#4d5564` | 8.1:1 | supporting text |
| `--text-muted` | `#6b7384` | 4.6:1 | timestamps, paths, hints |

Muted deliberately clears the 4.5:1 body threshold rather than the 3:1 floor for incidental text: in a light
UI the muted step is where timestamps and paths live, and those get read.

### Accent

Three jobs, three values, because one value cannot do all three:

| Token | Job |
|---|---|
| `--accent` | a **fill**, carrying `--accent-fg` text (white on `#6d28d9` is 7.0:1) |
| `--accent-bright` | the accent as **ink** on a surface: links, active icons, selected rails, the focus ring, the terminal cursor (7.0:1 on white) |
| `--accent-subtle` | the wash behind a selected row, light enough that primary text on it clears 4.5:1 |
| `--accent-hover` | the fill's hover state |
| `--accent-fg` | text on an accent fill; white in both themes |

In light mode the fill and the ink happen to be the same value. In dark mode they split, because a fill dark
enough to carry white text is too dark to read as ink on a near-black ground: `--accent` moves up one step and
`--accent-bright` up several (violet: `#7c3aed` fill, `#a78bfa` ink).

Seven accents ship in `themes.css`, each defined for both themes: `violet` (default), `cyan`, `blue`, `green`,
`amber`, `pink`, `red`. Each is chosen so white text clears contrast on its fill in light mode and its ink
reads on white. `green` and `red` are offered because people ask for them, but they are the two colours the
rest of the app spends on status, so choosing one blurs that distinction. That is why neither is the default.

### Accent, derived

Five values computed from `--accent` rather than written into every accent set, so adding an accent to
`themes.css` gets its gradient, glow, wash and edge colour for free and none of them can drift out of step
with the hue they belong to. `color-mix` in **oklab**, not sRGB: a perceptual space lifts every hue by the
same amount, where sRGB sends violet chalky and amber orange at the same percentage.

| Token | Value | Used for |
|---|---|---|
| `--accent-lift` | `--accent` mixed 78% with white (70% in dark) | The light stop of the gradient |
| `--accent-gradient` | `linear-gradient(135deg, --accent-lift, --accent-hover)` | Primary button, trigger node tile |
| `--shadow-accent` | a 16px accent-coloured drop at 30% (42%, no neutral drop, in dark) | Primary button, trigger tile, hovered card |
| `--wash` | `--accent` mixed to 13% transparent (24% in dark) | Corner blooms: sidebar foot, Workflows page, canvas, hovered card |
| `--edge` | `--accent` mixed 42% into `--border` (48% in dark) | Resting canvas edges and their arrowheads |

**`--wash` is the only deliberately transparent token in the system.** Every other tint is opaque because it
sits behind text and has to carry a contrast ratio. A wash sits behind nothing, pools in a corner, and has to
be able to fade into whatever surface is under it.

Where the washes are, and why each one: the **sidebar** gets one at its foot, so a tall column has somewhere
to end; the **Workflows page** gets one top-right, so a page that is mostly empty space has a direction; the
**canvas** gets a large one top-right and a small one bottom-left, so a field of dots is not uniform; a
**hovered card** gets one in its lower-right corner. None of them sits under body text.

The gradient and the glow appear on exactly two things — the primary button and the trigger node's tile —
because both say *this is where a run starts*, and saying it twice in the same voice is the point. The
gradient is dropped on hover so a press has somewhere to go, which flat-to-flat colour does not give you.

### Semantic

Ink values dark enough to read as text on a light surface, plus a `--fill-*` tint behind them.

| Ink | Light | Dark | Fill | Light | Dark |
|---|---|---|---|---|---|
| `--success` | `#15803d` | `#4ade80` | `--fill-success` | `#e7f6ec` | `#11301f` |
| `--warn` | `#b45309` | `#fbbf24` | `--fill-warn` | `#fdf0dd` | `#332411` |
| `--danger` | `#b91c1c` | `#f87171` | `--fill-danger` | `#fdeaea` | `#3a1a1a` |
| `--info` | `#1d4ed8` | `#93b4fd` | `--fill-info` | `#e8eefd` | `#16233f` |

Ink and fill are separate tokens because they have opposite jobs. The ink is a mark on a surface; the fill is
the surface behind it. Using the ink as a background fails contrast, which is why a tinted fill exists at all.

### Kind tints

One hue per kind of node, so a graph can be read by colour before it is read by word. Same ink-and-fill
pairing as the semantic set, and the same rule: the ink is a mark, the fill is the surface behind it.

| Ink | Light | Dark | Fill | Light | Dark | Used for |
|---|---|---|---|---|---|---|
| `--kind-agent` | `#6d28d9` | `#c4b5fd` | `--kind-agent-fill` | `#f1ecfe` | `#251c3f` | Claude steps |
| `--kind-http` | `#1d4ed8` | `#93b4fd` | `--kind-http-fill` | `#e8eefd` | `#16233f` | HTTP steps, webhook triggers |
| `--kind-git` | `#a21caf` | `#f0abfc` | `--kind-git-fill` | `#fbeafc` | `#331338` | git steps |
| `--kind-branch` | `#0e7490` | `#67e8f9` | `--kind-branch-fill` | `#e2f5f9` | `#0e2c33` | conditions, schedule triggers |
| `--kind-note` | `#6b7384` | `#9aa3b8` | `--kind-note-fill` | `#f1f3f7` | `#1b2130` | notes |

**These are category, never status.** No green, no red, no amber anywhere in the set, because those three
already mean succeeded, failed and warning. A node's tile says what it is; its mark says how it went, and the
two never use the same colour.

Drawn in one place — `client/features/workflows/kinds.ts` — as an icon and a pair of classes per kind, so the
canvas, the palette, the inspector and the workflow cards all show the same tile. The manual trigger is the
one exception: it takes `--accent-subtle`/`--accent-bright` rather than a hue of its own, because pressing Run
is the accent action and the commonest trigger reading as grey is what sent the list flat. The classes are written out
in full rather than built from the kind name, because Tailwind reads source text and not runtime strings.

### Marks

Three drawn marks, all in `currentColor`, so each takes the colour of whatever surface it lands on.

| Mark | File | Where |
|---|---|---|
| Flight Deck | `client/app/Mark.tsx` | Sidebar header, at 19px in `--accent-bright`; stays when the rail collapses |
| Claude | `client/shared/brands/ClaudeMark.tsx` | `agent` step tiles, the step palette, Settings → Defaults for new work |
| GitHub | `client/shared/brands/GitHubMark.tsx` | Sidebar account card (filled disc), Settings → GitHub |

The product mark is a rocket: body with the porthole knocked out by `fill-rule: evenodd`, two fins, and a
thrust trail, with the trailing parts at lower opacity so the climb has a direction. `public/favicon.svg` is
the same geometry with the default accent baked in, because a favicon is fetched outside the document and
cannot read a CSS variable; the PNG favicon stays behind it as a fallback. **If one changes, change both.**

The two brand marks exist because lucide ships none, and a cloud standing in for GitHub or a sparkle standing
in for Claude both said something vaguer than the truth — every `agent` step is Claude specifically. One path
each, hand-drawn, rather than a dependency. The Claude burst is eleven spokes at uneven angles and two
lengths; the unevenness is the character of the mark, and a tidy twelve-point asterisk reads as a snowflake.

A brand mark takes a `className` and nothing else, where a lucide icon takes `size`, `strokeWidth` and more.
`KIND_STYLE` therefore types its icons as the intersection, and callers pass only a class.

### Terminal

| Token | Light | Dark |
|---|---|---|
| `--term-bg` | `#11141b` | `#0d1017` (equal to `--bg-base`) |
| `--term-fg` | `#e6e9f0` | inherited |
| `--term-muted` | `#8b94a7` | inherited |
| `--term-selection` | `#2d3850` | inherited |

**The terminal is dark in both themes, on purpose.** Shells emit ANSI colours that other people chose for a
dark background. Rendered on white, yellow and cyan become illegible, and nothing in our control fixes that. So
in the light theme the terminal is a dark instrument panel inset into a light app, with its own tokens; in the
dark theme it only needs to stop being a separate plane, so `--term-bg` matches the ground. The xterm theme
object reads these four tokens (and `--accent-bright` for the cursor) off `document.documentElement`.
`--term-muted` is defined but is not yet exposed to Tailwind.

### Scrim and elevation

| Token | Light | Dark |
|---|---|---|
| `--scrim` | `rgb(16 24 40 / 0.28)` | `rgb(0 0 0 / 0.55)` |
| `--shadow-card` | `0 1px 2px rgb(16 24 40 / 0.04)` | `0 1px 2px rgb(0 0 0 / 0.3)` |
| `--shadow-raise` | `0 2px 8px … 0.06, 0 1px 2px … 0.04` | `0 2px 8px … 0.35, 0 1px 2px … 0.3` |
| `--shadow-popover` | `0 12px 32px … 0.12, 0 2px 6px … 0.06` | `0 12px 32px … 0.5, 0 2px 6px … 0.35` |

The light scrim is deliberately light and tinted with the neutral's blue cast: on a white app, a heavy black
wash reads as the lights going out. Light shadows are tinted the same way — a neutral-black shadow on a cool
palette looks like dirt. In dark mode shadows barely show against the ground, so they are heavier. `--shadow-card`
is a hairline; `--shadow-raise` is for something lifted (a hovered card); `--shadow-popover` is menus and dialogs.

### Dark theme

`[data-theme='dark']` in `themes.css` is not an inversion. Surfaces get **lighter as they rise**
(`#0d1017` → `#141822` → `#1b2130` → `#252d3f`), accents desaturate slightly, and text stops short of pure
white (`#f2f5fa`), all the opposite of what inverting would do. Semantic inks move up the ramp to stay readable
on near-black; the fills drop to deep tints.

---

## Typography

| Token | Value |
|---|---|
| `--font-ui` | Geist Variable, then the system UI stack |
| `--font-mono` | JetBrains Mono Variable, then the system mono stack |

Fonts are self-hosted from npm (`@fontsource-variable/*`), never fetched from a CDN, so the app renders
correctly with no network and a stalled font request cannot block first paint. Plus Jakarta Sans is also loaded
as the rounder alternative: switching is a one-line change to `--font-ui`. Anywhere `1`/`l`/`I` or `0`/`O` must
be told apart (paths, ids, hashes, terminal) uses the mono face, and ligatures are off in `code`, `pre`, `kbd`.
`.tabular` gives tabular numerals for anything that updates in place.

Base size and leading come from density, so the preference is one attribute and not a re-render:

| `data-density` | `--ui-font-size` | `--ui-line-height` |
|---|---|---|
| `comfortable` (default) | 14px | 1.55 |
| `compact` | 13px | 1.45 |

Density moves type and leading, not padding: squeezing padding alone makes a UI cramped, while a smaller type
scale on the same rhythm makes it dense. Body letter-spacing is `-0.003em`.

## Radius, motion

| Token | Value | Use |
|---|---|---|
| `--radius-card` | 10px | cards and panels |
| `--radius-control` | 8px | buttons, inputs, menu items inside a card |
| `--radius-chip` | 6px | the smallest chips and badges |

A nested radius is the outer radius minus the padding between them.

| Token | Value |
|---|---|
| `--duration-fast` | 120ms (hover, colour) |
| `--duration-panel` | 180ms (panels, collapse) |
| `--ease-panel` | `cubic-bezier(0.2, 0, 0, 1)` |

No spring or bounce, and no per-token text animation. `prefers-reduced-motion` collapses every animation and
transition to ~0ms in `index.css`.

## How the three preferences work

Theme, accent and density are three attributes on `<html>` (`data-theme`, `data-accent`, `data-density`), set by
`useSettings` from the server-stored settings. Changing one is an attribute write, so nothing re-renders.
`themes.css` selectors compose: `[data-theme='dark'][data-accent='violet']` overrides the accent for dark only.
Because the server validates each value against a fixed list, an unknown name can never reach the DOM and leave a
page that matches no rule.

---

## Layout

One sidebar, one page, nothing floating. `AppShell` renders the sidebar and whichever page `view` names.

- **Sidebar.** 236px, collapsing to a 64px icon rail (a `title` tooltip carries the label and its shortcut). It
  adds no token; everything below is an existing one.
  - **Ground.** A vertical gradient from `--surface-1` at the top to `--bg-base` at the bottom, with a
    `--border-subtle` right edge. A tall flat panel reads as a blank margin; this is the least that stops it.
  - **Header.** The product mark at 19px in `--accent-bright`, then the wordmark, 14.5px semibold at
    `-0.015em`, starting on the same vertical line as every icon below it (the rail gutter plus a row's own
    padding). The mark is drawn, not a raster: the PNG that was here first read as a sticker at this size,
    which is what a blurry 22px bitmap looks like. The collapse button is
    `--text-muted` and hidden (`opacity-0`) until the rail is hovered or it takes focus — the header is a
    wordmark, not a toolbar. Collapsed, it is always visible, because it is then the only way back.
  - **Groups.** Two labelled sections — **Build** (Workflows, Projects) and **Work** (Chat, Terminal) — then a
    `--border-subtle` hairline and Settings on its own. Labels are 10.5px semibold uppercase, `0.08em`,
    `--text-muted`. Collapsed, each label becomes a 24px hairline, so the grouping survives without text.
  - **Items.** 36px tall, 13px, `--text-secondary`; hover fills `--surface-2` and darkens the text to
    `--text-primary`. The active item is `--accent-subtle` behind `--accent-bright`, medium weight, 2.0 icon
    stroke (1.75 otherwise), plus a 3×16px `--accent-bright` rail mark in the gutter to its left, so the
    selected row reads as attached to the edge of the app. Marked with `aria-current="page"`.
  - **Shortcut hints.** `Alt 1`…`Alt 5` (`⌥1`… on a Mac) right-aligned in `--text-muted` at 10.5px, revealed on
    hover of that row only. They are real keys (`client/hooks/useNavShortcuts.ts`); a hint for a key that did
    nothing would be a lie.
  - **Footer.** The GitHub account `gh` is signed in as (or "Not signed in", or "Checking…") as a bordered
    `--surface-1` card: the GitHub mark in a 28px `--text-primary` disc, a caption in the group-label style
    over the account in `--text-secondary`, and a chevron. Opens Settings. Status is carried by the word,
    never by the icon alone. An accent wash pools at the foot of the rail
    (`radial-gradient` of `--accent-subtle`, 224px tall) so a tall column has somewhere to end.
- **Pages.** Each opens with a `PageHeader` (title, optional subtitle capped near 65 characters, actions on the
  right). The title is the only heading at its size: a page with two 24px headings has no entry point.
- **Settings** has four sections (General, Assistant, Terminal, Updates), each a column of `Card`s of `Row`s
  (`client/features/settings/controls/`: Card, Row, Choice, Picker, Stepper, Toggle).
- **Terminal** is a dark panel in a light page (see above).
- **Chat** is a single scrolling transcript with a prompt box under it. Prose streams inline; each tool call is a
  collapsible card; Markdown is rendered.

## The workflow canvas

`client/features/workflows/editor/`. Every value is an existing token; the canvas adds none.

- **Header.** One 56px row, left to right: back arrow, the name as a borderless input that shows its border on
  hover, the save badge, then a spacer, then `</>` (the stored JSON), **Run**, undo, redo and `⋮`. Run is the
  only primary button on the page, because running is the only thing here that touches a repository.
  - The **save badge** is `✓ Saved · 3m ago` when clean — a `--success` tick, the word, and when the file was
    last written. The tick is green because "on disk" is a success, one of the two things green may mean; it
    appears only in the clean state, so it never marks work still in flight as done. The other three states
    ("Unsaved changes", "Saving…", "Not saved" in `--danger`) show the word alone.
  - **`⋮`** holds what you do *to* a workflow rather than inside it: copy its id, and delete it behind a
    confirm. Everything that acts on the graph is on the canvas or in the inspector; a menu repeating them
    would be a second place to look for the same thing.
  - **`</>`** opens the stored JSON read-only, over a scrim, with its path and a copy button. Read-only on
    purpose: editing text the canvas also owns is two sources of truth. Its overlay is `z-40`/`z-50` — the
    editor floats the palette, inspector and run panel at `z-10` in the root stacking context, and a portalled
    dialog at `auto` opens underneath all three.

- **Surface.** A dot grid on the ground: `radial-gradient(var(--border) 1px, transparent 1px)`, the tile sized to
  twice the 8px snap grid and scaled with zoom, offset so dots sit where nodes snap. Panning moves the dots with
  the content.
- **Node cards.** `--surface-1` with a `--border` edge and `--radius-card`, no shadow (separation by surface).
  Selected is `--accent-bright` border plus an `--accent-subtle` ring. A `note` has a dashed border on
  `--surface-2` and no ports, so it reads as a label rather than a step. A step that is incomplete carries a
  small `--warn` dot, and the inspector lists the reason in words.
- **Ports.** Small circles half outside the card: an input on the left, an output on the right (a `branch` has
  two outputs, `true` and `false`). A port being connected to takes `--accent-bright`.
- **Edges.** Bezier curves in `--border` with an arrowhead; the selected or hovered edge is `--accent-bright`.
  An edge leaving a branch's `false` output is **dashed**; `true` is solid. A connection being dragged is a
  dashed ghost edge in `--accent-bright`; one that would be refused turns `--danger` and the refusal card says why.
- **Branch labels use weight, not colour.** `true` and `false` are told apart by dash pattern and by label
  weight (`true` is medium weight and secondary ink, `false` regular weight and muted ink). Green and red are semantic only (succeeded and failed), and a branch is a condition, not an outcome:
  a false branch is not a failure.

### Run panel and node status

A run adds no token.

- **Panel.** 340px wide beside the canvas, `--surface-1` with a `--border-subtle` left edge. One row per step in the
  order it ran: a status mark, the step name, its elapsed time, and the output in a mono block on `--surface-2` that scrolls
  inside the row. A failed step shows the real error detail, verbatim, with a copy button (CLAUDE.md rule 4).
- **Node marks.** A small mark at a node's corner: a check (succeeded), a cross (failed), a spinner (running)
  and a dash (skipped). The spinner is a rotation only.
- **Colour only for the outcome.** Check is `--success` and cross is `--danger`; those are the only coloured
  marks, and they carry a shape as well, so nothing relies on hue. Running uses `--text-secondary` and skipped `--text-muted`.
  A `stopped` run is not a failure and uses neither. Green and red remain semantic.
- **History button.** An `IconButton` with a clock-arrow icon in the panel header, before Stop and Close. Its label is
  "Earlier runs (N)" and becomes "Hide earlier runs" while open. It is absent when there is no run other than the one
  on screen.
- **History list.** Opens under the header as a list capped at 16rem high that scrolls, on `--surface-2` at 60%, with a
  `--border-subtle` bottom edge. One row per older run, newest first, hover to `--surface-2`: the same status mark as a
  step, "how long ago" in `--text-secondary` (12.5px) followed by how it started in `--text-muted` ("webhook",
  "schedule", "by hand"), and the duration at the right, tabular, 11.5px `--text-muted` (an ellipsis while it has no
  end). Picking a row closes the list and loads that run. No colour beyond the marks.
- **Attempts label.** In a step row, `--text-muted` 11px "N attempts", between the branch badge and the kind. Shown
  only when N is above 1.

### Step inspector: On failure

The `agent` and `http` forms end with an **On failure** select, the same select as the form's other fields: "No retry",
"Retry once", then "Retry 2 times" to "Retry 5 times". Its hint is `--text-muted` and states the waits outright
("Waits 2s, 4s between attempts.") with one sentence about the kind: a Claude session is started again from the prompt,
not resumed; an HTTP step counts any status outside 2xx as a failure. At "No retry" it reads "The run stops at the first
failure." The other step kinds do not have the field.

### Trigger inspector: webhook

A webhook trigger's inspector adds no token. Top to bottom:

- **Path** field, mono, with a hint: `--text-muted` "Served under /hooks/" when valid, `--danger` text when the
  value is not a valid slug, `--warn` text "Nothing listens until this has a path" when empty.
- **POST to**: the full URL in a copy block (mono, `--surface-2`, `--text-secondary`, a copy button on the right),
  shown once the path is valid.
- **Secret (optional)**: a password field with a Generate button beneath it. The hint changes with state: how to
  send the secret once one is set, a plain warning to set one before pointing a tunnel at the port when it is empty.
- **Try it**: a `curl -X POST` in the same copy block, with the `X-Flight-Deck-Secret` header included when a secret
  is set.
- Two notes in the inspector's note style: how templates read the body, and that Flight Deck listens on this
  machine only and refuses, rather than queues, a delivery that arrives mid-run.

There is no enable switch; the URL is live whenever the path is valid.

### Trigger inspector: schedule

A schedule trigger's inspector adds no token either.

- **Cron expression** field, mono, with a hint that changes with state: `--danger` carrying the parser's own
  sentence when the expression cannot be read, `--text-muted` "minute · hour · day of the month · month · day of
  the week" when it can, `--warn` "Nothing runs on its own until this has an expression" when empty.
- **Presets**: a wrapped row of four outlined chips (Every hour, Weekdays at 09:00, Every day at 18:00, Mondays
  at 08:30). Border `--border`, text `--text-secondary`, hover to `--surface-2` and `--text-primary`. Cron's five
  fields are the part nobody enjoys; a chip writes one for you to then edit.
- **Next**: the next three fire times, mono 12px on `--surface-2`, in this machine's own locale and time zone.
  This is the answer to "did I mean what I typed", which an expression alone never gives.
- One note: times are local, a schedule only fires while Flight Deck is running, and a minute that passes with it
  closed is skipped rather than caught up.

The run panel's status line gains a muted "from a webhook" or "on a schedule" (`--text-muted`) after the status,
following the run's `startedBy`. Below it, a **Payload** disclosure (a native `<details>`; summary in `--text-muted`,
12px) holds the delivered body in a capped code block. It is absent when the run has no `triggerBody`. Neither
uses colour for meaning.

## Shared UI primitives

`client/shared/ui/`, six files, ours (no component library):

| Primitive | What it is |
|---|---|
| `Button` | variants `primary`, `secondary` (default), `ghost`, `danger`; sizes via `size` |
| `IconButton` | a button with only an icon; takes a required `label`, used as its `aria-label` |
| `ConfirmDialog` | the one confirmation dialog. A `ConfirmRequest` carries `title`, a one-sentence `description` of the consequence, the `files` (or names) it applies to, a `confirmLabel`, and `tone: 'danger'` for anything unrecoverable |
| `EmptyState` | `title`, optional `hint`, optional `action`; centred in the space it fills |
| `Skeleton` | a pulsing `bg-surface-2` block. Used instead of a spinner so the frame renders at once and each region fills in on its own |
| `PageHeader` | `title`, optional `subtitle`, children as actions |

Radix (dialog, dropdown-menu, collapsible, tooltip) supplies behaviour under these; sonner supplies toasts.
Icons are `lucide-react`.

## Message channels

Each kind of message has one place, so the user learns where to look:

| Channel | For | Behaviour |
|---|---|---|
| Inline error with a copy button | a failed request the user is looking at | shows the real `message` and, below it, `detail` verbatim |
| Toast (sonner) | the result of an action that finished somewhere else | errors carry `detail` as the description |
| Empty state | nothing here yet | says what the page is for and offers the next action |
| Confirm dialog | anything that deletes or cannot be undone | names the thing being deleted |
| Server-waiting screen | the API is not up yet | shown before the shell mounts, with a slower hint after a delay |

**Never "Something went wrong."** If the server sent `{message, detail, code}`, show it.

## Performance rules

- Never `setState` per streamed chunk. Accumulate in a ref, flush on `requestAnimationFrame`.
- The xterm instance is created once per mount in a hook and disposed once; a re-render must never recreate it
  (that would close the socket). Font size and cursor blink are mutated on the live instance.
- Skeletons, not spinners, for first load.
- Server data is fetched where it is used and not mirrored into the store.

## Accessibility

- Focus is always visible: a 2px `--accent-bright` outline with 1px offset on `:focus-visible`. Never remove it
  without replacing it.
- Status is never colour alone: a word or icon accompanies it.
- Contrast ratios above are for the shipped light and violet values. When you add or change a token, re-check
  it against both `--surface-1` and the ground.
- Icon-only controls have an `aria-label`; the collapsed sidebar adds a `title`.

## Known departures from the rules (as of this rewrite)

These exist in the code and are bugs against rule one, listed so they get fixed rather than copied:

- `client/features/terminal/useTerminal.ts` carries hex fallbacks for the four terminal tokens (used before the
  stylesheet applies).
- `client/app/App.tsx` passes `theme="dark"` to sonner and a fixed `13px` font size; the toast surface colours do
  come from tokens, but the theme prop does not follow the setting.
- `--term-muted` has no Tailwind alias.
