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
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Chat, UiEvent } from '@shared/types';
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
import type {
  AgentStepConfig,
  GitStepConfig,
  HttpStepConfig,
  TriggerKind,
  Workflow,
  WorkflowStep
} from '@shared/workflows';
import * as agent from './agent.js';
import { runGit } from './git-exec.js';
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
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const stale = files.slice(0, Math.max(0, files.length - RUN_LIMITS.history));
  for (const name of stale) {
    try {
      rmSync(join(dir, name));
    } catch {
      /* a file we cannot delete is not worth failing a run over */
    }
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
  // A live run is not on disk until it ends, so it is added here or it would be missing from the
  // list for exactly as long as it is interesting.
  for (const entry of live.values()) {
    if (entry.run.workflowId === workflowId) runs.push(entry.run);
  }
  const seen = new Set<string>();
  return runs
    .filter((run) => (seen.has(run.id) ? false : seen.add(run.id)))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map(summariseRun);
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
    stopping: false
  };
  live.set(run.id, entry);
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

    const outcome = await runStep(step, context, entry, record);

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
    putOutput(context, step.name, record.output, record.status);
    emit(entry, { type: 'step-end', step: record });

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
      return runGitStep(step.config);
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

async function runGitStep(config: GitStepConfig): Promise<StepOutcome> {
  const project = config.projectId ? state.resolveProject(config.projectId) : null;
  if (!project) {
    return {
      status: 'failed',
      output: '',
      error: { message: 'This step has no project, or the project no longer exists.' }
    };
  }
  // The path comes from the stored project, never from the request: rule 5.
  const operation = config.operation ?? 'status';
  const args =
    operation === 'diff' ? ['diff'] : operation === 'stage-all' ? ['add', '--all'] : ['status', '--porcelain'];
  const result = await runGit(project.path, args);
  if (!result.ok) {
    return {
      status: 'failed',
      output: result.stdout,
      error: {
        message: `git ${args[0]} failed in ${project.name}.`,
        detail: result.stderr.trim() || undefined,
        code: result.code === null ? undefined : String(result.code)
      }
    };
  }
  if (operation === 'stage-all') {
    const after = await runGit(project.path, ['status', '--porcelain']);
    return { status: 'succeeded', output: after.stdout.trim() || 'Nothing to stage.' };
  }
  return { status: 'succeeded', output: result.stdout.trim() || `Nothing from git ${operation}.` };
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
  const project = config.projectId ? state.resolveProject(config.projectId) : null;
  if (!project) {
    return {
      status: 'failed',
      output: '',
      error: { message: 'This step has no project, or the project no longer exists.' }
    };
  }
  const prompt = fillTemplate(config.prompt, context).trim();
  if (!prompt) return { status: 'failed', output: '', error: { message: 'This step has no prompt.' } };

  /**
   * A synthetic chat, not a stored one. `agent.send` needs a session id, a model and a permission
   * mode, which is all this is — the run is not a conversation, and writing it into `state.chats`
   * would fill the user's chat list with entries nobody started.
   */
  const chat: Chat = {
    id: `run:${entry.run.id}:${record.stepId}`,
    projectId: project.id,
    parentChatId: null,
    title: `${entry.run.workflowName} · ${stepName}`,
    sessionId: randomUUID(),
    permissionMode: config.permissionMode ?? project.defaultPermissionMode,
    model: config.model?.trim() || undefined,
    createdAt: new Date().toISOString(),
    lastMessageAt: null
  };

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
    await agent.send(project, chat, prompt, false, (event: UiEvent) => {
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
