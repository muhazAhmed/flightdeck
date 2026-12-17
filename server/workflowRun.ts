/**
 * Running a workflow: one graph, one pass, one step at a time.
 *
 * This is deliberately not an orchestrator. There is no queue, no scheduler, no second process and
 * no message bus — the loop below walks the graph in this process and, when it reaches an agent
 * step, hands the prompt to exactly one `claude` session and waits for it (CLAUDE.md, "Do not build
 * agent routing"). Nothing here commits, pushes or switches branches; the git step can only read or
 * stage, because those are the only operations the shape allows (rule 6).
 *
 * A run outlives the request that started it. The HTTP stream is a subscription: closing the tab
 * detaches a listener, it does not abort the work. Stopping is something a person asks for.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Chat, Project, UiEvent } from '@shared/types';
import {
  RUN_LIMITS,
  RUN_VERSION,
  summariseRun,
  type Run,
  type RunError,
  type RunEvent,
  type RunStep,
  type RunStepStatus,
  type RunSummary
} from '@shared/runs.js';
import { gitOperationWrites } from '@shared/workflows';
import type {
  AgentStepConfig,
  GitOperation,
  GitStepConfig,
  HttpStepConfig,
  TriggerKind,
  Workflow,
  WorkflowStep
} from '@shared/workflows';
import * as agent from './agent.js';
import { messageOf, runGh, runGit } from './git-exec.js';
import { stateDir } from './platform.js';
import * as state from './state.js';
import {
  evaluateBranch,
  fillTemplate,
  nextStepIds,
  putOutput,
  startStepIds,
  type RunContext,
  type TriggerPayload
} from './runLogic.js';

/** How long agent text is pooled before a chunk is sent on. The client batches again on a frame;
 *  this one keeps the SSE stream from carrying a message per token. */
const OUTPUT_FLUSH_MS = 60;

interface Live {
  run: Run;
  /** What arrived with the delivery that started this run, for `{{ trigger... }}`. */
  trigger?: TriggerPayload;
  listeners: Set<(event: RunEvent) => void>;
  /** Set while an agent step is in flight, so stopping can kill the process it is waiting on. */
  agentKey: string | null;
  /**
   * Whether this run's git steps may write. Snapshotted from the workflow when the run starts, not
   * read from disk per step: a run executes under the permission it was armed with, and editing the
   * switch mid-run cannot widen what is already going.
   */
  allowPush: boolean;
  /**
   * Who this run's commits are authored by, as `-c` arguments, or empty to let git decide.
   *
   * Snapshotted with `allowPush` and for the same reason: a run should finish under the identity it
   * started with. Nothing is written to any repository's config, so whoever you are when you commit
   * by hand is unchanged.
   */
  identity: string[];
  stopping: boolean;
}

/** Runs that are still going, by id. A finished run lives on disk, not here. */
const live = new Map<string, Live>();

// ─── Storage ────────────────────────────────────────────────────────────────

function runsDir(workflowId: string): string {
  return join(stateDir(), 'runs', workflowId);
}

/** Ids are generated here and never taken from a request — a caller-supplied id is a path. */
function isOurId(id: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(id);
}

function persist(run: Run): void {
  if (!isOurId(run.workflowId) || !isOurId(run.id)) return;
  const dir = runsDir(run.workflowId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${run.id}.json`), `${JSON.stringify(run, null, 2)}\n`, 'utf8');
  prune(run.workflowId);
}

/** Keep the last few runs per workflow. History is useful; an unbounded log of diffs is not. */
function prune(workflowId: string): void {
  const dir = runsDir(workflowId);
  if (!existsSync(dir)) return;
  // By write time, not by name. A run id is a uuid, so sorting the filenames sorted history into a
  // random order and deleted whichever runs happened to sort first — including the newest.
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ name, at: mtime(join(dir, name)) }))
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.name);
  const stale = files.slice(0, Math.max(0, files.length - RUN_LIMITS.history));
  for (const name of stale) {
    try {
      rmSync(join(dir, name));
    } catch {
      /* a file we cannot delete is not worth failing a run over */
    }
  }
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function readStored(workflowId: string, runId: string): Run | null {
  if (!isOurId(workflowId) || !isOurId(runId)) return null;
  const path = join(runsDir(workflowId), `${runId}.json`);
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return isRun(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isRun(value: unknown): value is Run {
  if (typeof value !== 'object' || value === null) return false;
  const run = value as Partial<Run>;
  return typeof run.id === 'string' && typeof run.workflowId === 'string' && Array.isArray(run.steps);
}

// ─── Reading runs ───────────────────────────────────────────────────────────

export function getRun(workflowId: string, runId: string): Run | null {
  return live.get(runId)?.run ?? readStored(workflowId, runId);
}

export function listRuns(workflowId: string): RunSummary[] {
  if (!isOurId(workflowId)) return [];
  const dir = runsDir(workflowId);
  const runs: Run[] = [];
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const parsed: unknown = JSON.parse(readFileSync(join(dir, name), 'utf8'));
        if (isRun(parsed)) runs.push(parsed);
      } catch {
        /* one unreadable run must not hide the rest */
      }
    }
  }
  // A run is written to disk when it starts as well as when it ends, so the copy in memory is the
  // newer one whenever both exist: it wins.
  const byId = new Map(runs.map((run) => [run.id, run]));
  for (const entry of live.values()) {
    if (entry.run.workflowId === workflowId) byId.set(entry.run.id, entry.run);
  }
  return [...byId.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map(summariseRun);
}

export function runningRunId(workflowId: string): string | null {
  for (const entry of live.values()) {
    if (entry.run.workflowId === workflowId) return entry.run.id;
  }
  return null;
}

/** Attach to a live run. Returns null if it has already finished — read it from disk instead. */
export function subscribe(runId: string, listener: (event: RunEvent) => void): (() => void) | null {
  const entry = live.get(runId);
  if (!entry) return null;
  entry.listeners.add(listener);
  listener({ type: 'snapshot', run: entry.run });
  return () => entry.listeners.delete(listener);
}

export async function stopRun(runId: string): Promise<boolean> {
  const entry = live.get(runId);
  if (!entry) return false;
  entry.stopping = true;
  if (entry.agentKey) await agent.abort(entry.agentKey);
  return true;
}

/**
 * Close the books on runs this process never finished.
 *
 * A run holds a live `claude` process, so there is nothing to resume — the work it was doing ended
 * with the process that was doing it. What can be fixed is the record: a file still saying
 * `running` when no run is running is a lie the UI would show forever, and leaving nothing at all
 * (what happened before runs were written at their start) is worse, because a workflow that was
 * halfway through editing a repository looked like it had never run.
 */
export function recoverInterrupted(log?: (message: string) => void): number {
  const root = join(stateDir(), 'runs');
  if (!existsSync(root)) return 0;
  let repaired = 0;

  for (const workflowId of readdirSync(root)) {
    if (!isOurId(workflowId)) continue;
    const dir = join(root, workflowId);
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      let run: Run;
      try {
        const parsed: unknown = JSON.parse(readFileSync(join(dir, name), 'utf8'));
        if (!isRun(parsed) || parsed.status !== 'running') continue;
        run = parsed;
      } catch {
        continue;
      }
      run.status = 'stopped';
      run.endedAt = new Date().toISOString();
      run.error = {
        message: 'Flight Deck stopped while this run was going.',
        detail:
          'The run ended with the process that was running it. Nothing was resumed: a step that was in flight may have finished its work, so check the repository before running it again.'
      };
      for (const step of run.steps) {
        if (step.status === 'running') {
          step.status = 'skipped';
          step.endedAt = run.endedAt;
          step.output = step.output || 'Interrupted.';
        }
      }
      writeFileSync(join(dir, name), `${JSON.stringify(run, null, 2)}\n`, 'utf8');
      repaired += 1;
      log?.(`runs: marked "${run.workflowName}" (${run.id}) as interrupted`);
    }
  }

  return repaired;
}

/** Stop everything on shutdown: an orphaned agent keeps editing a repo nobody is watching. */
export async function shutdownRuns(): Promise<void> {
  await Promise.all([...live.keys()].map((id) => stopRun(id)));
}

// ─── Running ────────────────────────────────────────────────────────────────

function emit(entry: Live, event: RunEvent): void {
  for (const listener of entry.listeners) listener(event);
}

function clip(text: string): string {
  if (text.length <= RUN_LIMITS.output) return text;
  return `${text.slice(0, RUN_LIMITS.output)}\n… truncated at ${RUN_LIMITS.output} characters.`;
}

interface StepOutcome {
  status: RunStepStatus;
  output: string;
  error?: RunError;
  branchTaken?: 'true' | 'false';
  attempts?: number;
}

/**
 * Start a run. Returns the run immediately; it continues in the background.
 *
 * One at a time per workflow: two passes over the same graph would edit the same repository through
 * two agents at once, which is the thing this app exists not to do. A webhook that arrives mid-run
 * is refused with BUSY rather than queued — a queue is a scheduler, and this is not one.
 */
export function startRun(
  workflow: Workflow,
  delivery?: { kind: TriggerKind; payload?: TriggerPayload }
): { run: Run } | { problem: string; code?: string } {
  if (runningRunId(workflow.id)) return { problem: 'This workflow is already running.', code: 'BUSY' };

  const run: Run = {
    id: randomUUID(),
    workflowId: workflow.id,
    workflowName: workflow.name,
    version: RUN_VERSION,
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    steps: [],
    startedBy: delivery?.kind ?? 'manual',
    ...(delivery?.payload ? { triggerBody: clip(delivery.payload.body) } : {})
  };
  const entry: Live = {
    run,
    trigger: delivery?.payload,
    listeners: new Set(),
    agentKey: null,
    allowPush: workflow.allowPush === true,
    identity: commitIdentityArgs(),
    stopping: false
  };
  live.set(run.id, entry);
  // Written now, not only at the end. A run that the server dies under used to leave nothing at
  // all, so a workflow that was halfway through editing a repository looked like it had never run;
  // `recoverInterrupted` turns this record into an honest "interrupted" on the next start.
  persist(run);
  void execute(workflow, entry);
  return { run };
}

async function execute(workflow: Workflow, entry: Live): Promise<void> {
  const { run } = entry;
  const context: RunContext = { steps: {}, trigger: entry.trigger };
  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  const queue = startStepIds(workflow.edges);

  if (queue.length === 0) {
    finish(entry, 'failed', {
      message: 'Nothing is wired to the trigger.',
      detail: 'Draw an edge from the trigger to the first step, then run it again.'
    });
    return;
  }

  let executed = 0;
  while (queue.length > 0) {
    if (entry.stopping) {
      finish(entry, 'stopped');
      return;
    }
    const stepId = queue.shift();
    if (!stepId) continue;
    const step = byId.get(stepId);
    // An edge to a step that no longer exists is a graph the editor would not have saved; ignoring
    // it is better than failing a run over a node someone deleted mid-edit.
    if (!step) continue;

    if (executed >= RUN_LIMITS.steps) {
      finish(entry, 'failed', {
        message: `This run stopped after ${RUN_LIMITS.steps} steps.`,
        detail: 'A path through the graph is looping back on itself. Check the edges out of each branch.'
      });
      return;
    }
    executed += 1;

    const record: RunStep = {
      stepId: step.id,
      name: step.name,
      kind: step.kind,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      output: ''
    };
    run.steps.push(record);
    emit(entry, { type: 'step-start', step: record });
    // Also written here, so a run the server dies under names the step it died in. That step is
    // the one whose work you have to go and look at.
    persist(run);

    const outcome = await runWithRetries(step, context, entry, record);

    // Killing an agent mid-sentence makes it report a failure. It did not fail, it was stopped, and
    // a log full of red for a button the user pressed themselves is a lie.
    if (entry.stopping && outcome.status === 'failed') {
      outcome.status = 'skipped';
      outcome.error = undefined;
      outcome.output = outcome.output || 'Stopped.';
    }

    record.status = outcome.status;
    record.output = clip(outcome.output);
    record.endedAt = new Date().toISOString();
    if (outcome.error) record.error = outcome.error;
    if (outcome.branchTaken) record.branchTaken = outcome.branchTaken;
    if (outcome.attempts) record.attempts = outcome.attempts;
    putOutput(context, step.name, record.output, record.status);
    emit(entry, { type: 'step-end', step: record });
    // Written again after every step. The point of keeping an interrupted run is knowing what it
    // had already done to a repository before it stopped, and a file holding only "it started"
    // answers nothing.
    persist(run);

    if (entry.stopping) {
      finish(entry, 'stopped');
      return;
    }
    if (outcome.status === 'failed') {
      finish(entry, 'failed');
      return;
    }

    // Depth first: a fan-out runs its first path to the end before starting the second, which is
    // what reading the canvas left to right suggests will happen.
    queue.unshift(...nextStepIds(workflow.edges, step.id, outcome.branchTaken));
  }

  finish(entry, 'succeeded');
}

function finish(entry: Live, status: Run['status'], error?: RunError): void {
  const { run } = entry;
  run.status = status;
  run.endedAt = new Date().toISOString();
  if (error) run.error = error;
  // A step still marked running means the run was stopped underneath it; say so rather than
  // leaving a spinner in the log forever.
  for (const step of run.steps) {
    if (step.status === 'running') {
      step.status = status === 'stopped' ? 'skipped' : 'failed';
      step.endedAt = run.endedAt;
      if (status === 'stopped') step.output = step.output || 'Stopped.';
    }
  }
  persist(run);
  emit(entry, { type: 'run-end', run });
  entry.listeners.clear();
  live.delete(run.id);
}

/** How many extra attempts a step asked for, clamped to something that is still a retry. */
function retriesFor(step: WorkflowStep): number {
  const asked = step.kind === 'http' || step.kind === 'agent' ? (step.config.retries ?? 0) : 0;
  if (!Number.isFinite(asked)) return 0;
  return Math.min(Math.max(Math.trunc(asked), 0), RUN_LIMITS.retries);
}

/**
 * Run a step, and try again if it failed and was told to.
 *
 * Only the last attempt is kept, and the count goes on the record — see `RunStep.attempts`. A stop
 * ends the retrying immediately: waiting out a backoff for a run the user has already abandoned is
 * the opposite of what the button means.
 */
async function runWithRetries(
  step: WorkflowStep,
  context: RunContext,
  entry: Live,
  record: RunStep
): Promise<StepOutcome> {
  const retries = retriesFor(step);
  let outcome = await runStep(step, context, entry, record);

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    if (outcome.status !== 'failed' || entry.stopping) break;
    const wait = RUN_LIMITS.retryDelayMs * attempt;
    emit(entry, {
      type: 'step-output',
      stepId: record.stepId,
      chunk: `\n[attempt ${attempt} failed — trying again in ${wait / 1000}s]\n`
    });
    if (!(await sleepUnlessStopped(wait, entry))) break;
    record.attempts = attempt + 1;
    outcome = await runStep(step, context, entry, record);
  }

  if (record.attempts !== undefined) outcome.attempts = record.attempts;
  return outcome;
}

/** Wait, unless the run is stopped first. False means it was. */
async function sleepUnlessStopped(ms: number, entry: Live): Promise<boolean> {
  const step = 100;
  for (let waited = 0; waited < ms; waited += step) {
    if (entry.stopping) return false;
    await new Promise((resolve) => setTimeout(resolve, Math.min(step, ms - waited)));
  }
  return !entry.stopping;
}

async function runStep(
  step: WorkflowStep,
  context: RunContext,
  entry: Live,
  record: RunStep
): Promise<StepOutcome> {
  switch (step.kind) {
    case 'note':
      // A note is for people. Reaching one is not an error, and running it is not a thing.
      return { status: 'skipped', output: fillTemplate(step.config.text, context) };
    case 'branch':
      return runBranch(step.config, context);
    case 'git':
      return runGitStep(step.config, context, entry);
    case 'http':
      return runHttpStep(step.config, context, entry);
    case 'agent':
      return runAgentStep(step.config, step.name, context, entry, record);
  }
}

function runBranch(config: Parameters<typeof evaluateBranch>[0], context: RunContext): StepOutcome {
  const result = evaluateBranch(config, context);
  if ('problem' in result) {
    return { status: 'failed', output: '', error: { message: result.problem, detail: result.detail } };
  }
  const operator = config.operator ?? 'equals';
  return {
    status: 'succeeded',
    branchTaken: result.taken,
    output: `${result.taken}\n\nleft: ${result.left || '(empty)'}\noperator: ${operator}\nright: ${result.right || '(empty)'}`
  };
}

/**
 * Which project a step runs in.
 *
 * The configured id goes through the template filler first, so a triage step can choose the
 * repository. What comes out is matched against the stored project list; a path is never built from
 * it (rule 5), so the worst a bad template can do is fail the step.
 */
function stepProject(
  projectId: string | undefined,
  context: RunContext
): { project: Project } | { problem: string } {
  const ref = fillTemplate(projectId, context).trim();
  if (!ref) return { problem: 'This step has no project.' };
  return state.resolveProjectRef(ref);
}

async function runGitStep(config: GitStepConfig, context: RunContext, entry: Live): Promise<StepOutcome> {
  const found = stepProject(config.projectId, context);
  if ('problem' in found) return { status: 'failed', output: '', error: { message: found.problem } };
  const project = found.project;
  const operation = config.operation ?? 'status';

  // The gate. Everything that writes stops here unless the workflow was armed before it started.
  if (gitOperationWrites(operation) && !entry.allowPush) {
    return {
      status: 'failed',
      output: '',
      error: {
        message: `This workflow is not allowed to ${operation === 'open-pr' ? 'open pull requests' : `git ${operation}`}.`,
        detail:
          'Writing to a repository is off until you turn it on for this workflow: open it, select the trigger, and switch on "Let this workflow push". It is off by default and per workflow on purpose.',
        code: 'PUSH_NOT_ALLOWED'
      }
    };
  }

  const message = fillTemplate(config.message, context).trim();
  const branch = fillTemplate(config.branch, context).trim();

  if (operation === 'open-pr') return openPullRequest(project, message, branch);

  // The path comes from the stored project, never from the request: rule 5.
  const args = gitArgs(operation, message, branch, config.allowEmpty === true);
  if ('problem' in args) return { status: 'failed', output: '', error: { message: args.problem } };

  // The identity goes in front of the subcommand, where `git -c` wants it, and only on a commit —
  // no other operation records who did it.
  const argv = operation === 'commit' ? [...entry.identity, ...args.argv] : args.argv;

  const result = await runGit(project.path, argv);
  if (!result.ok) {
    // `git commit` exits non-zero when there was nothing to commit, which is an outcome and not a
    // failure: a run that found no changes should carry on and say so.
    const nothing = operation === 'commit' && /nothing to commit|no changes added/i.test(messageOf(result));
    if (nothing) return { status: 'succeeded', output: 'Nothing to commit — the working tree is clean.' };
    return {
      status: 'failed',
      output: result.stdout,
      error: {
        // `operation`, not argv[0]: an identity prefix would otherwise report "git -c failed".
        message: `git ${operation} failed in ${project.name}.`,
        detail: messageOf(result) || undefined,
        code: result.code === null ? undefined : String(result.code)
      }
    };
  }

  if (operation === 'stage-all') {
    const after = await runGit(project.path, ['status', '--porcelain']);
    return { status: 'succeeded', output: after.stdout.trim() || 'Nothing to stage.' };
  }
  return {
    status: 'succeeded',
    output: result.stdout.trim() || messageOf(result) || `Nothing from git ${operation}.`
  };
}

/**
 * The one chat a project's workflow steps share, created on first use.
 *
 * One per project rather than one per step, deliberately: the context worth keeping is about the
 * repository — how its migrations run, how its front end deploys — not about which node in which
 * graph asked. Two workflows pointed at one project therefore share a conversation, which is the
 * point and also the cost.
 *
 * It is a real entry in `state.chats`, so `GET /api/chats?projectId=<id>` returns it and its
 * transcript is on disk like any other. The Chat page does NOT show it — that page lists only the
 * reserved `@flightdeck` project — so a conversation an agent is accumulating unattended is readable
 * but not yet browsable. Worth closing: it is exactly the conversation you would want to look at.
 */
function workflowChatFor(project: Project, config: AgentStepConfig): Chat {
  const id = `workflow:${project.id}`;
  return state.update((current) => {
    const existing = current.chats.find((chat) => chat.id === id);
    if (existing) return existing;
    const chat: Chat = {
      id,
      projectId: project.id,
      parentChatId: null,
      title: `${project.name} · workflows`,
      sessionId: randomUUID(),
      permissionMode: config.permissionMode ?? project.defaultPermissionMode,
      model: config.model?.trim() || undefined,
      createdAt: new Date().toISOString(),
      lastMessageAt: null
    };
    current.chats.push(chat);
    return chat;
  });
}

/** Record that the standing chat has had a turn, so the next one resumes rather than re-claims. */
function markChatUsed(chatId: string): void {
  state.update((current) => {
    const chat = current.chats.find((entry) => entry.id === chatId);
    if (chat) chat.lastMessageAt = new Date().toISOString();
  });
}

/**
 * The `-c` arguments that make a commit come from the chosen identity, or none.
 *
 * `-c` rather than `git config`: this sets the value for one invocation and writes nothing, so the
 * repository's config and the machine's global config are both left exactly as the user left them.
 * It sets author and committer together, which is what a deployment host reads.
 *
 * An identity that has been deleted since it was chosen resolves to nothing and git decides, which
 * is the same as never having set one — better than failing a run over a stale preference.
 */
function commitIdentityArgs(): string[] {
  const settings = state.read().settings;
  const chosen = settings?.commitIdentity;
  if (!chosen) return [];
  const identity = (settings?.gitIdentities ?? []).find((entry) => entry.id === chosen);
  if (!identity || !identity.name.trim() || !identity.email.trim()) return [];
  return ['-c', `user.name=${identity.name.trim()}`, '-c', `user.email=${identity.email.trim()}`];
}

/**
 * The argv for one operation. Always an array — never a command string (rule 9).
 *
 * Exported for `test/gitWrites.test.ts`: this is where the promise that Flight Deck never rewrites
 * history is actually kept, so it is worth asserting against rather than reading.
 */
export function gitArgs(
  operation: GitOperation,
  message: string,
  branch: string,
  allowEmpty: boolean
): { argv: string[] } | { problem: string } {
  switch (operation) {
    case 'diff':
      return { argv: ['diff'] };
    case 'stage-all':
      return { argv: ['add', '--all'] };
    case 'branch':
      if (!branch) return { problem: 'This step has no branch name.' };
      // -B rather than -b: a re-run of the same workflow should land on the same branch rather
      // than fail because last night's run already made it.
      return { argv: ['switch', '-C', branch] };
    case 'commit': {
      // Trimmed here as well as by the caller: this is exported now, and a message of spaces is
      // not a message whoever calls it next.
      const text = message.trim();
      if (!text) return { problem: 'This step has no commit message.' };
      // Staging is a separate step on purpose, so what gets committed is something you drew.
      const argv = ['commit', '-m', text];
      // --allow-empty is how a deployment that is triggered by a push gets something to push when
      // nothing changed. It adds a commit; it never rewrites or discards one.
      return { argv: allowEmpty ? [...argv, '--allow-empty'] : argv };
    }
    case 'push': {
      // --set-upstream so a branch made by the `branch` step pushes without further ceremony.
      // No --force, and no --force-with-lease: see the comment on GitOperation.
      const argv = ['push', '--set-upstream', 'origin'];
      return { argv: branch ? [...argv, branch] : [...argv, 'HEAD'] };
    }
    case 'open-pr':
    case 'status':
    default:
      return { argv: ['status', '--porcelain'] };
  }
}

/**
 * Open a pull request through `gh`, which already holds the credentials Flight Deck refuses to.
 *
 * The title is the message's first line and the body is whatever follows the first blank line, so
 * one templated field covers both without a second box in the inspector.
 */
async function openPullRequest(project: Project, message: string, base: string): Promise<StepOutcome> {
  if (!message) return { status: 'failed', output: '', error: { message: 'This step has no pull request title.' } };
  const [first, ...rest] = message.split(/\n\s*\n/);
  const title = (first ?? message).trim();
  const body = rest.join('\n\n').trim();

  const argv = ['pr', 'create', '--title', title, '--body', body || title];
  if (base) argv.push('--base', base);

  const result = await runGh(project.path, argv);
  if (!result.ok) {
    // An existing PR for this branch is not a failure: the run already did its job last time.
    if (/already exists/i.test(messageOf(result))) {
      const existing = await runGh(project.path, ['pr', 'view', '--json', 'url', '--jq', '.url']);
      return {
        status: 'succeeded',
        output: `A pull request is already open for this branch.\n${existing.stdout.trim()}`
      };
    }
    return {
      status: 'failed',
      output: result.stdout,
      error: {
        message: `gh pr create failed in ${project.name}.`,
        detail: messageOf(result) || undefined,
        code: result.code === null ? undefined : String(result.code)
      }
    };
  }
  return { status: 'succeeded', output: result.stdout.trim() || 'Pull request opened.' };
}

async function runHttpStep(config: HttpStepConfig, context: RunContext, entry: Live): Promise<StepOutcome> {
  const url = fillTemplate(config.url, context).trim();
  if (!url) return { status: 'failed', output: '', error: { message: 'This step has no URL.' } };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { status: 'failed', output: '', error: { message: `That is not a URL: ${url}` } };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { status: 'failed', output: '', error: { message: `Only http and https are supported, not ${parsed.protocol}` } };
  }

  const method = config.method ?? 'GET';
  const headers: Record<string, string> = {};
  for (const header of config.headers ?? []) {
    const name = header.name?.trim();
    if (!name) continue;
    headers[name] = fillTemplate(header.value, context);
  }
  const body = method === 'GET' || method === 'DELETE' ? undefined : fillTemplate(config.body, context);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RUN_LIMITS.httpTimeoutMs);
  // Stopping a run should not have to wait out a hanging request.
  const stopPoll = setInterval(() => {
    if (entry.stopping) controller.abort();
  }, 200);
  try {
    const response = await fetch(parsed, { method, headers, body, signal: controller.signal });
    const text = await response.text();
    const output = `HTTP ${response.status} ${response.statusText}\n\n${text}`;
    if (!response.ok) {
      return {
        status: 'failed',
        output,
        error: {
          message: `${method} ${parsed.href} answered ${response.status}.`,
          detail: text.trim() || undefined,
          code: String(response.status)
        }
      };
    }
    return { status: 'succeeded', output };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      status: 'failed',
      output: '',
      error: {
        message: aborted
          ? entry.stopping
            ? 'The request was cancelled.'
            : `${method} ${parsed.href} timed out after ${RUN_LIMITS.httpTimeoutMs / 1000}s.`
          : `${method} ${parsed.href} failed.`,
        detail: err instanceof Error ? err.message : String(err)
      }
    };
  } finally {
    clearTimeout(timer);
    clearInterval(stopPoll);
  }
}

async function runAgentStep(
  config: AgentStepConfig,
  stepName: string,
  context: RunContext,
  entry: Live,
  record: RunStep
): Promise<StepOutcome> {
  const found = stepProject(config.projectId, context);
  if ('problem' in found) return { status: 'failed', output: '', error: { message: found.problem } };
  const project = found.project;

  const prompt = fillTemplate(config.prompt, context).trim();
  if (!prompt) return { status: 'failed', output: '', error: { message: 'This step has no prompt.' } };

  /**
   * Either the project's standing workflow chat, or a synthetic one-off.
   *
   * The one-off is the old behaviour and still the default: `agent.send` needs a session id, a
   * model and a permission mode, and that is all it is — nothing is written to `state.chats`,
   * because a run is not a conversation and the chat list should not fill with entries nobody
   * started. Continuing the project's chat is opt-in per step, and the opposite trade: it IS a
   * conversation, it persists, and what the agent learned last time is still there.
   */
  const continuing = config.continueProjectChat === true;
  const chat = continuing
    ? workflowChatFor(project, config)
    : ({
        id: `run:${entry.run.id}:${record.stepId}`,
        projectId: project.id,
        parentChatId: null,
        title: `${entry.run.workflowName} · ${stepName}`,
        sessionId: randomUUID(),
        permissionMode: config.permissionMode ?? project.defaultPermissionMode,
        model: config.model?.trim() || undefined,
        createdAt: new Date().toISOString(),
        lastMessageAt: null
      } satisfies Chat);

  // A session id can only be claimed once: the first turn claims it, every turn after re-enters
  // with --resume. `lastMessageAt` is the record of whether that has happened.
  const resume = continuing && chat.lastMessageAt !== null;

  let output = '';
  let pending = '';
  let error: RunError | undefined;
  const flush = () => {
    if (!pending) return;
    emit(entry, { type: 'step-output', stepId: record.stepId, chunk: pending });
    pending = '';
  };
  const timer = setInterval(flush, OUTPUT_FLUSH_MS);

  entry.agentKey = chat.id;
  try {
    await agent.send(project, chat, prompt, resume, (event: UiEvent) => {
      if (event.type === 'text') {
        output += event.delta;
        pending += event.delta;
        return;
      }
      if (event.type === 'tool_start') {
        const line = `\n[${event.name}]\n`;
        output += line;
        pending += line;
        return;
      }
      // The first error wins: what went wrong is more useful than what went wrong last.
      if (event.type === 'error' && !error) {
        error = { message: event.message, detail: event.detail };
      }
    });
  } finally {
    clearInterval(timer);
    flush();
    entry.agentKey = null;
    // Claimed now, whatever happened: the CLI refuses a session id it has already seen, so a failed
    // first turn still has to be resumed rather than started again.
    if (continuing) markChatUsed(chat.id);
  }

  if (error) return { status: 'failed', output, error };
  if (!output.trim()) {
    return {
      status: 'failed',
      output,
      error: {
        message: 'The agent produced nothing.',
        detail: 'The session ended without any text. Check the prompt and the permission mode on this step.'
      }
    };
  }
  return { status: 'succeeded', output };
}
