/**
 * The decisions a run makes, as pure functions: what a template resolves to, which way a branch
 * goes, and which step comes next.
 *
 * Kept apart from `workflowRun.ts` — which spawns, fetches and writes files — so the rules can be
 * tested with no process, no network and no disk (`test/runLogic.test.ts`).
 */
import {
  TRIGGER_ID,
  UNARY_COMPARATORS,
  type BranchOutput,
  type BranchStepConfig,
  type Comparator,
  type WorkflowEdge
} from '@shared/workflows';

/**
 * What arrived with the delivery that started the run.
 *
 * Only a webhook has one. A manual run leaves it absent, and every `{{ trigger... }}` in the graph
 * then fills in empty — the same way an unknown step name does, and for the same reason: a
 * half-written template is the normal state of a workflow being built.
 */
export interface TriggerPayload {
  /** The request body exactly as it arrived, before anything tried to parse it. */
  body: string;
  /** The body parsed, when it was JSON or a form. Undefined when it was neither. */
  json?: unknown;
  /** Lowercased, as HTTP headers are. Credentials are stripped before this is built. */
  headers: Record<string, string>;
  query: Record<string, string>;
}

/**
 * What a step produced, keyed by the step's name.
 *
 * Names, not ids: a template is something a person types, and `{{ steps.review.output }}` is
 * readable where a uuid is not. Names are matched loosely (see `normaliseKey`) because the step is
 * called "Review diff" on the canvas and nobody will type the capital or the space the same way
 * twice.
 */
export interface RunContext {
  steps: Record<string, { output: string; status: string }>;
  /** Set when a webhook started the run; `{{ trigger.body.issue.title }}` reads from here. */
  trigger?: TriggerPayload;
}

/** How a step name becomes a template key: case and separators stop mattering. */
export function normaliseKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

export function putOutput(context: RunContext, name: string, output: string, status: string): void {
  context.steps[normaliseKey(name)] = { output, status };
}

/**
 * Resolve one `{{ ... }}` path against the run so far.
 *
 * Returns an empty string for anything unknown rather than throwing or leaving the braces in
 * place: a half-written template is the normal state of a workflow being built, and a step that
 * fails with "undefined" in the middle of a URL teaches nobody anything. The run log shows what
 * was actually sent, which is where a wrong name becomes obvious.
 */
export function resolvePath(path: string, context: RunContext): string {
  const parts = path
    .trim()
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
  const [root, ...rest] = parts;
  if (root === 'steps') return resolveStep(rest, context);
  if (root === 'trigger') return resolveTrigger(rest, context.trigger);
  return '';
}

function resolveStep(parts: string[], context: RunContext): string {
  const [name, field = 'output', ...rest] = parts;
  if (name === undefined) return '';
  const entry = context.steps[normaliseKey(name)];
  if (!entry) return '';
  if (field === 'output') return entry.output;
  if (field === 'status') return entry.status;
  if (field === 'json') return stringify(dig(parseLooseJson(entry.output), rest));
  return '';
}

/**
 * The JSON object inside a step's output, if there is one.
 *
 * An `agent` step's output is whatever the model chose to say, and a model asked for JSON will
 * sometimes wrap it in a sentence or a fenced block however firmly it was told not to. Taking the
 * outermost `{...}` is what makes `{{ steps.triage.json.project }}` work on a real answer rather
 * than only on a perfect one — and it is why one step can hand several values to the steps after
 * it, which `output` alone cannot do.
 *
 * Returns undefined on anything that does not parse, so the template resolves empty like every
 * other unknown path rather than failing the run.
 */
function parseLooseJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/**
 * Read from the delivery that started the run.
 *
 * `{{ trigger }}` and `{{ trigger.body }}` are the raw body. `body`, `headers` and `query` are
 * reserved names; anything else is taken as a field of the parsed body, so
 * `{{ trigger.issue.title }}` works as well as the longer `{{ trigger.body.issue.title }}` — people
 * write what they see in the payload, not the path to it.
 */
function resolveTrigger(parts: string[], trigger: TriggerPayload | undefined): string {
  if (!trigger) return '';
  const [field, ...rest] = parts;
  if (field === undefined) return trigger.body;
  if (field === 'body') return rest.length === 0 ? trigger.body : stringify(dig(trigger.json, rest));
  if (field === 'headers') return trigger.headers[(rest[0] ?? '').toLowerCase()] ?? '';
  if (field === 'query') return trigger.query[rest[0] ?? ''] ?? '';
  return stringify(dig(trigger.json, parts));
}

/** Walk a parsed body. A numeric part indexes an array, so `{{ trigger.commits.0.message }}` reads. */
function dig(value: unknown, parts: string[]): unknown {
  let current = value;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0) return undefined;
      current = current[index];
      continue;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** Everything a step receives is text. An object becomes its JSON, which is better than "[object Object]". */
function stringify(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

/** Fill every `{{ ... }}` in a piece of text. Text with no braces is returned untouched. */
export function fillTemplate(text: string | undefined, context: RunContext): string {
  if (!text) return '';
  return text.replace(/\{\{([^}]*)\}\}/g, (_match, path: string) => resolvePath(path, context));
}

/**
 * Compare two already-resolved values.
 *
 * Everything a step produces is text, so every comparison is a text comparison. `matches` is a
 * regular expression; an invalid one is a failure of the step rather than a silent `false`, which
 * is why this returns a problem instead of only a boolean.
 */
export function compare(
  left: string,
  operator: Comparator,
  right: string
): { value: boolean } | { problem: string; detail?: string } {
  switch (operator) {
    case 'equals':
      return { value: left === right };
    case 'not-equals':
      return { value: left !== right };
    case 'contains':
      return { value: left.includes(right) };
    case 'is-empty':
      return { value: left.trim() === '' };
    case 'is-not-empty':
      return { value: left.trim() !== '' };
    case 'matches':
      try {
        return { value: new RegExp(right).test(left) };
      } catch (err) {
        return {
          problem: 'That is not a valid regular expression.',
          detail: err instanceof Error ? err.message : String(err)
        };
      }
  }
}

/** Evaluate a branch step against the run so far. */
export function evaluateBranch(
  config: BranchStepConfig,
  context: RunContext
): { taken: BranchOutput; left: string; right: string } | { problem: string; detail?: string } {
  const operator = config.operator ?? 'equals';
  const left = fillTemplate(config.left, context);
  const right = UNARY_COMPARATORS.includes(operator) ? '' : fillTemplate(config.right, context);
  const result = compare(left, operator, right);
  if ('problem' in result) return result;
  return { taken: result.value ? 'true' : 'false', left, right };
}

/**
 * Where the run goes after a node.
 *
 * Edge order is the order they were drawn, which is the only order the user can see. A branch takes
 * only the edges on the side it chose; everything else takes all of its edges, so a fan-out runs
 * each path in turn.
 */
export function nextStepIds(edges: WorkflowEdge[], from: string, branchTaken?: BranchOutput): string[] {
  return edges
    .filter((edge) => edge.from === from && (branchTaken === undefined || edge.branchLabel === branchTaken))
    .map((edge) => edge.to);
}

/** Where a run starts: whatever the trigger is wired to. */
export function startStepIds(edges: WorkflowEdge[]): string[] {
  return nextStepIds(edges, TRIGGER_ID);
}
