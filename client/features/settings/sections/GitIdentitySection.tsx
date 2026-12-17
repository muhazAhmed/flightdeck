import { useState } from 'react';
import { Plus, Trash2, UserRound } from 'lucide-react';
import type { GitIdentity, Settings } from '@shared/types';
import { Button } from '@/shared/ui/Button';
import { ConfirmDialog, type ConfirmRequest } from '@/shared/ui/ConfirmDialog';
import { IconButton } from '@/shared/ui/IconButton';
import { Card } from '../controls/Card';
import { Picker } from '../controls/Picker';
import { Row } from '../controls/Row';

interface SectionProps {
  settings: Settings;
  /** Resolves to the server's message when the write was refused, null when it was saved. */
  onUpdate: (patch: Partial<Settings>) => Promise<string | null> | void;
}

const INPUT =
  'w-full rounded-control border border-border-default bg-surface-1 px-2.5 py-1.5 text-[13px] text-text-primary ' +
  'placeholder:text-text-muted focus:border-accent-bright focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-subtle';

const MAX_FIELD = 200;

export function GitIdentitySection({ settings, onUpdate }: SectionProps) {
  const [label, setLabel] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const identities = settings.gitIdentities;
  const canAdd = label.trim() !== '' && name.trim() !== '' && email.trim() !== '';

  const add = async () => {
    setError(null);
    // The server assigns the id; an empty one is the signal to do so.
    const next: GitIdentity[] = [
      ...identities,
      { id: '', label: label.trim(), name: name.trim(), email: email.trim() }
    ];
    const failure = await onUpdate({ gitIdentities: next });
    if (failure) {
      setError(failure);
      return;
    }
    setLabel('');
    setName('');
    setEmail('');
  };

  const remove = (identity: GitIdentity) => {
    // Removing the active identity must clear the selection in the same write, or the server
    // rejects a commitIdentity that points at nothing.
    const patch: Partial<Settings> = {
      gitIdentities: identities.filter((candidate) => candidate.id !== identity.id)
    };
    if (settings.commitIdentity === identity.id) patch.commitIdentity = '';
    void onUpdate(patch);
  };

  return (
    <Card title="Git identity" icon={<UserRound size={14} />}>
      <p className="mb-3 text-[13px] leading-5 text-text-secondary">
        The name and address Flight Deck signs its own automated commits with, meaning the commits a workflow
        makes. It is passed per commit and never written to your git config, so commits you make yourself are
        unaffected. It matters because some deployment hosts only build a commit whose author they recognise as
        a team member, and the wrong address can mean the deploy never runs.
      </p>

      {identities.length > 0 ? (
        <ul className="mb-3 flex flex-col divide-y divide-border-subtle rounded-control border border-border-subtle">
          {identities.map((identity, index) => (
            <li key={`${identity.id}-${index}`} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-medium">{identity.label}</p>
                <p className="truncate font-mono text-[12px] text-text-muted">
                  {identity.name} &lt;{identity.email}&gt;
                </p>
              </div>
              <IconButton
                label={`Delete ${identity.label}`}
                tone="danger"
                icon={<Trash2 size={13} />}
                onClick={() =>
                  setConfirm({
                    title: 'Delete this identity?',
                    description:
                      settings.commitIdentity === identity.id
                        ? 'It is the identity automated commits are signed with. They go back to whatever git decides.'
                        : 'Automated commits are not signed with it, so nothing else changes.',
                    files: [`${identity.label}: ${identity.name} <${identity.email}>`],
                    confirmLabel: 'Delete',
                    tone: 'danger',
                    onConfirm: () => remove(identity)
                  })
                }
              />
            </li>
          ))}
        </ul>
      ) : null}

      <form
        className="mb-1 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (canAdd) void add();
        }}
      >
        <div className="grid gap-2 sm:grid-cols-3">
          <input
            aria-label="Label"
            value={label}
            maxLength={MAX_FIELD}
            placeholder="Label (Work)"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setLabel(e.target.value)}
            className={INPUT}
          />
          <input
            aria-label="Name"
            value={name}
            maxLength={MAX_FIELD}
            placeholder="Name"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setName(e.target.value)}
            className={INPUT}
          />
          <input
            aria-label="Email"
            type="email"
            value={email}
            maxLength={MAX_FIELD}
            placeholder="you@example.com"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT}
          />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={!canAdd}>
            <Plus size={13} /> Add identity
          </Button>
          {error ? (
            <p role="alert" className="min-w-0 flex-1 text-[12.5px] leading-4 text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </form>

      <div className="mt-3 border-t border-border-subtle pt-0">
        <Row
          label="Sign automated commits as"
          hint={
            identities.length === 0
              ? 'Add an identity above to choose one. Until then git decides.'
              : 'Let git decide uses whatever name and address git is already configured with.'
          }
        >
          <Picker
            label="Sign automated commits as"
            value={settings.commitIdentity}
            disabled={identities.length === 0}
            options={[
              { value: '', label: 'Let git decide' },
              ...identities.map((identity) => ({
                value: identity.id,
                label: identity.label,
                hint: `${identity.name} <${identity.email}>`
              }))
            ]}
            onChange={(commitIdentity) => void onUpdate({ commitIdentity })}
          />
        </Row>
      </div>

      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
  );
}
