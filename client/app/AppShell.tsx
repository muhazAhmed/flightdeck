import { Suspense, lazy, useEffect, useState } from 'react';
import { ChatPage } from '@/features/chat/ChatPage';
import { ProjectsPage } from '@/features/projects/ProjectsPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { useSettings } from '@/features/settings/useSettings';
import { WorkflowsPage } from '@/features/workflows/WorkflowsPage';
import { useUpdateCheck } from '@/features/updates/useUpdateCheck';
import { useNavShortcuts } from '@/hooks/useNavShortcuts';
import { useWorkspace } from '@/store/workspace';
import { Sidebar } from './Sidebar';

/*
 * xterm is the single heaviest thing this app ships, and most sessions never open a terminal — so it
 * is a lazy chunk, fetched the first time the page is asked for rather than at startup.
 */
const TerminalPage = lazy(() =>
  import('@/features/terminal/TerminalPage').then((module) => ({ default: module.TerminalPage }))
);

/**
 * The frame: one sidebar, one page, nothing floating.
 *
 * Every page owns its own scrolling rather than the shell scrolling around them — the terminal and
 * the chat transcript both need to pin something to the bottom of the viewport, which a page inside
 * a scrolling shell cannot do.
 */
export function AppShell() {
  const view = useWorkspace((s) => s.view);
  // Called for its side effect: the hook writes theme, accent and density onto <html>, which is how
  // a preference repaints the app without re-rendering the tree. See client/styles/themes.css.
  const { settings } = useSettings();
  const setView = useWorkspace((s) => s.setView);
  // Runs at launch so the "update available" toast appears wherever the user lands, not only on Settings.
  useUpdateCheck(settings.checkForUpdates, () => setView('settings'));
  // Alt+1…5. Registered on the shell rather than the sidebar, so they keep working with it collapsed.
  useNavShortcuts();

  /*
   * Once the terminal has been opened it stays mounted, hidden, for the rest of the session.
   *
   * Unmounting it would close the websocket, and the shell is deliberately the one thing that
   * outlives the page you are looking at — walking away from a running dev server must not kill it.
   */
  const [terminalUsed, setTerminalUsed] = useState(false);
  useEffect(() => {
    if (view === 'terminal') setTerminalUsed(true);
  }, [view]);

  return (
    <div className="flex h-full w-full overflow-hidden bg-bg-base text-text-primary">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {view === 'workflows' ? <WorkflowsPage /> : null}
        {view === 'projects' ? <ProjectsPage /> : null}
        {view === 'chat' ? <ChatPage /> : null}
        {terminalUsed ? (
          <div className={view === 'terminal' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
            <Suspense fallback={<p className="px-10 pt-9 text-[13px] text-text-muted">Loading the terminal…</p>}>
              <TerminalPage />
            </Suspense>
          </div>
        ) : null}
        {view === 'settings' ? <SettingsPage /> : null}
      </main>
    </div>
  );
}
