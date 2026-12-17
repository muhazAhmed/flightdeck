import { useState } from 'react';
import { ExternalLink, RotateCcw } from 'lucide-react';
import { Button } from '@/shared/ui/Button';
import { ConfirmDialog, type ConfirmRequest } from '@/shared/ui/ConfirmDialog';
import { PageHeader } from '@/shared/ui/PageHeader';
import { Card } from './controls/Card';
import { AgentSection } from './sections/AgentSection';
import { GeneralSection } from './sections/GeneralSection';
import { GitIdentitySection } from './sections/GitIdentitySection';
import { GithubSection } from './sections/GithubSection';
import { TerminalSection } from './sections/TerminalSection';
import { UpdatesSection } from './sections/UpdatesSection';
import { useSettings } from './useSettings';

const REPO_URL = 'https://github.com/muhazAhmed/flightdeck';

/**
 * Every section stacked on one scrolling page. With four sections, a nav to jump between them
 * costs more attention than scrolling does.
 */
export function SettingsPage() {
  const { settings, update, reset } = useSettings();
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-bg-base">
      <PageHeader title="Settings" subtitle="Changes apply immediately and are stored on the server." />

      <div className="flex max-w-3xl flex-col gap-5 px-10 pb-12">
        <GeneralSection settings={settings} onUpdate={update} />
        <AgentSection settings={settings} onUpdate={update} />
        {/* After the assistant and before the terminal: it is a connection, not a preference, and the
            workflows that will use it are the reason it is here at all. */}
        <GithubSection />
        <GitIdentitySection settings={settings} onUpdate={update} />
        <TerminalSection settings={settings} onUpdate={update} />
        <UpdatesSection settings={settings} onUpdate={update} />

        <Card title="Reset" icon={<RotateCcw size={14} />}>
          <p className="mb-3 text-[13px] leading-5 text-text-secondary">
            Returns every section to its default. Your projects are untouched.
          </p>
          <div className="flex items-center gap-4">
            <Button
              variant="danger"
              size="sm"
              onClick={() =>
                setConfirm({
                  title: 'Reset settings to defaults?',
                  description:
                    'Appearance, assistant and terminal preferences go back to the shipped values. Your projects are not affected.',
                  files: ['appearance, assistant, terminal, updates'],
                  confirmLabel: 'Reset',
                  tone: 'danger',
                  onConfirm: () => void reset()
                })
              }
            >
              Reset to defaults
            </Button>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="flex items-center gap-1.5 text-[13px] text-accent-bright"
            >
              Flight Deck on GitHub <ExternalLink size={11} />
            </a>
          </div>
        </Card>
      </div>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
