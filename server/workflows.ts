/**
 * Workflows on disk: one JSON file each, under the Flight Deck data directory.
 *
 * A file per workflow rather than a section of `state.json`, for three reasons that all point the
 * same way: a graph is the biggest thing the user will own and rewriting the whole state file to
 * save a node drag is wasteful; a corrupt file loses one workflow instead of the project list; and
 * a file can be copied to another machine or committed to a repo, which is the closest thing to an
 * export this app needs.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_TRIGGER_POSITION, type Workflow, WORKFLOW_VERSION } from '@shared/workflows';
import { stateDir } from './platform.js';

function dir(): string {
  return join(stateDir(), 'workflows');
}

function fileFor(id: string): string {
  return join(dir(), `${id}.json`);
}

/** Ids are generated here and never taken from a request — a caller-supplied id is a path. */
function isOurId(id: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(id);
}

function isWorkflow(value: unknown): value is Workflow {
  if (typeof value !== 'object' || value === null) return false;
  const w = value as Partial<Workflow>;
  return typeof w.id === 'string' && typeof w.name === 'string' && Array.isArray(w.steps) && Array.isArray(w.edges);
}

export function list(): Workflow[] {
  if (!existsSync(dir())) return [];
  const workflows: Workflow[] = [];
  for (const name of readdirSync(dir())) {
    if (!name.endsWith('.json')) continue;
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(dir(), name), 'utf8'));
      // One unreadable file must not hide the rest; it stays on disk to be looked at.
      if (isWorkflow(parsed)) workflows.push(parsed);
    } catch {
      /* skipped, deliberately */
    }
  }
  return workflows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function read(id: string): Workflow | null {
  if (!isOurId(id)) return null;
  const path = fileFor(id);
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return isWorkflow(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Written to a temp file and renamed, so a crash mid-save leaves the previous graph intact. */
function save(workflow: Workflow): Workflow {
  mkdirSync(dir(), { recursive: true });
  const path = fileFor(workflow.id);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(workflow, null, 2), 'utf8');
  renameSync(tmp, path);
  return workflow;
}

export function create(name: string, description = ''): Workflow {
  const now = new Date().toISOString();
  return save({
    id: randomUUID(),
    name,
    description,
    version: WORKFLOW_VERSION,
    // Manual, because it is the only trigger that needs nothing else configured before the
    // workflow can be tried. It has a position because it is a node on the canvas.
    trigger: { kind: 'manual', config: {}, position: { ...DEFAULT_TRIGGER_POSITION } },
    steps: [],
    edges: [],
    createdAt: now,
    updatedAt: now
  });
}

/** Patch the parts the caller sent; everything else is kept, including `createdAt`. */
export function update(id: string, patch: Partial<Omit<Workflow, 'id' | 'createdAt'>>): Workflow | null {
  const existing = read(id);
  if (!existing) return null;
  return save({ ...existing, ...patch, id: existing.id, createdAt: existing.createdAt, updatedAt: new Date().toISOString() });
}

export function remove(id: string): boolean {
  if (!isOurId(id)) return false;
  const path = fileFor(id);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}
