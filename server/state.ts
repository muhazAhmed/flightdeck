/**
 * The single JSON file that holds projects, chats, and settings.
 *
 * Durability rules, in order of how much they matter:
 *   1. Never write a truncated file — writes go to a temp file and are renamed into
 *      place, so a crash mid-write leaves the previous file intact.
 *   2. Never lose the user's project list to a parse error — a corrupt file is moved
 *      aside as `state.corrupt-<n>.json` rather than overwritten.
 *
 * No message history lives here; see DECISIONS.md — Claude Code owns transcripts.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, type AppState, type Chat, type Project } from '@shared/types';
import { appRoot, stateDir, statePath } from './platform.js';

/** The shape this build writes. A file older than this is migrated on read — see `migrate`. */
const VERSION = 2;

const EMPTY: AppState = {
  version: VERSION,
  lastBrowsedDir: null,
  projects: [],
  chats: [],
  settings: { ...DEFAULT_SETTINGS }
};

function isState(v: unknown): v is AppState {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Partial<AppState>;
  return Array.isArray(s.projects) && Array.isArray(s.chats);
}

let cache: AppState | null = null;

export function read(): AppState {
  if (cache) return cache;
  const p = statePath();
  if (!existsSync(p)) {
    cache = { ...EMPTY };
    return cache;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(p, 'utf8'));
    if (!isState(parsed)) throw new Error('not a state file');
    // Tolerate a file written by an older version missing newer fields.
    cache = migrate({ ...EMPTY, ...parsed });
    return cache;
  } catch {
    // Keep the unreadable file — losing a project list silently is unacceptable.
    let n = 1;
    while (existsSync(join(stateDir(), `state.corrupt-${n}.json`))) n++;
    try {
      renameSync(p, join(stateDir(), `state.corrupt-${n}.json`));
    } catch {
      /* nothing more we can do; fall through to an empty state */
    }
    cache = { ...EMPTY };
    return cache;
  }
}

/**
 * Bring a file written by an older build up to date.
 *
 * Version 2 is the light-first rebuild. A theme saved before it was chosen for an app that no
 * longer exists — the dark console with a diff viewer — so the stored preference is reset to the
 * new default once, and only once. Everything else the user set is left alone, and bumping the
 * version is what stops the reset from happening again the next time they choose dark.
 */
function migrate(state: AppState): AppState {
  if (state.version >= VERSION) return state;
  const migrated: AppState = {
    ...state,
    version: VERSION,
    settings: { ...DEFAULT_SETTINGS, ...(state.settings ?? {}), theme: DEFAULT_SETTINGS.theme }
  };
  write(migrated);
  return migrated;
}

export function write(next: AppState): void {
  mkdirSync(stateDir(), { recursive: true });
  const p = statePath();
  const tmp = `${p}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  renameSync(tmp, p);
  cache = next;
}

/** Read-modify-write in one step, so no caller can forget to persist. */
export function update<T>(fn: (state: AppState) => T): T {
  const state = read();
  const next: AppState = {
    ...state,
    projects: [...state.projects],
    chats: [...state.chats],
    settings: { ...DEFAULT_SETTINGS, ...(state.settings ?? {}) }
  };
  const result = fn(next);
  write(next);
  return result;
}

export function findProject(id: string): Project | undefined {
  return read().projects.find((p) => p.id === id);
}

/**
 * The id of the one project nobody imports: this copy of Flight Deck.
 *
 * The Chat page talks to Claude about Flight Deck itself, so its working directory is the install. It is
 * resolved here rather than stored, because the install can move and a stored path would go stale. The `@`
 * cannot appear in an id made from a folder name, so it can never collide with an imported project.
 */
export const SELF_PROJECT_ID = '@flightdeck';

/** An imported project, or Flight Deck's own install for the reserved id. */
export function resolveProject(id: string): Project | undefined {
  if (id === SELF_PROJECT_ID) {
    return {
      id: SELF_PROJECT_ID,
      name: 'Flight Deck',
      path: appRoot(),
      addedAt: '',
      defaultPermissionMode: read().settings?.defaultPermissionMode ?? 'acceptEdits'
    };
  }
  return findProject(id);
}

/**
 * Resolve what a workflow step's `projectId` turned into, which may have come from a template and
 * so may be a project's NAME rather than its id.
 *
 * Tried in order: the exact id, then a case-insensitive name match, then a case-insensitive id
 * match. Nothing is ever joined into a path — this only ever picks one of the projects already in
 * `state.json`, so a template cannot reach a directory you have not imported (rule 5). An
 * ambiguous name (two projects called the same thing) resolves to neither, because guessing which
 * repository to write to is the one thing this must not do.
 */
export function resolveProjectRef(ref: string): { project: Project } | { problem: string } {
  const needle = ref.trim();
  if (!needle) return { problem: 'This step has no project.' };

  const exact = resolveProject(needle);
  if (exact) return { project: exact };

  const lower = needle.toLowerCase();
  const projects = read().projects;
  const named = projects.filter((p) => p.name.toLowerCase() === lower);
  if (named.length > 1) {
    return { problem: `More than one project is called "${needle}". Use its id instead, or rename one.` };
  }
  if (named[0]) return { project: named[0] };

  const byId = projects.filter((p) => p.id.toLowerCase() === lower);
  if (byId[0]) return { project: byId[0] };

  const known = projects.map((p) => p.name).join(', ');
  return {
    problem: `No project matches "${needle}". Imported projects are: ${known || 'none yet'}.`
  };
}

export function findChat(id: string): Chat | undefined {
  return read().chats.find((c) => c.id === id);
}

/** Only for tests — drops the in-process cache so a fresh read hits disk. */
export function resetCache(): void {
  cache = null;
}
