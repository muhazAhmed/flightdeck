import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Tooltip from '@radix-ui/react-tooltip';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types.ts';
import { GeneralSection } from '../client/features/settings/sections/GeneralSection.tsx';
import { UpdatesSection } from '../client/features/settings/sections/UpdatesSection.tsx';
import { SettingsPage } from '../client/features/settings/SettingsPage.tsx';

/**
 * The page takes no props: it fetches through `useSettings`. `renderToStaticMarkup` runs no effects, so the
 * page renders with the shipped defaults and never reaches the network. Anything that needs a particular
 * setting renders the section that owns it, which takes `settings` directly.
 *
 * The provider mirrors the app shell: `IconButton` uses a Radix tooltip, which throws outside it.
 */
const withTooltips = (node: ReactNode) => renderToStaticMarkup(<Tooltip.Provider>{node}</Tooltip.Provider>);
const render = () => withTooltips(<SettingsPage />);
const renderGeneral = (settings: Settings = DEFAULT_SETTINGS) =>
  withTooltips(<GeneralSection settings={settings} onUpdate={() => {}} />);
/** The only section left with a switch now that General's behaviour card is gone. */
const renderUpdates = (settings: Settings = DEFAULT_SETTINGS) =>
  withTooltips(<UpdatesSection settings={settings} onUpdate={() => {}} />);

/** How many times a card is titled `label`. */
const titled = (html: string, label: string) => (html.match(new RegExp(`>${label}<`, 'g')) ?? []).length;

test('General is appearance only, with no source-control or last-project controls left', () => {
  const html = renderGeneral();
  assert.match(html, />Appearance</);
  assert.equal(titled(html, 'Behaviour'), 0, 'the Behaviour card held only dead settings');
  assert.ok(!/source-control|Reopen last project|diffs/i.test(html), 'copy for removed features lingers');
});

test('every surviving section is reachable on the one page', () => {
  const html = render();
  // One marker per section, each a card title only that section renders. There is no nav any more, so the
  // page itself is the only way to reach a section — a section dropped from it would be unreachable.
  const markers = {
    General: 'Appearance',
    Assistant: 'Defaults for new work',
    Terminal: 'Shell',
    Updates: 'This install'
  };
  for (const [section, label] of Object.entries(markers)) {
    assert.ok(titled(html, label) >= 1, `${section} is missing from the page (no card titled "${label}")`);
  }
  // The sections that were removed must not linger as dead entries.
  for (const gone of ['Git &amp; Commit', 'Shortcuts', 'Privacy']) {
    assert.equal(titled(html, gone), 0, `${gone} should be gone`);
  }
  assert.ok(!/>Not built yet</.test(html), 'no section should be a placeholder');
});

test('every accent swatch is rendered with an accessible name', () => {
  const html = renderGeneral();
  for (const label of ['Cyan', 'Violet', 'Blue', 'Green', 'Amber', 'Pink', 'Red']) {
    assert.match(html, new RegExp(`aria-label="${label}"`), `${label} swatch missing`);
  }
});

test('the selected accent and theme are reflected in the markup', () => {
  const html = renderGeneral({ ...DEFAULT_SETTINGS, accent: 'violet' });
  assert.match(html, /aria-label="Violet"[^>]*aria-pressed="true"/);
  assert.match(html, /aria-label="Cyan"[^>]*aria-pressed="false"/);
});

test('the update toggle exposes its state to assistive tech', () => {
  const on = renderUpdates({ ...DEFAULT_SETTINGS, checkForUpdates: true });
  assert.match(on, /role="switch"[^>]*aria-checked="true"/);
  const off = renderUpdates({ ...DEFAULT_SETTINGS, checkForUpdates: false });
  assert.match(off, /role="switch"[^>]*aria-checked="false"/);
});

test('the switch knob is anchored, not left to its static position', () => {
  // The bug: an absolutely-positioned knob with no `left` takes its static position from the
  // button's centred text alignment, so the translate moved it 20px right of centre and it hung off
  // the track. The anchor is what makes the geometry deterministic.
  const html = renderUpdates();
  const knob = /<span class="([^"]*translate-x[^"]*)"/.exec(html)?.[1] ?? '';
  assert.ok(knob, 'expected to find the knob');
  assert.match(knob, /left-0\.5/, 'the knob must be anchored to the left edge of the track');
  assert.match(knob, /top-0\.5/);
});

test('the knob travels exactly its own travel distance', () => {
  // track 44 - knob 20 - inset 2 - inset 2 = 20px, which is translate-x-5.
  const on = renderUpdates({ ...DEFAULT_SETTINGS, checkForUpdates: true });
  assert.match(on, /translate-x-5/);
  const off = renderUpdates({ ...DEFAULT_SETTINGS, checkForUpdates: false });
  assert.match(off, /translate-x-0/);
  assert.ok(!/translate-x-\[/.test(off), 'no arbitrary pixel values — the travel should be derivable');
});
