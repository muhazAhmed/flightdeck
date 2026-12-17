import { useEffect } from 'react';
import { Copy, Eraser, ExternalLink, Square } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/shared/ui/Button';
import { PageHeader } from '@/shared/ui/PageHeader';
import { detailOf, messageOf } from '@/lib/http';
import { useSettings } from '@/features/settings/useSettings';
import { ShellMenu } from './ShellMenu';
import { useShellProfiles } from './useShellProfiles';
import { useTerminal } from './useTerminal';

// Built from its code point: a literal CR in source is the first thing a line-ending normaliser eats.
const ENTER = String.fromCharCode(13);

/**
 * The one terminal. A single shell in the home directory that outlives navigation: the page stays mounted
 * (hidden, not unmounted) when another page is showing, so the socket and the xterm instance are never torn
 * down by clicking around. The hook's ResizeObserver refits it when the page is revealed again.
 */
export function TerminalPage() {
  const { settings, update } = useSettings();
  const { profiles, selectedId } = useShellProfiles(settings.terminalShell);
  const { containerRef, status, focus, clear, stop, send, deviceCode, dismissDeviceCode } = useTerminal(
    selectedId,
    { fontSize: settings.terminalFontSize, cursorBlink: settings.terminalCursorBlink }
  );

  // Opening it should mean you can type immediately.
  useEffect(() => {
    if (status.state === 'ready') focus();
  }, [status.state, focus]);

  const onStop = () => {
    stop().catch((err: unknown) => toast.error(messageOf(err), { description: detailOf(err) }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Terminal"
        subtitle="One shell, started in your home directory. It keeps running while you are on another page."
      >
        <ShellMenu
          profiles={profiles}
          selectedId={selectedId}
          runningLabel={status.shell}
          onSelect={(id) => void update({ terminalShell: id })}
        />
        <Button onClick={clear}>
          <Eraser size={14} />
          Clear
        </Button>
        <Button variant="danger" onClick={onStop} disabled={status.state !== 'ready'}>
          <Square size={13} />
          Stop
        </Button>
      </PageHeader>

      {deviceCode ? (
        <div className="mx-10 mb-3 flex flex-wrap items-center gap-3 rounded-card border border-border-default bg-accent-subtle px-4 py-2.5 text-[13px] shadow-card">
          <span className="text-text-secondary">Sign-in code</span>
          <code className="font-mono text-[15px] font-semibold tracking-wider text-text-primary">{deviceCode.code}</code>
          <Button
            size="sm"
            onClick={() =>
              void navigator.clipboard
                .writeText(deviceCode.code)
                .then(() => toast.success('Code copied'))
                .catch((err: unknown) => toast.error(messageOf(err), { description: detailOf(err) }))
            }
          >
            <Copy size={12} />
            Copy code
          </Button>
          {deviceCode.url ? (
            <a
              href={deviceCode.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent-bright hover:underline"
            >
              <ExternalLink size={12} />
              {deviceCode.url}
            </a>
          ) : null}
          <span className="ml-auto flex items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                // What the prompt is waiting for; the CLI then opens the browser with the OS handler.
                send(ENTER);
                focus();
              }}
            >
              Press Enter in the shell
            </Button>
            <Button size="sm" variant="ghost" onClick={dismissDeviceCode}>
              Dismiss
            </Button>
          </span>
        </div>
      ) : null}

      <div className="mx-10 mb-6 flex min-h-0 flex-1 flex-col overflow-hidden rounded-card bg-term-bg shadow-card">
        {/* xterm measures this element, so it needs a real size before it fits. */}
        <div ref={containerRef} onClick={focus} className="min-h-0 flex-1 p-3" />
        {status.state !== 'ready' ? (
          <div className="border-t border-border-subtle px-3 py-1.5 text-[12px] text-term-fg">
            {status.state === 'connecting'
              ? 'Connecting to the shell…'
              : status.state === 'exited'
                ? `${status.message ?? 'The shell exited.'} Pick a shell above to start a new one.`
                : `Could not reach the shell: ${status.message ?? 'no detail was reported.'}`}
          </div>
        ) : null}
      </div>
    </div>
  );
}
