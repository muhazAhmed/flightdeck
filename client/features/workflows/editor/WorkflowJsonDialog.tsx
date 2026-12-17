import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Copy, X } from 'lucide-react';
import type { Workflow } from '@shared/workflows';
import { Button } from '@/shared/ui/Button';

interface WorkflowJsonDialogProps {
  workflow: Workflow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * The workflow as it is stored, read-only.
 *
 * A workflow is one JSON file on disk and that is not an implementation detail we are hiding — it
 * is the reason there is no database, and the thing you hand to someone else or paste into a bug
 * report. Read-only on purpose: editing text that the canvas also owns is two sources of truth, and
 * the file is right there on disk for anyone who means it.
 */
export function WorkflowJsonDialog({ workflow, open, onOpenChange }: WorkflowJsonDialogProps) {
  const [copied, setCopied] = useState(false);
  const json = JSON.stringify(workflow, null, 2);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {/* z-40/z-50 is not decoration: the editor floats the palette, the inspector and the run
            panel at z-10 in the root stacking context, and a portalled dialog at auto would open
            underneath all three. */}
        <Dialog.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[80vh] w-[min(760px,90vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-card border border-border-default bg-surface-1 shadow-popover">
          <div className="flex items-start gap-3 px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[15px] font-semibold tracking-[-0.01em] text-text-primary">
                {workflow.name}
              </Dialog.Title>
              <Dialog.Description className="mt-0.5 truncate font-mono text-[11.5px] text-text-muted">
                ~/.flightdeck/workflows/{workflow.id}.json
              </Dialog.Description>
            </div>
            <Button
              onClick={() => {
                void navigator.clipboard.writeText(json);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check className="size-4 text-success" strokeWidth={2} /> : <Copy className="size-4" strokeWidth={1.75} />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Dialog.Close
              aria-label="Close"
              className="grid size-7 shrink-0 place-items-center rounded-control text-text-muted hover:bg-surface-2 hover:text-text-primary"
            >
              <X className="size-4" strokeWidth={1.75} />
            </Dialog.Close>
          </div>
          <pre className="min-h-0 flex-1 overflow-auto border-t border-border-subtle bg-surface-2 px-5 py-4 font-mono text-[12px] leading-5 text-text-secondary">
            {json}
          </pre>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
