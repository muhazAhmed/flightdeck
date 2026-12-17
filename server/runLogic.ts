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
 * What a step produced, keyed by the step's name.
 *
 * Names, not ids: a template is something a person types, and `{{ steps.review.output }}` is
 * readable where a uuid is not. Names are matched loosely (see `normaliseKey`) because the step is
 * called "Review diff" on the canvas and nobody will type the capital or the space the same way
 * twice.
 */
export interface RunContext {
  steps: Record<string, { output: string; status: string }>;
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
  const [root, name] = parts;
  if (root !== 'steps' || name === undefined) return '';
  const entry = context.steps[normaliseKey(name)];
  if (!entry) return '';
  const field = parts[2] ?? 'output';
  if (field === 'output') return entry.output;
  if (field === 'status') return entry.status;
  return '';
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
