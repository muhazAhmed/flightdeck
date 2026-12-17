/**
 * The MCP server: the protocol it speaks, and the one rule that keeps arming meaningful.
 *
 * The storage half runs against a temporary home directory rather than the real `~/.flightdeck` —
 * `stateDir()` asks `os.homedir()` on every call, which reads these two variables, so pointing them
 * somewhere else is enough to keep a test off the user's own workflows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'flightdeck-mcp-'));
process.env.HOME = home;
process.env.USERPROFILE = home;

const { handleRpc, mcpArgs, toolNames, MCP_SERVER_NAME } = await import('../server/mcp.ts');
const workflows = await import('../server/workflows.ts');

test.after(() => rmSync(home, { recursive: true, force: true }));

/** One `tools/call`, unwrapped to the text the agent would see. */
function call(name: string, args: Record<string, unknown> = {}) {
  const response = handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const result = response?.result as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', isError: result.isError === true };
}

test('initialize answers with the version the client asked for', () => {
  const response = handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  const result = response?.result as { protocolVersion: string; serverInfo: { name: string } };
  assert.equal(result.protocolVersion, '2024-11-05', 'the handshake is a negotiation, not an announcement');
  assert.equal(result.serverInfo.name, MCP_SERVER_NAME);
});

test('a notification is answered with nothing at all', () => {
  assert.equal(handleRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('an unknown method is a proper JSON-RPC error', () => {
  const response = handleRpc({ jsonrpc: '2.0', id: 2, method: 'resources/list' });
  assert.equal(response?.error?.code, -32601);
});

test('every tool is listed with a schema, and none of them runs or arms a workflow', () => {
  const response = handleRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const { tools } = response?.result as { tools: { name: string; description: string; inputSchema: unknown }[] };
  assert.ok(tools.length > 0);
  for (const tool of tools) {
    assert.ok(tool.description.length > 20, `${tool.name} needs a description an agent can act on`);
    assert.equal(typeof tool.inputSchema, 'object');
  }
  // The absences are the design. A chat drafts workflows; it does not start them, delete them, or
  // decide that one may write to a repository.
  const names = tools.map((tool) => tool.name).join(' ');
  for (const forbidden of ['run', 'delete', 'remove', 'arm', 'allow_push']) {
    assert.ok(!names.includes(forbidden), `no tool should be able to ${forbidden}`);
  }
});

test('a tool failure comes back as a readable tool result, not an RPC error', () => {
  const response = handleRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_workflow', arguments: {} } });
  assert.equal(response?.error, undefined, 'an agent can read a tool result and retry; an RPC error just ends');
  const { isError, text } = call('get_workflow', {});
  assert.equal(isError, true);
  assert.match(text, /workflowId is required/);
});

test('help names every step kind and says arming is not ours to do', () => {
  const { text } = call('workflow_help');
  for (const kind of ['agent', 'http', 'git', 'branch', 'note']) assert.match(text, new RegExp(`\\b${kind}\\b`));
  assert.match(text, /arm/i);
});

test('a workflow can be created and then drawn', () => {
  const created = JSON.parse(call('create_workflow', { name: 'Nightly tidy' }).text) as { workflowId: string };
  assert.ok(created.workflowId);

  const written = call('set_workflow_graph', {
    workflowId: created.workflowId,
    trigger: { kind: 'schedule', config: { cron: '0 2 * * *' }, position: { x: 120, y: 160 } },
    steps: [
      { id: 'look', kind: 'git', name: 'Status', position: { x: 400, y: 160 }, config: { operation: 'status' } }
    ],
    edges: [{ id: 'edge-look', from: 'trigger', to: 'look' }]
  });
  assert.equal(written.isError, false, written.text);

  const stored = workflows.read(created.workflowId);
  assert.equal(stored?.steps.length, 1);
  assert.equal(stored?.trigger.kind, 'schedule');
  assert.equal(stored?.allowPush, undefined, 'a workflow built from a chat is never armed');
});

test('a graph the editor would refuse is refused here too, and nothing is stored', () => {
  const created = JSON.parse(call('create_workflow', { name: 'Broken' }).text) as { workflowId: string };
  const refused = call('set_workflow_graph', {
    workflowId: created.workflowId,
    steps: [{ id: 'alpha', kind: 'teleport', name: 'Nope', position: { x: 0, y: 0 }, config: {} }]
  });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /teleport/);
  assert.equal(workflows.read(created.workflowId)?.steps.length, 0, 'a refused write leaves the graph alone');
});

test('an armed workflow cannot be edited from a chat', () => {
  const created = JSON.parse(call('create_workflow', { name: 'Ships code' }).text) as { workflowId: string };
  // Armed the way the owner arms it: through storage, not through any tool here.
  workflows.update(created.workflowId, { allowPush: true });

  const refused = call('set_workflow_graph', {
    workflowId: created.workflowId,
    steps: [{ id: 'push', kind: 'git', name: 'Push', position: { x: 0, y: 0 }, config: { operation: 'push' } }]
  });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /armed/i);
  assert.equal(workflows.read(created.workflowId)?.steps.length, 0);
});

test('the CLI flags point at this server, allow exactly our tools, and leave theirs alone', () => {
  const args = mcpArgs();
  const config = JSON.parse(args[args.indexOf('--mcp-config') + 1] ?? '{}') as {
    mcpServers: Record<string, { type: string; url: string } | undefined>;
  };
  const server = config.mcpServers[MCP_SERVER_NAME];
  assert.equal(server?.type, 'http');
  assert.match(server?.url ?? '', /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);

  const allowed = args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--append-system-prompt'));
  assert.deepEqual(allowed, toolNames().map((name) => `mcp__${MCP_SERVER_NAME}__${name}`));

  // Headless has no way to ask a human, so an unlisted tool is denied rather than prompted.
  assert.equal(allowed.length, toolNames().length);
  // The user's own MCP servers are where the tickets come from; hiding them would be the whole point lost.
  assert.ok(!args.includes('--strict-mcp-config'));
});
