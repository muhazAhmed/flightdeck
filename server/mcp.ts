/**
 * Flight Deck as an MCP server, so a chat can build a workflow instead of describing one.
 *
 * WHY THIS EXISTS. A chat agent is `claude` headless with its working directory set to one of your
 * repositories. It has no idea Flight Deck is running, where workflows are stored, or what a step
 * looks like — so asking a chat for a workflow got you a file in the repo explaining what it would
 * have built. These tools close that gap: the shape arrives as a tool schema rather than as a guess,
 * and writing a graph is a named tool call rather than a shell command reaching outside the project.
 *
 * WHAT IT DELIBERATELY CANNOT DO. There is no tool to run a workflow, to delete one, or to arm one.
 * Arming (`allowPush`) is the owner's act at the keyboard — that is the whole basis of the 2026-12-17
 * narrowing of CLAUDE.md rule 6, and an agent that could arm its own graph would undo it. For the
 * same reason `set_workflow_graph` REFUSES to touch a workflow that is already armed: disarm it in
 * the editor first. An agent may draft something that would push once you arm it; it may not change
 * what an already-trusted workflow does.
 *
 * THE PROTOCOL, BY HAND. MCP over HTTP is JSON-RPC 2.0 in a POST body, and the spec allows a plain
 * `application/json` response for a server that never pushes to the client — which is this one. That
 * is a few dozen lines, so there is no SDK dependency here (CLAUDE.md rule 7). The parts a client
 * needs are `initialize`, `tools/list` and `tools/call`; everything else is answered honestly as
 * "method not found" rather than faked.
 */
import {
  TRIGGER_ID,
  WORKFLOW_LIMITS,
  summarise,
  type Workflow,
  type WorkflowEdge,
  type WorkflowGroup,
  type WorkflowStep,
  type WorkflowTrigger
} from '@shared/workflows';
import * as workflows from './workflows.js';
import * as state from './state.js';
import { graphProblem } from './workflowShape.js';
import { localOrigin } from './platform.js';

/** The name the tools appear under: `mcp__flightdeck__list_workflows`. */
export const MCP_SERVER_NAME = 'flightdeck';

/**
 * The newest protocol version this server is written against.
 *
 * A client that asks for a different one is answered with its own, not with this: the handshake is
 * a negotiation, and these three methods have not changed across the versions in the wild.
 */
const PROTOCOL_VERSION = '2025-06-18';

/* ------------------------------------------------------------------ tools */

interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Returns the text the agent sees. Throwing makes it a tool error, which the agent can read. */
  run: (args: Record<string, unknown>) => unknown;
}

function str(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' ? value : undefined;
}

/** A tool error the agent is meant to read and act on, as opposed to a crash. */
class ToolProblem extends Error {}

function requireWorkflow(args: Record<string, unknown>): Workflow {
  const id = str(args, 'workflowId')?.trim();
  if (!id) throw new ToolProblem('workflowId is required.');
  const workflow = workflows.read(id);
  if (!workflow) throw new ToolProblem(`No workflow has the id ${id}. Call list_workflows first.`);
  return workflow;
}

const POSITION_SCHEMA = {
  type: 'object',
  description: 'Where the node sits on the canvas. x runs left, y runs down, both snap to 8.',
  properties: { x: { type: 'number' }, y: { type: 'number' } },
  required: ['x', 'y']
} as const;

const GRAPH_SCHEMA = {
  type: 'object',
  properties: {
    workflowId: { type: 'string', description: 'The id create_workflow returned, or one from list_workflows.' },
    trigger: {
      type: 'object',
      description: 'What starts a run. Replaces the stored trigger entirely when given.',
      properties: {
        kind: { type: 'string', enum: ['manual', 'webhook', 'schedule'] },
        name: { type: 'string', description: 'What to call this start on the canvas.' },
        config: {
          type: 'object',
          description:
            'manual: {note?}. webhook: {path?, secret?} — path is the bare slug after /hooks/. ' +
            'schedule: {cron} — five fields, local time, e.g. "*/30 * * * *".'
        },
        position: POSITION_SCHEMA
      },
      required: ['kind', 'config', 'position']
    },
    steps: {
      type: 'array',
      description:
        'Every step in the graph. Replaces the stored list entirely — send the whole thing, not a diff. ' +
        'Call workflow_help for what each kind\'s config holds.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Your own id: 3-64 chars, letters digits and dashes. Not "trigger".' },
          kind: { type: 'string', enum: ['agent', 'http', 'git', 'branch', 'note'] },
          name: { type: 'string', description: `At most ${WORKFLOW_LIMITS.stepName} characters.` },
          position: POSITION_SCHEMA,
          groupId: { type: 'string', description: 'The id of a group in `groups`, to draw this step inside it.' },
          config: { type: 'object', description: 'Depends on kind. See workflow_help.' }
        },
        required: ['id', 'kind', 'name', 'position', 'config']
      }
    },
    edges: {
      type: 'array',
      description: 'What is joined to what. Replaces the stored list entirely.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          from: { type: 'string', description: `A step id, or "${TRIGGER_ID}" for the trigger.` },
          to: { type: 'string', description: 'A step id. The trigger can never be a target.' },
          branchLabel: {
            type: 'string',
            enum: ['true', 'false'],
            description: 'Required when `from` is a branch step, and only then.'
          }
        },
        required: ['id', 'from', 'to']
      }
    },
    groups: {
      type: 'array',
      description:
        'Boxes drawn around steps. Layout only — the runner never reads them, so a group cannot change ' +
        'what a workflow does. A step joins one by setting its groupId.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          collapsed: { type: 'boolean', description: 'Draw it shut, as one node.' }
        },
        required: ['id', 'name']
      }
    }
  },
  required: ['workflowId']
} as const;

const HELP = `# Building a Flight Deck workflow

A workflow is a trigger plus steps joined by edges, stored as one JSON file. Build one with
create_workflow (name and description), then set_workflow_graph with the whole graph. The graph
replaces what is stored, so send every step and edge each time — get_workflow first if you are
changing one that exists.

## Step kinds and their config

- **agent** — hand a prompt to Claude in one of your projects.
  \`{ projectId, prompt, continueProjectChat?, model?, permissionMode?, retries? }\`
  \`projectId\` is an id from list_projects, or a template that resolves to one of their ids or names.
  \`continueProjectChat: true\` reuses one long-lived chat per project instead of a fresh session, so
  what the agent learned about that repository last run is still there.
- **http** — call an API. \`{ method, url, headers?: [{name, value}], body?, retries? }\`
- **git** — \`{ projectId, operation, message?, branch?, allowEmpty? }\`
  Operations: \`status\`, \`diff\`, \`stage-all\` run in any workflow. \`branch\`, \`commit\`, \`push\`,
  \`open-pr\` only run when the workflow is ARMED, which only the owner can do in the editor. Build
  them anyway if the job needs them, and say in your reply that the workflow has to be armed.
  There is no force-push, no reset and no history rewrite at any level.
  \`message\` is the commit message, or a PR title with the body after the first blank line.
  \`allowEmpty: true\` commits with nothing staged — the honest way to trigger a deploy that watches
  for a push.
- **branch** — one input, two outputs. \`{ left, operator, right? }\`
  Operators: \`equals\`, \`not-equals\`, \`contains\`, \`matches\` (regex), \`is-empty\`, \`is-not-empty\`.
  The last two ignore \`right\`. Its edges need \`branchLabel: "true"\` or \`"false"\`.
- **note** — \`{ text }\`. Draws a label and does nothing when run. Useful as the end of a dead path.

## Templates

Any text field above may carry \`{{ ... }}\`, resolved when the run happens:
\`{{ steps.<stepId>.output }}\` — what that step produced, as text.
\`{{ steps.<stepId>.json.<field> }}\` — a field of it, when the step answered with JSON.
\`{{ trigger.body }}\` — the webhook delivery that started the run.

## Layout

Positions are canvas pixels. A node is 240 wide and about 80 tall. A readable graph is a left-to-right
row about 290 apart, with anything that belongs together stacked 120 apart in a column and boxed into
a group.

## Limits

${WORKFLOW_LIMITS.steps} steps, ${WORKFLOW_LIMITS.edges} edges, ${WORKFLOW_LIMITS.groups} groups.

Every id — step, edge and group — is 3 to 64 characters of letters, digits and dashes, starting with
a letter or digit. \`e1\` and \`s1\` are too short and will be refused; name them for what they are
(\`triage\`, \`edge-triage-work\`).

## What these tools will not do

Run a workflow, delete one, or arm one. Arming is the switch that lets git steps write, and it is the
owner's to turn on. An armed workflow also cannot be edited through here at all — ask them to disarm
it in the editor if it needs changing.`;

const TOOLS: ToolDefinition[] = [
  {
    name: 'workflow_help',
    title: 'How to build a workflow',
    description:
      'The shape of a Flight Deck workflow: every step kind and its config, the template syntax, the ' +
      'layout conventions and the limits. Read this before building or editing a graph.',
    inputSchema: { type: 'object', properties: {} },
    run: () => HELP
  },
  {
    name: 'list_projects',
    title: 'List projects',
    description:
      'The repositories imported into Flight Deck, as id and name. A workflow step names a project by ' +
      'id; the path it resolves to is the server\'s business and is not returned here.',
    inputSchema: { type: 'object', properties: {} },
    run: () => state.read().projects.map((project) => ({ id: project.id, name: project.name }))
  },
  {
    name: 'list_workflows',
    title: 'List workflows',
    description: 'Every workflow, with its step count, trigger kind and whether it is armed to write to repositories.',
    inputSchema: { type: 'object', properties: {} },
    run: () =>
      workflows.list().map((workflow) => ({ ...summarise(workflow), armed: workflow.allowPush === true }))
  },
  {
    name: 'get_workflow',
    title: 'Read a workflow',
    description: 'The whole graph of one workflow: trigger, steps, edges and groups. Read it before changing it.',
    inputSchema: {
      type: 'object',
      properties: { workflowId: { type: 'string' } },
      required: ['workflowId']
    },
    run: (args) => requireWorkflow(args)
  },
  {
    name: 'create_workflow',
    title: 'Create a workflow',
    description:
      'Create an empty workflow and return its id. It starts with a manual trigger, no steps, and not ' +
      'armed. Follow it with set_workflow_graph to draw the graph.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: `At most ${WORKFLOW_LIMITS.name} characters.` },
        description: { type: 'string', description: 'One line on what it is for.' }
      },
      required: ['name']
    },
    run: (args) => {
      const name = str(args, 'name')?.trim();
      if (!name) throw new ToolProblem('A name is required.');
      if (name.length > WORKFLOW_LIMITS.name) {
        throw new ToolProblem(`A name can be at most ${WORKFLOW_LIMITS.name} characters.`);
      }
      const description = str(args, 'description')?.trim() ?? '';
      if (description.length > WORKFLOW_LIMITS.description) {
        throw new ToolProblem(`A description can be at most ${WORKFLOW_LIMITS.description} characters.`);
      }
      const created = workflows.create(name, description);
      return {
        workflowId: created.id,
        name: created.name,
        next: 'Call workflow_help if you have not, then set_workflow_graph with this workflowId.'
      };
    }
  },
  {
    name: 'set_workflow_graph',
    title: 'Write a workflow graph',
    description:
      'Replace a workflow\'s trigger, steps, edges and groups. Whatever you send replaces what is stored, ' +
      'so send the whole graph. The server checks it and refuses the write with a reason if anything is ' +
      'wrong, leaving the stored graph untouched. An armed workflow cannot be written to at all.',
    inputSchema: GRAPH_SCHEMA as unknown as Record<string, unknown>,
    run: (args) => {
      const stored = requireWorkflow(args);
      // The line that keeps arming meaningful: an agent may draft a graph that would push once the
      // owner arms it, but it can never change one they have already trusted.
      if (stored.allowPush) {
        throw new ToolProblem(
          `"${stored.name}" is armed to write to repositories, so it cannot be edited from a chat. ` +
            'Ask the owner to turn "Repository writes" off in the trigger inspector first.'
        );
      }

      const patch: Partial<Workflow> = {};
      if (args.trigger !== undefined) patch.trigger = args.trigger as WorkflowTrigger;
      if (args.steps !== undefined) patch.steps = args.steps as WorkflowStep[];
      if (args.edges !== undefined) patch.edges = args.edges as WorkflowEdge[];
      if (args.groups !== undefined) patch.groups = args.groups as WorkflowGroup[];
      if (Object.keys(patch).length === 0) throw new ToolProblem('Nothing to write: send trigger, steps, edges or groups.');

      // The same check the editor's own save goes through, so a graph written here can never be one
      // the editor would refuse to open.
      const problem = graphProblem(patch, stored.steps, stored.groups ?? []);
      if (problem) throw new ToolProblem(problem);

      const updated = workflows.update(stored.id, patch);
      if (!updated) throw new ToolProblem('That workflow was deleted while this was being written.');
      return {
        workflowId: updated.id,
        name: updated.name,
        steps: updated.steps.length,
        edges: updated.edges.length,
        saved: updated.updatedAt,
        note: 'Open the Workflows page and reload to see it; the list is fetched on mount, not polled.'
      };
    }
  }
];

/* --------------------------------------------------------------- JSON-RPC */

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface RpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

function ok(id: string | number | null, result: unknown): RpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function fail(id: string | number | null, code: number, message: string): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/** A tool's answer, in the shape `tools/call` returns. Text, because that is what an agent reads. */
function toolResult(value: unknown, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: 'text', text }], isError };
}

/**
 * One JSON-RPC message in, one response out — or null for a notification, which by the spec is
 * answered with no body at all.
 *
 * Exported for the tests: the protocol is the contract with a process we do not control, so it is
 * worth being able to drive it without a socket.
 */
export function handleRpc(message: RpcRequest): RpcResponse | null {
  const id = message.id ?? null;
  const method = message.method;

  // A notification has no id and expects no answer. `notifications/initialized` is the one that
  // actually arrives; anything else is still none of our business to reply to.
  if (message.id === undefined || message.id === null) {
    if (typeof method === 'string' && method.startsWith('notifications/')) return null;
  }

  switch (method) {
    case 'initialize': {
      const asked = message.params?.protocolVersion;
      return ok(id, {
        // Echo what the client asked for when it asked for something: the handshake is a negotiation
        // and these methods have not changed across the versions in use.
        protocolVersion: typeof asked === 'string' ? asked : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: MCP_SERVER_NAME, title: 'Flight Deck', version: '1' },
        instructions:
          'Flight Deck is the console this chat is running inside. These tools read and write its ' +
          'workflows. Call workflow_help before building one.'
      });
    }
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(
        id,
        {
          tools: TOOLS.map(({ name, title, description, inputSchema }) => ({
            name,
            title,
            description,
            inputSchema
          }))
        }
      );
    case 'tools/call': {
      const name = message.params?.name;
      const tool = TOOLS.find((candidate) => candidate.name === name);
      if (!tool) return ok(id, toolResult(`No such tool: ${String(name)}`, true));
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        return ok(id, toolResult(tool.run(args)));
      } catch (err) {
        // Even a real failure comes back as a tool result rather than an RPC error: the agent can
        // read a tool result and try again, where an RPC error only ends the call.
        const detail = err instanceof Error ? err.message : String(err);
        return ok(id, toolResult(err instanceof ToolProblem ? detail : `Flight Deck failed: ${detail}`, true));
      }
    }
    default:
      return fail(id, -32601, `Method not found: ${String(method)}`);
  }
}

/* ------------------------------------------------------- handing it to the CLI */

/**
 * The flags that let one `claude` process see these tools.
 *
 * Three things, all needed. The config points it at this server over HTTP — no second process to
 * spawn and no node path to resolve, which on Windows is a shim and a headache. The allowlist is
 * what stops every call from being refused: headless has no way to ask a human (API.md — this CLI
 * has no `--permission-prompt-tool`), so a tool that is not pre-approved is simply denied. And the
 * system prompt line is what makes the agent reach for a tool rather than write a file about it.
 *
 * `--strict-mcp-config` is deliberately NOT passed: it would hide the user's own MCP servers, which
 * is where the tickets this is all for actually come from.
 */
export function mcpArgs(): string[] {
  const config = {
    mcpServers: {
      [MCP_SERVER_NAME]: { type: 'http', url: `${localOrigin()}/mcp` }
    }
  };
  return [
    '--mcp-config',
    JSON.stringify(config),
    '--allowedTools',
    ...TOOLS.map((tool) => `mcp__${MCP_SERVER_NAME}__${tool.name}`),
    '--append-system-prompt',
    'You are running inside Flight Deck, a local console for building and running workflows. Its own ' +
      `tools are available as mcp__${MCP_SERVER_NAME}__*. When asked to build, change or explain a ` +
      'workflow, use them rather than writing files in this repository: call workflow_help first, then ' +
      'list_projects, then create_workflow and set_workflow_graph. Git steps that write only run once ' +
      'the owner arms the workflow themselves, so say so rather than claiming it will push.'
  ];
}

/** Every tool name, for the tests and for anything that needs to say what was allowed. */
export function toolNames(): string[] {
  return TOOLS.map((tool) => tool.name);
}
