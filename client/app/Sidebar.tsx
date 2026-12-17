import { Cloud, MessagesSquare, PanelLeft, Settings, SquareTerminal, Workflow, Folders } from 'lucide-react';
import { useTools } from '@/features/tools/useTools';
import { cn } from '@/lib/cn';
import { useWorkspace, type View } from '@/store/workspace';

interface NavItem {
  view: View;
  label: string;
  Icon: typeof Workflow;
}

/**
 * Order is a claim about what this app is for: workflows first, then the repos they run against,
 * then the two manual instruments. Settings is last and visually identical — it is a destination,
 * not a special case, which is why it is not pinned to the bottom edge.
 */
const ITEMS: NavItem[] = [
  { view: 'workflows', label: 'Workflows', Icon: Workflow },
  { view: 'projects', label: 'Projects', Icon: Folders },
  { view: 'chat', label: 'Chat', Icon: MessagesSquare },
  { view: 'terminal', label: 'Terminal', Icon: SquareTerminal },
  { view: 'settings', label: 'Settings', Icon: Settings }
];

export function Sidebar() {
  const view = useWorkspace((s) => s.view);
  const setView = useWorkspace((s) => s.setView);
  const collapsed = useWorkspace((s) => s.sidebarCollapsed);
  const toggle = useWorkspace((s) => s.toggleSidebar);
  // `true`: the sidebar always wants this, and the hook caches server-side, so it costs one request.
  const { tools } = useTools(true);
  const gh = tools?.find((t) => t.id === 'gh') ?? null;

  return (
    <nav
      className={cn(
        'flex h-full shrink-0 flex-col border-r border-border-subtle bg-surface-1',
        collapsed ? 'w-[64px]' : 'w-[232px]'
      )}
      aria-label="Main"
    >
      <div className={cn('flex h-14 items-center gap-2 px-3', collapsed && 'justify-center')}>
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="grid size-8 place-items-center rounded-control text-text-muted transition-colors duration-(--duration-fast) hover:bg-surface-2 hover:text-text-primary"
        >
          <PanelLeft className="size-[17px]" strokeWidth={1.75} />
        </button>
        {!collapsed ? (
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-text-primary">Flight Deck</span>
        ) : null}
      </div>

      <ul className="flex flex-col gap-0.5 px-2.5 py-2">
        {ITEMS.map(({ view: item, label, Icon }) => {
          const active = view === item;
          return (
            <li key={item}>
              <button
                type="button"
                onClick={() => setView(item)}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? label : undefined}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-control px-2.5 py-[7px] text-[13px] transition-colors duration-(--duration-fast)',
                  collapsed && 'justify-center px-0',
                  active
                    ? 'bg-accent-subtle font-medium text-accent-bright'
                    : 'text-text-secondary hover:bg-surface-2 hover:text-text-primary'
                )}
              >
                <Icon className="size-[17px] shrink-0" strokeWidth={active ? 2 : 1.75} />
                {!collapsed ? <span className="truncate">{label}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex-1" />

      {/*
       * Whether `gh` is signed in, where it is a fact about the machine rather than a setting:
       * every workflow that touches GitHub depends on it, so it belongs in the frame, not in a page
       * you have to go looking for. Status is carried by the word, not only by the dot.
       */}
      <button
        type="button"
        onClick={() => setView('settings')}
        title={collapsed ? (gh?.account ? `GitHub: ${gh.account}` : 'GitHub: not signed in') : undefined}
        className={cn(
          'm-2.5 flex items-center gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors duration-(--duration-fast) hover:bg-surface-2',
          collapsed && 'justify-center px-0'
        )}
      >
        <Cloud className="size-[17px] shrink-0 text-text-muted" strokeWidth={1.75} />
        {!collapsed ? (
          <span className="min-w-0 flex-1 truncate text-[12px] text-text-muted">
            {gh?.account ?? (gh ? 'Not signed in' : 'Checking…')}
          </span>
        ) : null}
      </button>
    </nav>
  );
}
