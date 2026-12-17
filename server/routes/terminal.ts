/**
 * The terminal's transport: one WebSocket per open shell.
 *
 * A socket rather than SSE because a terminal is bidirectional — keystrokes go up, bytes come down,
 * and resize events go up. SSE would need a second channel for input.
 *
 * Messages are JSON in both directions, which costs a little throughput and buys a resize event and
 * an exit code without inventing a framing scheme. Terminal output is human-paced; the overhead does
 * not matter at this scale.
 */
import type { FastifyInstance } from 'fastify';
import type { TerminalClientMessage, TerminalServerMessage } from '@shared/types';
import * as pty from '../pty.js';
import * as shells from '../shells.js';
import * as state from '../state.js';
import { homeDir } from '../platform.js';

/** The universal terminal's session key. There is one shell, not one per project. */
const KEY = 'universal';

export async function terminalRoutes(app: FastifyInstance): Promise<void> {
  /**
   * What this machine can actually open. Detection is cached server-side, so the picker costs one
   * request per app load and never blocks the terminal from starting.
   */
  app.get('/api/terminal/shells', async () => ({
    profiles: shells.detect(),
    defaultId: shells.defaultProfile().id
  }));

  /**
   * Stop the shell without being attached to it. Idempotent: stopping nothing is the state the caller wanted.
   */
  app.post('/api/terminal/stop', async () => {
    const wasRunning = pty.isRunning(KEY);
    pty.dispose(KEY);
    return { stopped: wasRunning };
  });

  app.get<{ Querystring: { shell?: string } }>(
    '/ws/terminal',
    { websocket: true },
    (socket, req) => {
      const send = (message: TerminalServerMessage) => {
        // The socket can close between a PTY write and this call; a dead socket throws on send.
        try {
          socket.send(JSON.stringify(message));
        } catch {
          /* client already gone */
        }
      };

      /*
       * One shell, keyed by a constant rather than by socket.
       *
       * That is what lets a dev server survive the page being left or reloaded: the socket closes, the shell
       * carries on, and reattaching replays what it printed in the meantime.
       */
      const key = KEY;
      const cwd = homeDir();

      // Requested profile, else the saved preference, else the best one detected. An unknown id falls
      // through to the default rather than erroring: a profile can vanish when a shell is uninstalled,
      // and a stale setting should not cost you a terminal.
      const requested = req.query.shell ?? state.read().settings?.terminalShell;
      const profile = shells.find(requested) ?? shells.defaultProfile();

      const handlers: pty.PtyHandlers = {
        onData: (chunk) => send({ type: 'output', data: chunk }),
        onExit: (code) => {
          send({ type: 'exit', code });
          try {
            socket.close();
          } catch {
            /* already closing */
          }
        }
      };

      let attached;
      try {
        attached = pty.attach(key, cwd, profile, handlers);
      } catch (err) {
        send({
          type: 'error',
          message: 'Could not start a shell.',
          detail: err instanceof Error ? err.message : String(err)
        });
        socket.close();
        return;
      }

      send({
        type: 'ready',
        shell: profile.label,
        shellId: profile.id,
        cwd,
        scrollback: pty.SCROLLBACK_LIMIT,
        restored: attached.restored
      });

      // Replayed as ordinary output, so the client needs no special path for it: xterm renders escape codes the
      // same whether they arrive live or from a buffer.
      // Flagged as a replay: it looks identical in the terminal, but the client must not act on it. See the
      // `replay` note in shared/types.ts.
      if (attached.history.length > 0) send({ type: 'output', data: attached.history, replay: true });

      socket.on('message', (raw: Buffer | string) => {
        let message: TerminalClientMessage;
        try {
          message = JSON.parse(raw.toString()) as TerminalClientMessage;
        } catch {
          return;
        }
        if (message.type === 'input') pty.write(key, message.data);
        else if (message.type === 'resize') pty.resize(key, message.cols, message.rows);
        // An explicit stop, since a closing socket no longer kills the shell. The other path is the route above.
        else if (message.type === 'stop') pty.dispose(key);
      });

      /*
       * A closing socket detaches; it does not kill.
       *
       * The opposite of what this used to do, and the reason is in pty.ts: a dev server must survive the terminal
       * being left for another page or reloaded. `detach` is given these handlers so a stale socket cannot
       * silence a session a newer client has since claimed. Shells still die with the server, and can be stopped
       * explicitly from the UI.
       */
      socket.on('close', () => pty.detach(key, handlers));
      socket.on('error', () => pty.detach(key, handlers));
    }
  );
}
