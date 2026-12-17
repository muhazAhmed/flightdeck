import type { ReactNode } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { PermissionMode, Project } from '@shared/types';
import { MODEL_OPTIONS } from '@shared/types';
import {
  STEP_LABELS,
  TRIGGER_ID,
  UNARY_COMPARATORS,
  WEBHOOK_PREFIX,
  WORKFLOW_LIMITS,
  normaliseHookPath,
  type Comparator,
  type GitOperation,
  type HttpHeader,
  type HttpMethod,
  type TriggerKind,
  type WorkflowGroup,
  type WorkflowStep,
  type WorkflowTrigger
} from '@shared/workflows';
import { nextCronTimes, parseCron } from '@shared/cron';
import type { Graph, GraphWarning } from './graph';
import type { Selection } from './useWorkflowEditor';
import { FieldLabel, Note, SelectField, TextArea, TextField } from './fields';

export interface InspectorProps {
  selection: Selection;
  graph: Graph;
  projects: Project[];
  warnings: GraphWarning[];
  onRenameStep: (id: string, name: string) => void;
  onStepGroupChange: (id: string, groupId: string | null) => void;
  onConfigChange: (id: string, patch: Record<string, unknown>) => void;
  onTriggerChange: (patch: Partial<WorkflowTrigger>) => void;
  /** Whether this workflow's git steps may write. Shown on the trigger, warned about on the step. */
  allowPush: boolean;
  onAllowPushChange: (allow: boolean) => void;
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

/** `writes` is the gate: these are the four that need the workflow armed before they will run. */
const GIT_OPERATIONS: { value: GitOperation; label: string; writes?: true; needs?: 'message' | 'branch' }[] = [
  { value: 'status', label: 'Status' },
  { value: 'diff', label: 'Diff' },
  { value: 'stage-all', label: 'Stage everything' },
  { value: 'branch', label: 'Switch to a branch', writes: true, needs: 'branch' },
  { value: 'commit', label: 'Commit what is staged', writes: true, needs: 'message' },
  { value: 'push', label: 'Push to origin', writes: true },
  { value: 'open-pr', label: 'Open a pull request', writes: true, needs: 'message' }
];

/** The value the project field takes when the project is decided at run time, not here. */
const TEMPLATED = '@template';

const TRIGGER_LABELS: Record<TriggerKind, string> = { manual: 'Manual', webhook: 'Webhook', schedule: 'Schedule' };

function projectOptions(projects: Project[]) {
  return [
    { value: '', label: 'Choose a project' },
    ...projects.map((p) => ({ value: p.id, label: p.name })),
    { value: TEMPLATED, label: 'Chosen while it runs…' }
  ];
}

/**
 * Which project a step runs in: one you pick now, or one a template picks while it runs.
 *
 * The template case is what lets a triage step choose the repository, so one agent step can serve
 * every project instead of one branch per repo. What it resolves to is matched against the projects
 * you have imported, by id and then by name — it cannot name a folder that is not on that list, so
 * a template can still only reach somewhere you have already said is a project.
 */
function ProjectField({
  value,
  projects,
  onChange
}: {
  value: string;
  projects: Project[];
  onChange: (value: string) => void;
}) {
  // Anything that is not a known id is already a template; the field opens in whichever mode the
  // stored value is actually in rather than keeping a second flag in sync with it.
  const known = value === '' || projects.some((p) => p.id === value);

  return (
    <>
      <SelectField
        label="Project"
        value={known ? value : TEMPLATED}
        options={projectOptions(projects)}
        onChange={(v) => onChange(v === TEMPLATED ? '{{ steps.triage.output }}' : v)}
      />
      {known ? null : (
        <TextField
          label="Project from"
          value={value}
          mono
          maxLength={WORKFLOW_LIMITS.url}
          placeholder="{{ steps.triage.output }}"
          hint="Resolved when the step runs, then matched against your projects by id or by name. A value matching none of them fails the step rather than guessing."
          onChange={onChange}
        />
      )}
    </>
  );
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
    body = (
      <TriggerForm
        trigger={graph.trigger}
        allowPush={props.allowPush}
        onChange={props.onTriggerChange}
        onAllowPushChange={props.onAllowPushChange}
      />
    );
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
        groups={graph.groups}
        allowPush={props.allowPush}
        warnings={props.warnings.filter((w) => w.stepId === step.id)}
        onRename={props.onRenameStep}
        onGroupChange={props.onStepGroupChange}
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
  groups,
  allowPush,
  warnings,
  onRename,
  onGroupChange,
  onConfigChange
}: {
  step: WorkflowStep;
  projects: Project[];
  groups: WorkflowGroup[];
  allowPush: boolean;
  warnings: GraphWarning[];
  onRename: (id: string, name: string) => void;
  onGroupChange: (id: string, groupId: string | null) => void;
  onConfigChange: (id: string, patch: Record<string, unknown>) => void;
}) {
  const set = (patch: Record<string, unknown>) => onConfigChange(step.id, patch);

  return (
    <>
      <TextField label="Name" value={step.name} maxLength={WORKFLOW_LIMITS.stepName} onChange={(v) => onRename(step.id, v)} />
      {groups.length > 0 ? (
        <SelectField
          label="Group"
          value={step.groupId ?? ''}
          options={[{ value: '', label: 'None' }, ...groups.map((g) => ({ value: g.id, label: g.name || 'Untitled group' }))]}
          onChange={(v) => onGroupChange(step.id, v === '' ? null : v)}
          hint="Only changes how the canvas is drawn; the run is the same."
        />
      ) : null}
      {step.kind === 'agent' ? <AgentForm config={step.config} projects={projects} set={set} /> : null}
      {step.kind === 'http' ? <HttpForm config={step.config} set={set} /> : null}
      {step.kind === 'git' ? <GitForm config={step.config} projects={projects} allowPush={allowPush} set={set} /> : null}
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
      <ProjectField value={config.projectId ?? ''} projects={projects} onChange={(v) => set({ projectId: v })} />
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
      <SelectField
        label="Session"
        value={config.continueProjectChat === true ? 'project' : 'fresh'}
        options={[
          { value: 'fresh', label: 'A fresh session each run' },
          { value: 'project', label: "Continue the project's chat" }
        ]}
        hint={
          config.continueProjectChat === true
            ? "One chat per project, kept between runs. What it learned about this repository last time — how its migrations run, how its front end deploys — is still there. It grows without bound, and every step pointed at this project shares it. The Chat page does not list it yet."
            : 'Nothing is remembered between runs, and nothing is added to your chat list. The prompt has to carry everything the session needs to know.'
        }
        onChange={(v) => set({ continueProjectChat: v === 'project' })}
      />
      <RetryField value={config.retries ?? 0} set={set} what="A session that failed is started again from the prompt, not resumed." />
    </>
  );
}

/**
 * Extra attempts, on the two kinds that fail for reasons that pass.
 *
 * The waits are stated rather than hidden: a step that silently sat there for twelve seconds before
 * telling you it failed is a step you would file a bug about.
 */
function RetryField({ value, set, what }: { value: number; set: SetConfig; what: string }) {
  const options = [{ value: '0', label: 'No retry' }];
  for (let n = 1; n <= WORKFLOW_LIMITS.retries; n += 1) {
    options.push({ value: String(n), label: n === 1 ? 'Retry once' : `Retry ${n} times` });
  }
  const waits = Array.from({ length: value }, (_, i) => `${(2 * (i + 1))}s`).join(', ');

  return (
    <SelectField
      label="On failure"
      value={String(value)}
      options={options}
      onChange={(v) => set({ retries: Number(v) })}
      hint={value === 0 ? <>The run stops at the first failure. {what}</> : <>Waits {waits} between attempts. {what}</>}
    />
  );
}

function HttpForm({ config, set }: { config: Extract<WorkflowStep, { kind: 'http' }>['config']; set: SetConfig }) {
  const method = config.method ?? 'GET';
  const headers = config.headers ?? [];
  const retry = <RetryField value={config.retries ?? 0} set={set} what="Any status outside 2xx counts as a failure." />;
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
      {retry}
    </>
  );
}

function GitForm({
  config,
  projects,
  allowPush,
  set
}: {
  config: Extract<WorkflowStep, { kind: 'git' }>['config'];
  projects: Project[];
  allowPush: boolean;
  set: SetConfig;
}) {
  const operation = config.operation ?? 'status';
  const spec = GIT_OPERATIONS.find((o) => o.value === operation);
  const writes = spec?.writes === true;
  const isPr = operation === 'open-pr';

  return (
    <>
      <ProjectField value={config.projectId ?? ''} projects={projects} onChange={(v) => set({ projectId: v })} />
      <SelectField label="Operation" value={operation} options={GIT_OPERATIONS} onChange={(v) => set({ operation: v })} />

      {/* Said at the step, not only at the trigger: this is where you find out, and a run that
          failed on a switch two panels away is a run you have to go hunting through. */}
      {writes && !allowPush ? (
        <p className="rounded-control border border-warn/40 bg-fill-warn px-3 py-2 text-[12.5px] leading-snug text-text-primary">
          This writes to the repository, and this workflow is not allowed to. Select the trigger and switch on{' '}
          <strong className="font-medium">Let this workflow push</strong>, or the step will fail.
        </p>
      ) : null}

      {spec?.needs === 'message' ? (
        <TextArea
          label={isPr ? 'Title and body' : 'Commit message'}
          value={config.message ?? ''}
          maxLength={WORKFLOW_LIMITS.message}
          minRows={isPr ? 4 : 2}
          placeholder={isPr ? 'Fix login redirect\n\nCloses {{ trigger.body.key }}.' : 'Fix login redirect ({{ trigger.body.key }})'}
          hint={isPr ? 'The first line is the title; anything after a blank line is the body.' : undefined}
          onChange={(v) => set({ message: v })}
        />
      ) : null}

      {operation === 'commit' ? (
        <SelectField
          label="Commit even when nothing changed"
          value={config.allowEmpty ? 'yes' : 'no'}
          options={[
            { value: 'no', label: 'No, skip when there is nothing staged' },
            { value: 'yes', label: 'Yes, make an empty commit' }
          ]}
          hint="Lets a deployment that starts on a push have something to push when the code has not changed."
          onChange={(v) => set({ allowEmpty: v === 'yes' })}
        />
      ) : null}

      {spec?.needs === 'branch' || operation === 'push' || isPr ? (
        <TextField
          label={isPr ? 'Base branch' : operation === 'push' ? 'Branch' : 'Branch name'}
          value={config.branch ?? ''}
          mono
          maxLength={WORKFLOW_LIMITS.branch}
          placeholder={isPr ? 'main' : 'task/{{ trigger.body.key }}'}
          hint={
            isPr
              ? 'Left empty, the pull request opens against the repository default branch.'
              : operation === 'push'
                ? 'Left empty, whatever is checked out is pushed.'
                : 'Created if it does not exist, switched to if it does, so a second run lands on the same branch.'
          }
          onChange={(v) => set({ branch: v })}
        />
      ) : null}

      <Note>
        Staging is its own step, so what gets committed is something you drew rather than something this
        guessed. Force-push and <code className="font-mono">reset --hard</code> are not here and will not be:
        arming a workflow lets it publish work, not destroy work you cannot get back.
      </Note>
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

function TriggerForm({
  trigger,
  allowPush,
  onChange,
  onAllowPushChange
}: {
  trigger: WorkflowTrigger;
  allowPush: boolean;
  onChange: (patch: Partial<WorkflowTrigger>) => void;
  onAllowPushChange: (allow: boolean) => void;
}) {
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
        <WebhookFields path={config.path ?? ''} secret={config.secret ?? ''} onChange={setConfig} />
      ) : null}
      {trigger.kind === 'schedule' ? <ScheduleFields cron={config.cron ?? ''} onChange={setConfig} /> : null}

      {/*
        The arming switch. It lives on the trigger because this is the panel you are in before a
        run, and it is persisted rather than asked at start time because a schedule fires at 3am
        with nobody to ask — a prompt would mean the unattended case could never finish, which is
        the case it exists for.
      */}
      <SelectField
        label="Repository writes"
        value={allowPush ? 'on' : 'off'}
        options={[
          { value: 'off', label: 'Read only' },
          { value: 'on', label: 'Let this workflow push' }
        ]}
        hint={
          allowPush
            ? 'Armed. This workflow may branch, commit, push — to any branch, including the default one — and open pull requests. Force-push and reset --hard stay out whatever this says.'
            : 'Git steps may read and stage, nothing more. A step that tries to commit or push fails and says so.'
        }
        onChange={(v) => onAllowPushChange(v === 'on')}
      />
      {allowPush ? (
        <p className="rounded-control border border-warn/40 bg-fill-warn px-3 py-2 text-[12.5px] leading-snug text-text-primary">
          This workflow can publish work without you. Every run writes what it did to the run log, and{' '}
          <code className="font-mono">git log</code> in the repository is the other record.
        </p>
      ) : null}

      <Note>The trigger is where every workflow starts, so it cannot be deleted.</Note>
    </>
  );
}

/**
 * The webhook trigger's fields, plus the two things a person actually needs from this panel: the
 * URL to give the other service, and a command that proves it works.
 *
 * There is no enable switch. The URL is live as soon as the path is valid, because a switch that
 * can be off is one more reason for a delivery to vanish silently, and the path field is already
 * the on/off control — empty means nothing listens.
 */
function WebhookFields({
  path,
  secret,
  onChange
}: {
  path: string;
  secret: string;
  onChange: (patch: Record<string, string>) => void;
}) {
  const stored = normaliseHookPath(path);
  const url = stored ? `${window.location.origin}${WEBHOOK_PREFIX}/${stored}` : '';
  const curl = url
    ? [
        `curl -X POST ${url}`,
        ...(secret.trim() ? [`  -H "X-Flight-Deck-Secret: ${secret.trim()}"` ] : []),
        '  -H "Content-Type: application/json"',
        `  -d '{"ticket":{"id":42,"title":"Login is broken"}}'`
      ].join(' \\\n')
    : '';

  return (
    <>
      <TextField
        label="Path"
        value={path}
        mono
        placeholder="ticket-opened"
        maxLength={120}
        onChange={(v) => onChange({ path: v })}
        hint={
          path.trim() && !stored ? (
            <span className="text-danger">
              Letters, numbers, dashes, underscores and slashes only — nothing listens until this is one of those.
            </span>
          ) : stored ? (
            <>Served under <code className="font-mono">{WEBHOOK_PREFIX}/</code>.</>
          ) : (
            <span className="text-warn">Nothing listens until this has a path.</span>
          )
        }
      />
      {url ? (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="webhook-url">POST to</FieldLabel>
          <CopyBlock id="webhook-url" text={url} />
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <TextField
          label="Secret (optional)"
          type="password"
          value={secret}
          mono
          maxLength={WORKFLOW_LIMITS.secret}
          onChange={(v) => onChange({ secret: v })}
          hint={
            secret.trim()
              ? <>Sent as <code className="font-mono">X-Flight-Deck-Secret</code>, or <code className="font-mono">?secret=</code> on the URL. A delivery without it is refused.</>
              : 'Anything that can reach this machine can start this run. Set one before you point a tunnel at it.'
          }
        />
        <button
          type="button"
          onClick={() => onChange({ secret: newSecret() })}
          className="w-fit rounded-control border border-border-default px-2.5 py-1 text-[12px] font-medium text-text-secondary hover:bg-surface-2 hover:text-text-primary"
        >
          Generate
        </button>
      </div>
      {curl ? (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="webhook-curl">Try it</FieldLabel>
          <CopyBlock id="webhook-curl" text={curl} />
        </div>
      ) : null}
      <Note>
        The body is available to every step: <code className="font-mono">{'{{ trigger.body }}'}</code> for the whole
        thing, or <code className="font-mono">{'{{ trigger.ticket.title }}'}</code> for one field of it when it is
        JSON or a form. Headers read as <code className="font-mono">{'{{ trigger.headers.x-event }}'}</code>.
      </Note>
      <Note>
        Flight Deck listens on this machine only. A service on the internet reaches it through a tunnel you point at
        this port — and that is the moment the secret stops being optional. A delivery that arrives while this
        workflow is already running is refused rather than queued.
      </Note>
    </>
  );
}

/** Ready-made expressions, because the five fields are the part of cron nobody enjoys. */
const CRON_PRESETS: { label: string; cron: string }[] = [
  { label: 'Every hour', cron: '0 * * * *' },
  { label: 'Weekdays at 09:00', cron: '0 9 * * 1-5' },
  { label: 'Every day at 18:00', cron: '0 18 * * *' },
  { label: 'Mondays at 08:30', cron: '30 8 * * 1' }
];

/**
 * The schedule trigger's fields.
 *
 * The expression is checked as it is typed and answered with the next three times it would fire,
 * in this machine's own time zone. A cron expression is write-only otherwise: `30 8 * * 1` is not
 * something anyone should have to run in their head to find out they meant something else.
 */
function ScheduleFields({ cron, onChange }: { cron: string; onChange: (patch: Record<string, string>) => void }) {
  const typed = cron.trim();
  const parsed = typed ? parseCron(typed) : null;
  const upcoming = parsed && 'fields' in parsed ? nextCronTimes(parsed.fields, new Date(), 3) : [];

  return (
    <>
      <TextField
        label="Cron expression"
        value={cron}
        mono
        placeholder="0 9 * * 1-5"
        maxLength={120}
        onChange={(v) => onChange({ cron: v })}
        hint={
          parsed && 'problem' in parsed ? (
            <span className="text-danger">{parsed.problem}</span>
          ) : typed ? (
            <>minute · hour · day of the month · month · day of the week</>
          ) : (
            <span className="text-warn">Nothing runs on its own until this has an expression.</span>
          )
        }
      />
      <div className="flex flex-wrap gap-1.5">
        {CRON_PRESETS.map((preset) => (
          <button
            key={preset.cron}
            type="button"
            onClick={() => onChange({ cron: preset.cron })}
            className="rounded-control border border-border-default px-2 py-1 text-[12px] text-text-secondary hover:bg-surface-2 hover:text-text-primary"
          >
            {preset.label}
          </button>
        ))}
      </div>
      {upcoming.length > 0 ? (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="cron-next">Next</FieldLabel>
          <ul id="cron-next" className="flex flex-col gap-0.5 rounded-control bg-surface-2 px-2 py-1.5">
            {upcoming.map((time) => (
              <li key={time.toISOString()} className="font-mono text-[12px] leading-snug text-text-secondary">
                {time.toLocaleString(undefined, {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Note>
        Times are this machine's own, and a schedule only fires while Flight Deck is running — a minute that
        passes with it closed, or the machine asleep, is skipped rather than caught up later. A run still going
        when the next minute comes round means that minute is skipped too.
      </Note>
    </>
  );
}

/** A value the user has to take somewhere else, with the one button that gets it there. */
function CopyBlock({ id, text }: { id: string; text: string }) {
  return (
    <div className="group relative">
      <pre
        id={id}
        className="w-full whitespace-pre-wrap break-all rounded-control bg-surface-2 px-2 py-1.5 pr-14 font-mono text-[12px] leading-snug text-text-secondary"
      >
        {text}
      </pre>
      <button
        type="button"
        onClick={() => void navigator.clipboard.writeText(text)}
        className="absolute top-1 right-1 rounded-control border border-border-subtle bg-surface-1 px-1.5 py-0.5 text-[11px] text-text-muted hover:text-text-primary"
      >
        Copy
      </button>
    </div>
  );
}

/** 32 hex characters from the browser's own CSPRNG. Long enough that guessing is not a plan. */
function newSecret(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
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
