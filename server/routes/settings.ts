import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  DEFAULT_SETTINGS,
  MODEL_OPTIONS,
  type AccentName,
  type Density,
  type GitIdentity,
  type PermissionMode,
  type Settings,
  type ThemeName
} from '@shared/types';
import * as state from '../state.js';
import { badRequest } from '../errors.js';

const THEMES: ThemeName[] = ['dark', 'light'];
const ACCENTS: AccentName[] = ['cyan', 'violet', 'blue', 'green', 'amber', 'pink', 'red'];
const DENSITIES: Density[] = ['comfortable', 'compact'];
const PERMISSION_MODES: PermissionMode[] = ['acceptEdits', 'plan', 'bypassPermissions'];
/** Terminal type below 9px is unreadable and above 24px fits nothing; both ends are guards, not taste. */
const FONT_SIZE_RANGE = { min: 9, max: 24 };
/** A cap of 1 or 2 turns cannot finish anything, and past 200 it is not a cap. */
const MAX_TURNS_RANGE = { min: 0, max: 200 };

/**
 * A model id must be one this build offers, or the empty string.
 *
 * Not a free-text field: a typo reaches the CLI as `--model claude-opus-6`, which fails per run with
 * an error that looks like a Flight Deck bug rather than a bad setting.
 */
function isKnownModel(value: string): boolean {
  return MODEL_OPTIONS.some((option) => option.id === value);
}

/**
 * Preferences live beside projects in `state.json` rather than in browser storage: the server is
 * the only thing that persists across a reload, a second tab, or a machine restart, and a setting
 * that silently differs per tab is worse than no setting.
 *
 * Every field is validated against its allowed values. An unknown accent name would otherwise reach
 * the DOM as a `data-accent` attribute that matches no CSS rule, leaving the app looking broken with
 * nothing to explain it.
 */
function current(): Settings {
  return { ...DEFAULT_SETTINGS, ...(state.read().settings ?? {}) };
}

/** Enough identities for the accounts one person actually commits under. */
const MAX_IDENTITIES = 10;
/** Long enough for any real name or address, short enough to stay a git argument. */
const IDENTITY_FIELD = 200;

/**
 * Check a whole identity list, or say what is wrong with it in words the user can act on.
 *
 * The address is checked only for the shape git itself needs — something, an `@`, something. A
 * stricter rule would reject addresses that work, and this is not a signup form: the consequence of
 * a wrong address here is a commit attributed to nobody, which the user sees immediately.
 */
function identitiesProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return 'gitIdentities must be a list.';
  if (value.length > MAX_IDENTITIES) return `That is more than ${MAX_IDENTITIES} identities.`;
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return 'Each identity must be an object.';
    const { label, name, email } = entry as Record<string, unknown>;
    for (const [field, text] of [
      ['label', label],
      ['name', name],
      ['email', email]
    ] as const) {
      if (typeof text !== 'string' || !text.trim()) return `An identity needs a ${field}.`;
      if (text.length > IDENTITY_FIELD) return `An identity's ${field} is too long.`;
    }
    if (!/^[^\s@]+@[^\s@]+$/.test((email as string).trim())) {
      return `"${(email as string).trim()}" is not an email address.`;
    }
  }
  return null;
}

/** Ids are the server's to hand out, so a client cannot choose one that collides with another. */
function withIds(identities: GitIdentity[]): GitIdentity[] {
  return identities.map((entry) => ({
    id: typeof entry.id === 'string' && entry.id ? entry.id : randomUUID(),
    label: entry.label.trim(),
    name: entry.name.trim(),
    email: entry.email.trim()
  }));
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/settings', async (): Promise<Settings> => current());

  app.patch<{ Body: Partial<Settings> }>('/api/settings', async (req, reply) => {
    const patch = req.body ?? {};

    if (patch.theme !== undefined && !THEMES.includes(patch.theme)) {
      return badRequest(reply, `Unknown theme: ${patch.theme}`);
    }
    if (patch.accent !== undefined && !ACCENTS.includes(patch.accent)) {
      return badRequest(reply, `Unknown accent: ${patch.accent}`);
    }
    if (patch.density !== undefined && !DENSITIES.includes(patch.density)) {
      return badRequest(reply, `Unknown density: ${patch.density}`);
    }
    if (patch.terminalShell !== undefined && typeof patch.terminalShell !== 'string') {
      return badRequest(reply, 'terminalShell must be a string.');
    }
    if (
      patch.terminalFontSize !== undefined &&
      (typeof patch.terminalFontSize !== 'number' ||
        !Number.isFinite(patch.terminalFontSize) ||
        patch.terminalFontSize < FONT_SIZE_RANGE.min ||
        patch.terminalFontSize > FONT_SIZE_RANGE.max)
    ) {
      return badRequest(
        reply,
        `Terminal font size must be between ${FONT_SIZE_RANGE.min} and ${FONT_SIZE_RANGE.max}.`
      );
    }
    if (patch.terminalCursorBlink !== undefined && typeof patch.terminalCursorBlink !== 'boolean') {
      return badRequest(reply, 'terminalCursorBlink must be true or false.');
    }
    if (patch.defaultModel !== undefined && !isKnownModel(patch.defaultModel)) {
      return badRequest(reply, `Unknown model: ${patch.defaultModel}`);
    }
    if (patch.defaultPermissionMode !== undefined && !PERMISSION_MODES.includes(patch.defaultPermissionMode)) {
      return badRequest(reply, `Unknown permission mode: ${patch.defaultPermissionMode}`);
    }
    if (
      patch.maxTurns !== undefined &&
      (!Number.isInteger(patch.maxTurns) ||
        patch.maxTurns < MAX_TURNS_RANGE.min ||
        patch.maxTurns > MAX_TURNS_RANGE.max)
    ) {
      return badRequest(
        reply,
        `Turn cap must be a whole number between ${MAX_TURNS_RANGE.min} (no cap) and ${MAX_TURNS_RANGE.max}.`
      );
    }
    if (patch.checkForUpdates !== undefined && typeof patch.checkForUpdates !== 'boolean') {
      return badRequest(reply, 'checkForUpdates must be true or false.');
    }
    if (patch.gitIdentities !== undefined) {
      const problem = identitiesProblem(patch.gitIdentities);
      if (problem) return badRequest(reply, problem);
    }
    if (patch.commitIdentity !== undefined) {
      if (typeof patch.commitIdentity !== 'string') {
        return badRequest(reply, 'commitIdentity must be a string.');
      }
      // Checked against the list this request leaves behind, so setting both at once works and
      // choosing an identity that does not exist does not.
      const identities = patch.gitIdentities ?? current().gitIdentities;
      if (patch.commitIdentity && !identities.some((entry) => entry.id === patch.commitIdentity)) {
        return badRequest(reply, 'That identity does not exist.');
      }
    }

    return state.update((s) => {
      s.settings = { ...DEFAULT_SETTINGS, ...(s.settings ?? {}), ...patch };
      if (patch.gitIdentities !== undefined) s.settings.gitIdentities = withIds(patch.gitIdentities);
      return s.settings;
    });
  });

  /** Back to defaults. */
  app.post('/api/settings/reset', async (): Promise<Settings> =>
    state.update((s) => {
      s.settings = { ...DEFAULT_SETTINGS };
      return s.settings;
    })
  );
}
