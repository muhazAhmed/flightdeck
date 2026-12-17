import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import * as agent from './agent.js';
import * as runner from './workflowRun.js';
import * as schedule from './schedule.js';
import * as pty from './pty.js';
import { chatRoutes } from './routes/chats.js';
import { projectRoutes } from './routes/projects.js';
import { settingsRoutes } from './routes/settings.js';
import { updateRoutes } from './routes/update.js';
import { terminalRoutes } from './routes/terminal.js';
import { toolRoutes } from './routes/tools.js';
import { workflowRoutes } from './routes/workflows.js';
import { runRoutes } from './routes/runs.js';
import { hookRoutes } from './routes/hooks.js';
import { userRoutes } from './routes/user.js';
import { mcpRoutes } from './routes/mcp.js';
import { PORT } from './platform.js';

const isProduction = process.env.NODE_ENV === 'production';

const app = Fastify({
  logger: { level: isProduction ? 'warn' : 'info', transport: undefined },
  // Diffs and tool results can be large; the default 1MB body cap is too tight.
  bodyLimit: 8 * 1024 * 1024
});

// Terminals are websockets; everything else is plain HTTP.
await app.register(websocket);

await app.register(projectRoutes);
await app.register(workflowRoutes);
await app.register(runRoutes);
// The one route an outside sender calls. Its own plugin scope, because it reads bodies as text.
await app.register(hookRoutes);
await app.register(chatRoutes);
// The second route group meant for a caller that is not the Flight Deck page: a `claude` process
// this app started, talking MCP back to it. Under `/mcp`, like `hooks`, because it is neither.
await app.register(mcpRoutes);
await app.register(userRoutes);
await app.register(toolRoutes);
await app.register(settingsRoutes);
await app.register(updateRoutes);
await app.register(terminalRoutes);

// In development Vite serves the client and proxies here. In production Fastify serves
// the built assets too, so running Flight Deck is one command and one origin.
if (isProduction) {
  const { default: fastifyStatic } = await import('@fastify/static');
  const root = fileURLToPath(new URL('../dist', import.meta.url));
  await app.register(fastifyStatic, { root });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api') || req.url.startsWith('/hooks')) {
      reply.status(404).send({ error: { message: `No such route: ${req.url}` } });
      return;
    }
    reply.sendFile('index.html');
  });
}

// An agent left running after the server dies keeps editing a repo with nobody watching.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void (async () => {
      // A shell outliving the app would keep running against a repo with nobody attached.
      pty.disposeAll();
      // Nothing new should start while the rest is being torn down.
      schedule.stopSchedules();
      // A run holds an agent, so it has to be told first.
      await runner.shutdownRuns();
      await agent.shutdown();
      await app.close();
      process.exit(0);
    })();
  });
}

// Runs the last process died under: nothing to resume, but the record should say what happened.
runner.recoverInterrupted((message) => app.log.info(message));

await app.listen({ port: PORT, host: '127.0.0.1' });

// Only once the server is up: a schedule that fired during startup would run a graph before the
// page it belongs to could be opened to watch it.
schedule.startSchedules((message) => app.log.info(message));
