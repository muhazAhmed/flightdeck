/**
 * Contracts shared by both halves of the app. The server imports these to build
 * responses, the client to consume them — so a shape can never drift between them.
 */

export type PermissionMode = 'acceptEdits' | 'plan' | 'bypassPermissions';

/**
 * Models offered in the picker. Ids are passed straight to `claude --model`, which also
 * accepts aliases — the full ids are used so a chat pins one model rather than drifting when
 * an alias moves.
 *
 * Omitting a model means the CLI's own default, which is what most chats should use.
 */
export interface ModelOption {
  id: string;
  label: string;
  /** One line on when to reach for it. */
  hint: string;
}

export const MODEL_OPTIONS: ModelOption[] = [
  { id: '', label: 'Default', hint: 'Whatever your CLI is configured to use' },
  { id: 'claude-opus-5', label: 'Opus 5', hint: 'Most capable — hard refactors, unfamiliar code' },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', hint: 'Faster and cheaper for well-specified work' },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5', hint: 'Quick edits and mechanical changes' }
];

export interface Project {
  id: string;
  name: string;
  /** Absolute path to the repo root. The only place a project path is trusted. */
  path: string;
  addedAt: string;
  defaultPermissionMode: PermissionMode;
}

export interface Chat {
  id: string;
  projectId: string;
  /** Set when this chat is a sub-chat; grouping only, no behavioural difference. */
  parentChatId: string | null;
  title: string;
  /** The `--session-id` UUID handed to the CLI. Also the transcript's identity. */
  sessionId: string;
  permissionMode: PermissionMode;
  /** Empty or absent means the CLI's default model. */
  model?: string;
  createdAt: string;
  lastMessageAt: string | null;
}

/** A shell this machine actually has, offered in the terminal's profile picker. */
export interface ShellProfile {
  id: string;
  label: string;
  /** Absolute path to the executable, or a bare name resolved from PATH. */
  path: string;
  args: string[];
  /** Caveat worth showing next to the option, e.g. how WSL treats the working directory. */
  note?: string;
}

// ─── Terminal transport ──────────────────────────────────────────────────────
// JSON both ways: costs a little throughput, saves inventing a framing scheme for resize and exit.

export type TerminalClientMessage =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number }
  /** Kill the project's shell. The only thing that does, now that a closing socket only detaches. */
  | { type: 'stop' };

export type TerminalServerMessage =
  | {
      type: 'ready';
      shell: string;
      shellId: string;
      cwd: string;
      scrollback: number;
      /** True when an already-running shell was reattached rather than a new one started. */
      restored: boolean;
    }
  | {
      type: 'output';
      data: string;
      /**
       * True for the buffered history replayed on reattach.
       *
       * The client renders it identically — xterm cannot tell — but it must not be *read* as if it were
       * happening now. A device-code banner revived from an old login would offer to press Enter into
       * whatever the shell is running today.
       */
      replay?: boolean;
    }
  | { type: 'exit'; code: number }
  | { type: 'error'; message: string; detail?: string };

/** Whoever git says you are, machine-wide. Shown in the sidebar footer. */
export interface UserInfo {
  name: string | null;
  email: string | null;
}

/**
 * A name and address Flight Deck can sign its own commits with.
 *
 * Stored in settings rather than written into any repository's git config: a workflow that commits
 * as somebody else should not change who you are the next time you commit by hand. The identity is
 * passed per commit (`git -c user.name=… -c user.email=…`), so nothing on disk is touched.
 *
 * This exists because the author's address decides things downstream. A host that only deploys
 * commits written by a member of its team will refuse one authored by an address it does not know,
 * however correct the code is — so the address a workflow commits under is part of whether the
 * deployment happens at all.
 */
export interface GitIdentity {
  /** Generated server-side. Settings reference an identity by this, never by name. */
  id: string;
  /** What to call it in the picker: "Work", "Personal". */
  label: string;
  name: string;
  email: string;
}

export type ThemeName = 'dark' | 'light';
export type AccentName = 'cyan' | 'violet' | 'blue' | 'green' | 'amber' | 'pink' | 'red';
export type Density = 'comfortable' | 'compact';

/**
 * User preferences. Persisted server-side in the same state file as projects, so they survive a
 * reload and are shared by every browser tab pointed at this server.
 */
export interface Settings {
  theme: ThemeName;
  accent: AccentName;
  density: Density;
  /** Terminal profile id from `ShellProfile`; empty means the best one detected. */
  terminalShell: string;
  terminalFontSize: number;
  terminalCursorBlink: boolean;
  /** Model for new chats. Empty means whatever the CLI is configured to use. */
  defaultModel: string;
  /** Permission mode given to projects as they are added. Existing projects keep theirs. */
  defaultPermissionMode: PermissionMode;
  /** Hard cap on turns per run, passed as `--max-turns`. 0 means no cap. */
  maxTurns: number;
  /** Ask git whether this install is behind its remote. The only reason anything is fetched on startup. */
  checkForUpdates: boolean;
  /** Identities Flight Deck may commit as. Empty until you add one. */
  gitIdentities: GitIdentity[];
  /**
   * Which of them a workflow's `commit` step signs with, by id.
   *
   * Empty — the default — means git decides, the same as running `git commit` yourself. Only
   * Flight Deck's own automated commits are affected: a commit you make in the terminal or by hand
   * still uses whatever your git config says, because this never writes to that config.
   */
  commitIdentity: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  accent: 'violet',
  density: 'comfortable',
  terminalShell: '',
  terminalFontSize: 12.5,
  terminalCursorBlink: true,
  defaultModel: '',
  defaultPermissionMode: 'acceptEdits',
  maxTurns: 0,
  checkForUpdates: true,
  gitIdentities: [],
  commitIdentity: ''
};

// ─── Project scripts ─────────────────────────────────────────────────────

/**
 * Where this install stands against its own remote.
 *
 * Deliberately expressed against `origin`, not against a hardcoded upstream: a fork compares with the
 * fork, which is what its owner actually pushes to and pulls from.
 */
export type UpdateState =
  | 'up-to-date'
  | 'behind'
  | 'ahead'
  | 'diverged'
  | 'no-upstream'
  | 'not-a-repo'
  | 'error';

export interface UpdateCommit {
  sha: string;
  subject: string;
  at: string;
  author: string;
}

export interface UpdateStatus {
  state: UpdateState;
  /** Branch the install is on, or null when detached or not a repository. */
  branch: string | null;
  /** Tracking ref, e.g. `origin/main`. */
  upstream: string | null;
  /** Commits on the remote that this install does not have. Newest first, capped. */
  incoming: UpdateCommit[];
  behind: number;
  ahead: number;
  installed: UpdateCommit | null;
  /** When the remote was last contacted, from the fetch head's mtime. Null if never. */
  lastFetchedAt: string | null;
  /** True when a working tree change would block a fast-forward. */
  dirty: boolean;
  /** git's own words when something could not be read. */
  detail: string | null;
}

// ─── Usage (per-project cost and quota) ──────────────────────────────────

/** External tools Flight Deck can use but does not ship. One id per tool, so a page names a capability. */
export type ToolId = 'gh';

/**
 * Whether an external tool is here, and what to do about it if not.
 *
 * `authenticated` is `null` for a tool with no login step, `false` for one that has it and is not logged in —
 * three states, because installed-but-not-logged-in fails as a permission error mid-request rather than as a
 * missing command, and telling that user to install what they already have is how a check loses their trust.
 */
export interface ToolStatus {
  id: ToolId;
  label: string;
  /** The binary, as it would be typed. */
  command: string;
  /** What is lost without it, in one sentence — shown where the feature is, not in a list of dependencies. */
  purpose: string;
  docsUrl: string;
  installed: boolean;
  version: string | null;
  path: string | null;
  authenticated: boolean | null;
  /** Who is logged in, when the tool reports it. Cosmetic. */
  account: string | null;
  /** The install command for THIS machine, or null when no package manager we recognise is present. */
  installCommand: string | null;
  /**
   * The package manager that command belongs to, e.g. `winget`.
   *
   * Shown beside the command so the user can see which of their managers it came from — the same tool is
   * `winget install --id GitHub.cli` on Windows and `sudo pacman -S github-cli` on Arch, and an unexplained
   * command is one you have to go and verify before you trust it.
   */
  installManager: string | null;
  authCommand: string | null;
  /**
   * Where to create a token for this tool, with the scopes it needs already selected.
   *
   * Signing in by pasting a token is the primary path: a device-code flow driven through an embedded terminal
   * has to survive a browser round trip the CLI does not own, and an interrupted one is indistinguishable from
   * a failed one.
   */
  tokenUrl: string | null;
  /** The tool's own words when a probe failed for a reason other than "not found". Never paraphrased. */
  detail: string | null;
}

/** A repository behind a project's `origin`. `host` is kept because an enterprise install is the same shape. */
export interface RepoRef {
  host: string;
  owner: string;
  repo: string;
  isGitHub: boolean;
}

export interface AppState {
  /** Bumped when stored data needs a migration on read. 2: the light-first rebuild. */
  version: number;
  /** Where the add-project picker reopens. Null until the user has browsed once — there
   *  is deliberately no default projects directory (see DECISIONS.md). */
  lastBrowsedDir: string | null;
  projects: Project[];
  chats: Chat[];
  /** Absent in a state file written before settings existed; defaults fill in. */
  settings?: Settings;
}

// ─── The agent stream, as the client sees it ─────────────────────────────────
// Raw `stream-json` from the CLI never reaches the browser; server/stream.ts
// translates it into exactly these. See API.md.

export interface SessionEvent {
  type: 'session';
  sessionId: string;
  model: string;
  cwd: string;
  permissionMode: string;
  tools: string[];
  /** MCP servers the CLI reported and whether each connected — how a task knows which browser tools exist. */
  mcpServers?: { name: string; status: string }[];
}

/** A user's message. Only produced by history replay — during a live run the client
 *  already knows what it just sent. */
export interface PromptEvent {
  type: 'prompt';
  text: string;
}

export interface TextEvent {
  type: 'text';
  delta: string;
}

export interface ToolStartEvent {
  type: 'tool_start';
  id: string;
  name: string;
  input: unknown;
  /** Non-null when the call came from a subagent, so the UI can nest it. */
  parentToolUseId: string | null;
}

export interface ToolResultEvent {
  type: 'tool_result';
  id: string;
  content: string;
  isError: boolean;
}

export interface TurnEndEvent {
  type: 'turn_end';
  stopReason: string | null;
}

export interface RateLimitEvent {
  type: 'rate_limit';
  status: string;
  /** Unix seconds. */
  resetsAt: number | null;
  rateLimitType: string | null;
}

export interface DoneEvent {
  type: 'done';
  isError: boolean;
  result: string | null;
  numTurns: number | null;
  durationMs: number | null;
  /** Notional API-equivalent cost. NOT money billed on a subscription. */
  costUsd: number | null;
  denials: unknown[];
  /** Tokens and model for this run, when the CLI reported them. */
  usage: RunUsage | null;
  /**
   * The CLI's own classification: `success`, or something like `error_max_turns` /
   * `error_during_execution`. The only machine-readable clue about *why* a run produced nothing.
   */
  subtype: string | null;
  /** Set when the failure came from the API rather than the CLI. */
  apiErrorStatus: string | null;
}

/**
 * What one run consumed.
 *
 * The four token counts are kept apart rather than summed because they are not comparable: a typical
 * run reads tens of thousands of cached tokens and writes a few hundred. Adding them produces a big
 * number that means nothing.
 */
export interface RunUsage {
  /** Canonical model id, e.g. `claude-opus-5`. The raw key can carry a suffix like `[1m]`. */
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}

export interface ErrorEvent {
  type: 'error';
  message: string;
  detail?: string;
}

/**
 * A specialist was started by the lead.
 *
 * `id` is the tool call that started it, which is also what every tool call the specialist makes carries as
 * `parentToolUseId` — so one id ties a lane together. `agentId` is the CLI's own handle for the same agent,
 * kept because a permission denial names the agent by that instead.
 */
export interface AgentStartEvent {
  type: 'agent_start';
  id: string;
  agentId: string;
  role: string;
  description: string;
  prompt: string;
}

/** What a running specialist is doing right now, as the CLI summarises it. */
export interface AgentProgressEvent {
  type: 'agent_progress';
  id: string;
  description: string;
  toolUses: number;
  totalTokens: number;
}

export interface AgentEndEvent {
  type: 'agent_end';
  id: string;
  status: string;
  /** The specialist's final report to the lead. */
  summary: string;
}

/** A tool call the CLI refused because nothing allowed it and a headless run cannot ask. */
export interface DeniedEvent {
  type: 'denied';
  toolName: string;
  message: string;
  /** The CLI's handle for the specialist that tried, or null for the lead. */
  agentId: string | null;
}

export type UiEvent =
  | PromptEvent
  | SessionEvent
  | TextEvent
  | ToolStartEvent
  | ToolResultEvent
  | TurnEndEvent
  | RateLimitEvent
  | DoneEvent
  | ErrorEvent
  | AgentStartEvent
  | AgentProgressEvent
  | AgentEndEvent
  | DeniedEvent;

// ─── Git ────────────────────────────────────────────────────────────────────

export interface DirEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** True when the directory is itself a git repo — the picker highlights these. */
  isRepo: boolean;
}

export interface BrowseResult {
  dir: string;
  parent: string | null;
  entries: DirEntry[];
}

// ─── Errors ─────────────────────────────────────────────────────────────────

/** Every failed request returns this shape, so the client has one error path. */
export interface ApiError {
  error: {
    message: string;
    /** Raw stderr from git/claude, verbatim. Never summarised. */
    detail?: string;
    code?: string;
  };
}
