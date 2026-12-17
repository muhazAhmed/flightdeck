import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from '../client/app/Sidebar.tsx';
import { SHORTCUT_VIEWS, shortcutLabel } from '@/hooks/useNavShortcuts';

/**
 * `renderToStaticMarkup` runs no effects, so `useTools` never reaches the network and the GitHub row
 * renders its "Checking…" state.
 *
 * THE STORE CANNOT BE DRIVEN FROM HERE, which is worth knowing before you try. Zustand hands
 * `useSyncExternalStore` its *initial* state as the server snapshot, so a `setState` before a render
 * changes nothing and every assertion after it would quietly describe the defaults instead. So this
 * covers the rail as it ships — the default page marked, every row present, each hint on its own row
 * — and the collapsed and active states are checked in the browser instead.
 */
const render = () => renderToStaticMarkup(<Sidebar />);

test('the rail carries every page, in its groups', () => {
  const html = render();
  for (const label of ['Workflows', 'Projects', 'Chat', 'Terminal', 'Settings']) {
    assert.ok(html.includes(label), `${label} should be in the sidebar`);
  }
  assert.ok(html.includes('Build') && html.includes('Work'), 'both group labels are drawn');
  assert.ok(html.includes('GitHub'), 'and the account row');
});

test('exactly one page is marked current, and it is the one that opens', () => {
  const html = render();
  const marks = html.match(/aria-current="page"/g) ?? [];
  assert.equal(marks.length, 1, 'two current pages is two claims about where you are');
  const marked = html.slice(html.indexOf('aria-current="page"'));
  assert.equal(/<span[^>]*>([A-Za-z]+)<\/span>/.exec(marked)?.[1], 'Workflows');
});

test('every hint names the key that actually switches to that page', () => {
  const html = render();
  // Both the hints and the key bindings come from SHORTCUT_VIEWS, so this asserts they cannot drift:
  // hint n must sit on the nth page in that list.
  assert.deepEqual(SHORTCUT_VIEWS, ['workflows', 'projects', 'chat', 'terminal', 'settings']);
  const labels: Record<string, string> = {
    workflows: 'Workflows',
    projects: 'Projects',
    chat: 'Chat',
    terminal: 'Terminal',
    settings: 'Settings'
  };
  SHORTCUT_VIEWS.forEach((view, index) => {
    const hint = shortcutLabel(index);
    const name = labels[view] as string;
    assert.ok(html.includes(hint), `${hint} should be shown`);
    assert.ok(html.indexOf(name) < html.indexOf(hint), `${hint} belongs to ${name}`);
  });
});

test('a hint is drawn for every page and no more', () => {
  const html = render();
  const hints = html.match(/Alt \d|⌥\d/g) ?? [];
  assert.equal(hints.length, SHORTCUT_VIEWS.length);
});
