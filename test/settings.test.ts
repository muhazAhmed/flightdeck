import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS } from '../shared/types.ts';

/**
 * Every accent offered in the UI must exist in themes.css, and every rule there must be reachable
 * from the UI. A mismatch is silent and total: an unmatched `data-accent` leaves the app on the
 * default colour with nothing to explain why, which reads as "the setting is broken".
 *
 * The CSS is split in two: tokens.css holds the LIGHT palette in `:root`, themes.css holds the dark override,
 * the accent sets (light and dark) and the density blocks.
 */
const tokens = readFileSync('client/styles/tokens.css', 'utf8');
const themes = readFileSync(fileURLToPath(new URL('../client/styles/themes.css', import.meta.url)), 'utf8');
// The swatch list lives with the section that renders it, not with the page shell.
const page = readFileSync(
  fileURLToPath(new URL('../client/features/settings/sections/GeneralSection.tsx', import.meta.url)),
  'utf8'
);

/** Accents named in the settings page's swatch list. */
function offeredAccents(): string[] {
  const block = /const ACCENTS[\s\S]*?\n\];/.exec(page)?.[0] ?? '';
  return [...block.matchAll(/name: '([a-z]+)'/g)].map(([, name]) => name ?? '');
}

/** Accents that have a rule in the theme layer. */
function styledAccents(): string[] {
  return [...new Set([...themes.matchAll(/\[data-accent='([a-z]+)'\]/g)].map(([, name]) => name ?? ''))];
}

/**
 * The body of the first rule whose selector is exactly `selector`.
 *
 * Built by scanning rather than by an interpolated regex: escaping a pattern through a template
 * literal is exactly the kind of thing that silently produces a regex matching nothing, and a test
 * that matches nothing passes for the wrong reason.
 */
function ruleBody(css: string, selector: string): string {
  const open = `${selector} {`;
  const start = css.indexOf(open);
  if (start < 0) return '';
  const end = css.indexOf('\n}', start);
  return end < 0 ? '' : css.slice(start + open.length, end);
}

const lightAccent = (accent: string) => ruleBody(themes, `[data-accent='${accent}']`);
const darkAccent = (accent: string) => ruleBody(themes, `[data-theme='dark'][data-accent='${accent}']`);

test('every offered accent has styles, and every styled accent is offered', () => {
  const offered = offeredAccents();
  const styled = styledAccents();
  assert.ok(offered.length >= 5, `expected a real swatch list, found ${offered.length}`);

  for (const accent of offered) {
    assert.ok(styled.includes(accent), `${accent} is offered in settings but has no rule in themes.css`);
  }
  for (const accent of styled) {
    assert.ok(offered.includes(accent), `${accent} is styled but not offered in settings`);
  }
});

test('the default accent is the one tokens.css ships', () => {
  /*
   * The invariant: whatever `DEFAULT_SETTINGS` says must be the accent a fresh `:root` already carries, or
   * the app starts in a colour no setting selected. `:root` and the matching `[data-accent]` block must
   * therefore agree, value for value.
   */
  assert.equal(DEFAULT_SETTINGS.accent, 'violet');
  const root = ruleBody(tokens, ':root');
  const violet = lightAccent('violet');
  for (const variable of ['--accent', '--accent-hover', '--accent-bright', '--accent-subtle']) {
    const rootValue = new RegExp(`${variable}:\\s*([^;]+);`).exec(root)?.[1];
    const violetValue = new RegExp(`${variable}:\\s*([^;]+);`).exec(violet)?.[1];
    assert.ok(rootValue, `tokens.css does not define ${variable}`);
    assert.equal(violetValue, rootValue, `${variable} differs between :root and the default accent's own rule`);
  }
});

test('every accent redefines the whole set of accent variables, in both themes', () => {
  // Overriding the fill but not `--accent-bright` leaves icons the previous colour — a half-applied
  // theme is more confusing than none.
  for (const accent of styledAccents()) {
    for (const [theme, rule] of [['light', lightAccent(accent)], ['dark', darkAccent(accent)]] as const) {
      assert.ok(rule.length > 0, `${accent} has no ${theme}-theme rule`);
      for (const variable of ['--accent:', '--accent-hover:', '--accent-bright:', '--accent-subtle:']) {
        assert.ok(rule.includes(variable), `${accent} (${theme}) does not set ${variable}`);
      }
    }
  }
});

test('the dark theme redefines every surface and text variable that the light theme defines', () => {
  const light = ruleBody(tokens, ':root');
  const dark = ruleBody(themes, `[data-theme='dark']`);
  assert.ok(dark.length > 0, 'themes.css has no dark theme block');
  const surfaceAndText = [...light.matchAll(/(--(?:bg-base|surface-\d|border(?:-subtle)?|text-[a-z]+)):/g)].map(
    ([, name]) => name ?? ''
  );
  assert.ok(surfaceAndText.length >= 9, `expected the full surface and text set, found ${surfaceAndText.length}`);
  for (const variable of surfaceAndText) {
    assert.ok(dark.includes(`${variable}:`), `the dark theme leaves ${variable} at its light value`);
  }
});

test('density only touches the type scale', () => {
  for (const density of ['comfortable', 'compact']) {
    const rule = ruleBody(themes, `[data-density='${density}']`);
    assert.match(rule, /--ui-font-size/, `${density} does not set the font size`);
    // Spacing lives in utility classes; a density rule that tried to change it would be lying.
    assert.ok(!/padding|margin|gap|spacing/.test(rule), `${density} must not attempt to change spacing`);
    const variables = [...rule.matchAll(/(--[a-z-]+):/g)].map(([, name]) => name);
    assert.deepEqual(variables.sort(), ['--ui-font-size', '--ui-line-height'], `${density} touches more than type`);
  }
});
