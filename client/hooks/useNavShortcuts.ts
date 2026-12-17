import { useEffect } from 'react';
import { useWorkspace, type View } from '@/store/workspace';

/**
 * Alt+1…5 switch pages.
 *
 * WHY ALT AND NOT THE OBVIOUS ONE. Cmd+1…9 is the browser's own tab switching and Ctrl+1…9 is the
 * same on Windows; a page that tried to take them would either fail silently or steal something the
 * user needs more. Alt (⌥ on a Mac) is free in every browser.
 *
 * Matched on `event.code`, not `event.key`: ⌥1 on a Mac keyboard produces `¡`, and on several
 * European layouts the digits need a modifier of their own. The physical key is the thing the hint
 * in the sidebar is drawn next to.
 */
/** The one list: the sidebar draws its hints from this, so a hint can never name the wrong key. */
export const SHORTCUT_VIEWS: View[] = ['workflows', 'projects', 'chat', 'terminal', 'settings'];

export function useNavShortcuts(): void {
  const setView = useWorkspace((s) => s.setView);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const match = /^Digit([1-9])$/.exec(event.code);
      if (!match) return;
      const view = SHORTCUT_VIEWS[Number(match[1]) - 1];
      if (!view) return;
      // Typing is sacred: a prompt box or a URL field owns every key while it has focus. The
      // terminal is deliberately not exempt — leaving it by keyboard matters more than Alt+1
      // reaching the shell, and nothing else in the app can be left stranded that way.
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        if (!target?.closest('[data-terminal]')) return;
      }
      event.preventDefault();
      setView(view);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setView]);
}

/** What to draw in the sidebar: the key the user would actually press on this machine. */
export function shortcutLabel(index: number): string {
  const mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);
  return mac ? `⌥${index + 1}` : `Alt ${index + 1}`;
}
