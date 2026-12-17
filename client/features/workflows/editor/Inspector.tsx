import type { ReactNode } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { PermissionMode, Project } from '@shared/types';
import { MODEL_OPTIONS } from '@shared/types';
import {
  STEP_LABELS,
  TRIGGER_ID,
  UNARY_COMPARATORS,
  WORKFLOW_LIMITS,
  type Comparator,
  type GitOperation,
  type HttpHeader,
  type HttpMethod,
  type TriggerKind,
  type WorkflowStep,
  type WorkflowTrigger
} from '@shared/workflows';
import type { Graph, GraphWarning } from './graph';
import type { Selection } from './useWorkflowEditor';
import { Note, SelectField, TextArea, TextField } from './fields';

export interface InspectorProps {
  selection: Selection;
  graph: Graph;
  projects: Project[];
  warnings: GraphWarning[];
  onRenameStep: (id: string, name: string) => void;
  onConfigChange: (id: string, patch: Record<string, unknown>) => void;
  onTriggerChange: (patch: Partial<WorkflowTrigger>) => void;
  onDelete: () => void;
  onClose: () => void;
}

const PERMISSION_OPTIONS: { value: PermissionMode; label: string; meaning: string }[] = [
  { value: 'acceptEdits', label: 'Accept edits', meaning: 'Claude edits files freely; other actions still need a rule that allows them.' },
  { value: 'plan', label: 'Plan only', meaning: 'Claude reads and proposes a plan; it changes nothing.' },
  { value: 'bypassPermissions', label: 'Bypass permissions', meaning: 'Claude may run anything without asking. Only for a repo you can throw away.' }
];

const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const METHODS_WITH_BODY: HttpMethod[] = ['POST', 'PUT', 'PATCH'];

const COMPARATORS: { value: Comparator; label: string; phrase: string }[] = [
  { value: 'equals', label: 'equals', phrase: 'equals' },
  { value: 'not-equals', label: 'does not equal', phrase: 'does not equal' },
  { value: 'contains', label: 'contains', phrase: 'contains' },
  { value: 'matches', label: 'matches (regular expression)', phrase: 'matches' },
  { value: 'is-empty', label: 'is empty', phrase: 'is empty' },
  { value: 'is-not-empty', label: 'is not empty', phrase: 'is not empty' }
];

const GIT_OPERATIONS: { value: GitOperation; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'diff', label: 'Diff' },
  { value: 'stage-all', label: 'Stage everything' }
];

const TRIGGER_LABELS: Record<TriggerKind, string> = { manual: 'Manual', webhook: 'Webhook', schedule: 'Schedule' };

function projectOptions(projects: Project[]) {
  return [{ value: '', label: 'Choose a project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))];
}

export function Inspector(props: InspectorProps) {
  const { selection, graph, onClose, onDelete } = props;
  if (!selection) return null;

  let title = '';
  let body: ReactNode = null;
  let deletable = true;
  let deleteLabel = 'Delete step';

  if (selection.kind === 'trigger') {
    title = 'Trigger';
    deletable = false;
    body = <TriggerForm trigger={graph.trigger} onChange={props.onTriggerChange} />;
  } else if (selection.kind === 'edge') {
    title = 'Connection';
    deleteLabel = 'Delete connection';
    body = <EdgeSummary graph={graph} edgeId={selection.id} onDelete={onDelete} />;
  } else {
    const step = graph.steps.find((s) => s.id === selection.id);
    if (!step) return null;
    title = STEP_LABELS[step.kind];
    body = (
      <StepForm
        step={step}
        projects={props.projects}
        warnings={props.warnings.filter((w) => w.stepId === step.id)}
        onRename={props.onRenameStep}
        onConfigChange={props.onConfigChange}
      />
    );
  }

  return (
    <aside aria-label={`${title} settings`} className="flex h-full w-[340px] shrink-0 flex-col overflow-y-auto border-l border-border-subtle bg-surface-1">
      <header className="flex items-center gap-1 border-b border-border-subtle px-4 py-2.5">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-text-primary">{title}</h2>
        {deletable ? (
          <button
            type="button"
            onClick={onDelete}
            aria-label={deleteLabel}
            title={deleteLabel}
            className="flex size-7 items-center justify-center rounded-control text-text-muted hover:bg-fill-danger hover:text-danger focus-visible:bg-fill-danger focus-visible:text-danger focus-visible:outline-none"
          >
            <Trash2 className="size-4" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          title="Close"
          className="flex size-7 items-center justify-center rounded-control text-text-muted hover:bg-surface-2 hover:text-text-primary"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="flex flex-col gap-4 p-4">{body}</div>
    </aside>
  );
}

function StepForm({
  step,
  projects,
  warnings,
  onRename,
  onConfigChange
}: {
  step: WorkflowStep;
  projects: Project[];
  warnings: GraphWarning[];
  onRename: (id: string, name: string) => void;
  onConfigChange: (id: string, patch: Record<string, unknown>) => void;
}) {
  const set = (patch: Record<string, unknown>) => onConfigChange(step.id, patch);

  return (
    <>
      <TextField label="Name" value={step.name} maxLength={WORKFLOW_LIMITS.stepName} onChange={(v) => onRename(step.id, v)} />
      {step.kind === 'agent' ? <AgentForm config={step.config} projects={projects} set={set} /> : null}
      {step.kind === 'http' ? <HttpForm config={step.config} set={set} /> : null}
      {step.kind === 'git' ? <GitForm config={step.config} projects={projects} set={set} /> : null}
      {step.kind === 'branch' ? <BranchForm name={step.name} config={step.config} set={set} /> : null}
      {step.kind === 'note' ? (
        <TextArea label="Note" value={step.config.text ?? ''} maxLength={WORKFLOW_LIMITS.text} onChange={(v) => set({ text: v })} />
      ) : null}
      {warnings.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {warnings.map((w) => (
            <li key={w.message} className="text-[12px] leading-snug text-warn">
              {w.message}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

type SetConfig = (patch: Record<string, unknown>) => void;

function AgentForm({
  config,
  projects,
  set
}: {
  config: Extract<WorkflowStep, { kind: 'agent' }>['config'];
  projects: Project[];
  set: SetConfig;
}) {
  const mode = config.permissionMode;
  const meaning = PERMISSION_OPTIONS.find((o) => o.value === mode)?.meaning;
  return (
    <>
      <SelectField label="Project" value={config.projectId ?? ''} options={projectOptions(projects)} onChange={(v) => set({ projectId: v })} />
      <TextArea
        label="Prompt"
        value={config.prompt ?? ''}
        maxLength={WORKFLOW_LIMITS.text}
        minRows={5}
        placeholder="Review the staged changes and list anything risky."
        onChange={(v) => set({ prompt: v })}
      />
      <SelectField
        label="Model"
        value={config.model ?? ''}
        options={MODEL_OPTIONS.map((m) => ({ value: m.id, label: m.label }))}
        hint={MODEL_OPTIONS.find((m) => m.id === (config.model ?? ''))?.hint}
        onChange={(v) => set({ model: v })}
      />
      <SelectField<PermissionMode | ''>
        label="Permission mode"
        value={mode ?? ''}
        options={[{ value: '', label: "Project's default" }, ...PERMISSION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))]}
        hint={meaning ?? "Uses the permission mode set on the project."}
        // Empty must clear the field rather than store an invalid mode.
        onChange={(v) => set({ permissionMode: v === '' ? undefined : v })}
      />
    </>
  );
}

function HttpForm({ config, set }: { config: Extract<WorkflowStep, { kind: 'http' }>['config']; set: SetConfig }) {
  const method = config.method ?? 'GET';
  const headers = config.headers ?? [];
  const setHeader = (index: number, patch: Partial<HttpHeader>) =>
    set({ headers: headers.map((h, i) => (i === index ? { ...h, ...patch } : h)) });

  return (
    <>
      <SelectField label="Method" value={method} options={METHODS.map((m) => ({ value: m, label: m }))} onChange={(v) => set({ method: v })} />
      <TextField
        label="URL"
        value={config.url ?? ''}
        maxLength={WORKFLOW_LIMITS.url}
        placeholder="https://example.com/api/tickets/42"
        mono
        onChange={(v) => set({ url: v })}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[12px] font-medium text-text-secondary">Headers</legend>
        {headers.map((h, i) => (
          <div key={i} className="flex items-end gap-1.5">
            <div className="min-w-0 flex-1">
              <TextField label={`Header ${i + 1} name`} value={h.name} maxLength={WORKFLOW_LIMITS.headerField} mono onChange={(v) => setHeader(i, { name: v })} />
            </div>
            <div className="min-w-0 flex-1">
              <TextField label={`Header ${i + 1} value`} value={h.value} maxLength={WORKFLOW_LIMITS.headerField} mono onChange={(v) => setHeader(i, { value: v })} />
            </div>
            <button
              type="button"
              aria-label={`Remove header ${i + 1}`}
              onClick={() => set({ headers: headers.filter((_, j) => j !== i) })}
              className="mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-surface-2 hover:text-danger"
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={headers.length >= WORKFLOW_LIMITS.headers}
          onClick={() => set({ headers: [...headers, { name: '', value: '' }] })}
          className="flex w-fit items-center gap-1 rounded-control px-2 py-1 text-[12px] font-medium text-accent-bright hover:bg-accent-subtle disabled:cursor-not-allowed disabled:text-text-muted disabled:hover:bg-transparent"
        >
          <Plus className="size-3.5" />
          {headers.length >= WORKFLOW_LIMITS.headers ? `Limit of ${WORKFLOW_LIMITS.headers} headers` : 'Add header'}
        </button>
      </fieldset>
      {METHODS_WITH_BODY.includes(method) ? (
        <TextArea label="Body" value={config.body ?? ''} maxLength={WORKFLOW_LIMITS.text} mono minRows={4} onChange={(v) => set({ body: v })} />
      ) : null}
    </>
  );
}

function GitForm({
  config,
  projects,
  set
}: {
  config: Extract<WorkflowStep, { kind: 'git' }>['config'];
  projects: Project[];
  set: SetConfig;
}) {
  return (
    <>
      <SelectField label="Project" value={config.projectId ?? ''} options={projectOptions(projects)} onChange={(v) => set({ projectId: v })} />
      <SelectField label="Operation" value={config.operation ?? 'status'} options={GIT_OPERATIONS} onChange={(v) => set({ operation: v })} />
      <Note>There is no commit or push here. The human reviews the diff and commits; the agent never does.</Note>
    </>
  );
}

function BranchForm({
  name,
  config,
  set
}: {
  name: string;
  config: Extract<WorkflowStep, { kind: 'branch' }>['config'];
  set: SetConfig;
}) {
  const operator = config.operator ?? 'equals';
  const unary = UNARY_COMPARATORS.includes(operator);
  const phrase = COMPARATORS.find((c) => c.value === operator)?.phrase ?? operator;
  const left = config.left?.trim() || 'the left value';
  const right = config.right?.trim() || 'the right value';

  return (
    <>
      <TextField label="Left value" value={config.left ?? ''} mono placeholder="{{ steps.review.output }}" onChange={(v) => set({ left: v })} />
      <SelectField label="Condition" value={operator} options={COMPARATORS} onChange={(v) => set({ operator: v })} />
      {unary ? null : <TextField label="Right value" value={config.right ?? ''} mono placeholder="FAIL" onChange={(v) => set({ right: v })} />}
      <p className="rounded-control bg-surface-2 px-3 py-2 text-[13px] leading-snug text-text-secondary">
        If <strong className="font-medium text-text-primary">{left}</strong> {phrase}
        {unary ? '' : <> <strong className="font-medium text-text-primary">{right}</strong></>}, the run follows{' '}
        <strong className="font-medium text-text-primary">true</strong>; otherwise <strong className="font-medium text-text-primary">false</strong>.
      </p>
      <Note>
        Values are templates like <code className="font-mono">{'{{ steps.<name>.output }}'}</code>, filled in when the workflow runs.
        A name matches however you wrote it — <code className="font-mono">{'{{ steps.Review diff.output }}'}</code> and{' '}
        <code className="font-mono">{'{{ steps.reviewdiff.output }}'}</code> find the same step. Unknown names fill in
        empty, and the run log shows what {name ? `"${name}"` : 'this condition'} actually compared.
      </Note>
    </>
  );
}

function TriggerForm({ trigger, onChange }: { trigger: WorkflowTrigger; onChange: (patch: Partial<WorkflowTrigger>) => void }) {
  const config = trigger.config as { note?: string; path?: string; secret?: string; cron?: string };
  const setConfig = (patch: Record<string, string>) => onChange({ config: { ...trigger.config, ...patch } });

  return (
    <>
      <TextField
        label="Name"
        value={trigger.name ?? ''}
        maxLength={WORKFLOW_LIMITS.stepName}
        placeholder={TRIGGER_LABELS[trigger.kind]}
        onChange={(v) => onChange({ name: v })}
      />
      <SelectField
        label="Starts when"
        value={trigger.kind}
        options={(Object.keys(TRIGGER_LABELS) as TriggerKind[]).map((k) => ({ value: k, label: TRIGGER_LABELS[k] }))}
        // Config is reset on a kind change: a webhook path left on a schedule trigger is a stale field nobody can see.
        onChange={(kind) => onChange({ kind, config: {} })}
      />
      {trigger.kind === 'manual' ? (
        <TextArea label="Note (optional)" value={config.note ?? ''} maxLength={WORKFLOW_LIMITS.description} minRows={2} onChange={(v) => setConfig({ note: v })} />
      ) : null}
      {trigger.kind === 'webhook' ? (
        <>
          <TextField label="Path" value={config.path ?? ''} mono placeholder="/hooks/ticket-opened" onChange={(v) => setConfig({ path: v })} />
          <TextField label="Secret" type="password" value={config.secret ?? ''} mono onChange={(v) => setConfig({ secret: v })} />
        </>
      ) : null}
      {trigger.kind === 'schedule' ? (
        <TextField label="Cron expression" value={config.cron ?? ''} mono placeholder="0 9 * * 1-5" onChange={(v) => setConfig({ cron: v })} />
      ) : null}
      {trigger.kind === 'manual' ? null : (
        <Note>
          Recorded, not active: webhooks are not served and schedules are not watched, so nothing here fires on its
          own. Run it with the Run button.
        </Note>
      )}
      <Note>The trigger is where every workflow starts, so it cannot be deleted.</Note>
    </>
  );
}

function EdgeSummary({ graph, edgeId, onDelete }: { graph: Graph; edgeId: string; onDelete: () => void }) {
  const edge = graph.edges.find((e) => e.id === edgeId);
  if (!edge) return <Note>This connection no longer exists.</Note>;
  const nameOf = (id: string) => (id === TRIGGER_ID ? 'Trigger' : (graph.steps.find((s) => s.id === id)?.name ?? 'a deleted step'));
  return (
    <>
    <p className="text-[13px] leading-snug text-text-secondary">
      <strong className="font-medium text-text-primary">{nameOf(edge.from)}</strong>
      {edge.branchLabel ? <> (when <strong className="font-medium text-text-primary">{edge.branchLabel}</strong>)</> : null} leads to{' '}
      <strong className="font-medium text-text-primary">{nameOf(edge.to)}</strong>.
    </p>
    <button
      type="button"
      onClick={onDelete}
      className="flex w-fit items-center gap-1.5 rounded-control border border-border-default px-2.5 py-1.5 text-[12px] font-medium text-danger hover:bg-fill-danger"
    >
      <Trash2 className="size-3.5" />
      Delete connection
    </button>
    </>
  );
}
