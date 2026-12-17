import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from '@/shared/ui/Button';

interface NewWorkflowDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (name: string, description: string) => Promise<unknown>;
}

/**
 * Two fields and nothing else.
 *
 * A workflow is defined by its graph, which is drawn on the canvas afterwards — asking for a
 * trigger or a project here would be asking before the user has anything to decide with. The name
 * is required because a list of "Untitled" is a list you cannot use.
 */
export function NewWorkflowDialog({ open, onOpenChange, onCreate }: NewWorkflowDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setName('');
      setDescription('');
      setSaving(false);
    }
  }, [open]);

  async function submit() {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const created = await onCreate(trimmed, description.trim());
    setSaving(false);
    if (created) onOpenChange(false);
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-scrim" />
        <Dialog.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            nameRef.current?.focus();
          }}
          className="fixed top-1/2 left-1/2 w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-card border border-border-subtle bg-surface-1 p-6 shadow-popover"
        >
          <Dialog.Title className="text-[15px] font-semibold tracking-[-0.01em] text-text-primary">
            New workflow
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-[13px] text-text-muted">
            Name it for the job it does. You can rename it later.
          </Dialog.Description>

          <label className="mt-5 block text-[12px] font-medium text-text-secondary" htmlFor="workflow-name">
            Name
          </label>
          <input
            id="workflow-name"
            ref={nameRef}
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit();
            }}
            placeholder="Ticket to pull request"
            className="mt-1.5 w-full rounded-control border border-border-default bg-surface-1 px-3 py-2 text-[13px] text-text-primary placeholder:text-text-muted focus:border-accent-bright focus:outline-none"
          />

          <label className="mt-4 block text-[12px] font-medium text-text-secondary" htmlFor="workflow-description">
            Description <span className="font-normal text-text-muted">— optional</span>
          </label>
          <textarea
            id="workflow-description"
            value={description}
            maxLength={300}
            rows={2}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What it does, in one line."
            className="mt-1.5 w-full resize-none rounded-control border border-border-default bg-surface-1 px-3 py-2 text-[13px] text-text-primary placeholder:text-text-muted focus:border-accent-bright focus:outline-none"
          />

          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button variant="ghost">Cancel</Button>
            </Dialog.Close>
            <Button variant="primary" disabled={!name.trim() || saving} onClick={() => void submit()}>
              {saving ? 'Creating…' : 'Create workflow'}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
