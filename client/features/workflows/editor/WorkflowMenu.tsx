import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Copy, MoreVertical, Trash2 } from 'lucide-react';

interface WorkflowMenuProps {
  onCopyId: () => void;
  onDelete: () => void;
}

/**
 * The editor's overflow: what you do to a workflow rather than inside it.
 *
 * Deliberately short. Everything that acts on the graph is on the canvas or in the inspector, and a
 * menu that repeats them is a second place to look for the same thing. Delete is last and separated
 * because it is the only entry here that cannot be undone.
 */
export function WorkflowMenu({ onCopyId, onDelete }: WorkflowMenuProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="More"
        className="grid size-7 shrink-0 place-items-center rounded-control text-text-muted transition-colors duration-(--duration-fast) hover:bg-surface-2 hover:text-text-primary data-[state=open]:bg-surface-2 data-[state=open]:text-text-primary"
      >
        <MoreVertical className="size-4" strokeWidth={1.75} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-56 rounded-md border border-border-default bg-surface-2 p-1 shadow-(--shadow-popover)"
        >
          <DropdownMenu.Item
            onSelect={onCopyId}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] text-text-secondary outline-none hover:bg-surface-3 hover:text-text-primary"
          >
            <Copy className="size-3.5 shrink-0" strokeWidth={1.75} />
            Copy workflow id
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />
          <DropdownMenu.Item
            onSelect={onDelete}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] text-danger outline-none hover:bg-fill-danger"
          >
            <Trash2 className="size-3.5 shrink-0" strokeWidth={1.75} />
            Delete workflow
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
