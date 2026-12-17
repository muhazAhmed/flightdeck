import { CheckCircle2, RefreshCw } from 'lucide-react';
import { GitHubMark } from '@/shared/brands/GitHubMark';
import { ToolCard } from '@/features/tools/ToolGate';
import { useTools } from '@/features/tools/useTools';
import { Button } from '@/shared/ui/Button';
import { Skeleton } from '@/shared/ui/Skeleton';
import { Card } from '../controls/Card';

/**
 * The GitHub connection, in the one place a connection belongs.
 *
 * Flight Deck never holds a token. `gh` owns the credential and the system credential store keeps it; this
 * page only asks `gh` what it knows and hands a token straight through when you sign in. That is why signing
 * out is not offered here — it would be `gh auth logout`, a thing the CLI does better and which this app has
 * no business doing behind the CLI's back.
 */
export function GithubSection() {
  const { tools, loading, checks, error, recheck, signIn } = useTools(true);
  const gh = tools?.find((tool) => tool.id === 'gh') ?? null;

  if (!tools && !error) {
    return (
      <Card title="GitHub" icon={<GitHubMark className="size-3.5" />}>
        <Skeleton className="h-16" />
      </Card>
    );
  }

  if (!gh) {
    return (
      <Card title="GitHub" icon={<GitHubMark className="size-3.5" />}>
        <p className="text-[13px] text-text-secondary">Could not check this machine for the GitHub CLI.</p>
        {error ? (
          <pre className="mt-2 max-h-32 overflow-auto rounded bg-surface-2 p-2 font-mono text-[11.5px] whitespace-pre-wrap text-text-secondary">
            {error}
          </pre>
        ) : null}
        <Button className="mt-3" size="sm" disabled={loading} onClick={() => void recheck()}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />
          {loading ? 'Checking…' : 'Try again'}
        </Button>
      </Card>
    );
  }

  // Signed in: the state worth saying in one line, with the way to re-check it and nothing else.
  if (gh.installed && gh.account) {
    return (
      <Card title="GitHub" icon={<GitHubMark className="size-3.5" />}>
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[13px] text-text-primary">
              <CheckCircle2 size={14} className="text-success" />
              Signed in as <span className="font-mono">{gh.account}</span>
            </p>
            <p className="mt-1 text-[12.5px] text-text-muted">
              Through the GitHub CLI{gh.version ? ` (${gh.version})` : ''}. Flight Deck never stores the token.
            </p>
          </div>
          <Button size="sm" disabled={loading} onClick={() => void recheck()}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />
            {loading ? 'Checking…' : 'Check again'}
          </Button>
        </div>
      </Card>
    );
  }

  // Missing or signed out: the same card the rest of the app uses, so there is one explanation of this
  // problem and one fix for it.
  return (
    <Card title="GitHub" icon={<GitHubMark className="size-3.5" />}>
      <ToolCard tool={gh} checks={checks} loading={loading} onRecheck={() => void recheck()} onSignIn={signIn} />
    </Card>
  );
}
