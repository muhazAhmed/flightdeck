/**
 * The GitHub side of a project: which repository its `origin` points at.
 *
 * The repository comes from the project, not from the signed-in account — a workflow acts on the repos you
 * imported, so that is the list worth showing.
 */
import type { Project, RepoRef } from '@shared/types';
import { runGit } from './git-exec.js';

/**
 * Read `owner/repo` out of a remote URL.
 *
 * Every shape git accepts, because people clone differently and a project imported from an SSH clone is not a
 * different feature: an `https` clone, the scp-like `git@host:owner/repo.git`, an `ssh://` clone, and any of
 * them with credentials in front, a port, or `.git` missing from the end. The exact strings are in the test —
 * a full URL in a comment here would trip the portability rule, which is right to be blunt about it.
 *
 * `host` is kept rather than assumed to be github.com — an enterprise install is the same shape, and `gh`
 * takes `HOST/OWNER/REPO`.
 */
export function parseRemote(url: string): RepoRef | null {
  const trimmed = url.trim();
  if (trimmed === '') return null;

  // scp-like: git@host:owner/repo.git — not a URL, so it is matched before anything tries to parse it as one.
  const scp = /^[^@/]+@([^:]+):(.+)$/.exec(trimmed);
  const rest = scp ? scp[2] : null;
  if (scp?.[1] && rest) return build(scp[1], rest);

  const url_ = /^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(trimmed);
  if (url_?.[1] && url_[2]) return build(url_[1], url_[2]);
  return null;
}

function build(host: string, path: string): RepoRef | null {
  const parts = path
    .replace(/\.git$/i, '')
    .split('/')
    .filter(Boolean);
  // The last two segments: a self-hosted install can serve from a sub-path.
  if (parts.length < 2) return null;
  const repo = parts[parts.length - 1] as string;
  const owner = parts[parts.length - 2] as string;
  return { host: host.toLowerCase(), owner, repo, isGitHub: host.toLowerCase().endsWith('github.com') };
}

/** Which repository this project pushes to, or null when it has no `origin` at all. */
export async function repoFor(project: Project): Promise<RepoRef | null> {
  const remote = await runGit(project.path, ['remote', 'get-url', 'origin'], 5000);
  if (!remote.ok) return null;
  return parseRemote(remote.stdout);
}
