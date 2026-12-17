import { ChevronRight, MessagesSquare, PanelLeft, Settings, SquareTerminal, Workflow, Folders } from 'lucide-react';
import { useTools } from '@/features/tools/useTools';
import { GitHubMark } from '@/shared/brands/GitHubMark';
import { SHORTCUT_VIEWS, shortcutLabel } from '@/hooks/useNavShortcuts';
import { cn } from '@/lib/cn';
import { useWorkspace, type View } from '@/store/workspace';
import { Mark } from './Mark';

interface NavItem {
  view: View;
  label: string;
  Icon: typeof Workflow;
}

/**
 * Two groups and a destination.
 *
 * Order is a claim about what this app is for: workflows first, then the repos they run against,
 * then the two manual instruments. The group labels are the claim said out loud — "Build" is what
 * you make, "Work" is what you do by hand — and they give five flat items a shape the eye can
 * land in. Settings sits below a hairline rather than in a group, because it is a destination and
 * not a third category; it is still an ordinary row, not a special case pinned to the floor.
 */
const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Build',
    items: [
      { view: 'workflows', label: 'Workflows', Icon: Workflow },
      { view: 'projects', label: 'Projects', Icon: Folders }
    ]
  },
  {
    label: 'Work',
    items: [
      { view: 'chat', label: 'Chat', Icon: MessagesSquare },
      { view: 'terminal', label: 'Terminal', Icon: SquareTerminal }
    ]
  }
];

const SETTINGS: NavItem = { view: 'settings', label: 'Settings', Icon: Settings };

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
        // A whisper of a gradient, from the white surface to the app's own ground. It is the one
        // thing that keeps a tall flat panel from reading as a blank margin, and it costs no token
        // that is not already in the palette.
        'group/rail relative isolate flex h-full shrink-0 flex-col overflow-hidden border-r border-border-subtle bg-gradient-to-b from-surface-1 to-bg-base',
        collapsed ? 'w-[64px]' : 'w-[236px]'
      )}
      aria-label="Main"
    >
      {/* The accent, pooled at the foot of the rail. It gives a tall column somewhere to end, and
          it is the one place the app's colour appears without also being a control. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-56 bg-[radial-gradient(90%_80%_at_20%_100%,var(--accent-subtle)_0%,transparent_75%)] opacity-70"
      />

      {/* px-5 is not arbitrary: it is the 10px rail gutter plus the 10px pad inside a row, so the
          wordmark starts on the same vertical line as every icon and group label below it. */}
      <header className={cn('flex h-14 items-center gap-2.5 px-5', collapsed && 'justify-center px-0')}>
        {/* The mark is a drawn tile now, not the old PNG that read as a sticker at this size. It
            stays when the rail collapses, because then it is the only thing left saying where you
            are. */}
        <Mark className="size-[19px] shrink-0 text-accent-bright" />
        {collapsed ? null : (
          <span className="flex-1 truncate text-[14.5px] font-semibold tracking-[-0.015em] text-text-primary">
            Flight Deck
          </span>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cn(
            'grid size-7 shrink-0 place-items-center rounded-control text-text-muted transition-colors duration-(--duration-fast) hover:bg-surface-2 hover:text-text-primary',
            // Out of the way until wanted: the header is a wordmark, not a toolbar. Always there
            // when collapsed, because then it is the only way back.
            !collapsed && 'opacity-0 focus-visible:opacity-100 group-hover/rail:opacity-100'
          )}
        >
          <PanelLeft className="size-[17px]" strokeWidth={1.75} />
        </button>
      </header>

      <div className="flex flex-col gap-3 px-2.5 pt-1">
        {GROUPS.map((group) => (
          <section key={group.label} className="flex flex-col gap-0.5">
            {collapsed ? (
              <span aria-hidden className="mx-auto my-1.5 h-px w-6 bg-border-subtle" />
            ) : (
              <h2 className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-text-muted">
                {group.label}
              </h2>
            )}
            {group.items.map((item) => (
              <NavButton key={item.view} item={item} active={view === item.view} collapsed={collapsed} onClick={setView} />
            ))}
          </section>
        ))}
      </div>

      <div className="mx-4 my-3 h-px bg-border-subtle" />

      <div className="px-2.5">
        <NavButton item={SETTINGS} active={view === SETTINGS.view} collapsed={collapsed} onClick={setView} />
      </div>

      <div className="flex-1" />

      {/*
       * Whether `gh` is signed in, where it is a fact about the machine rather than a setting:
       * every workflow that touches GitHub depends on it, so it belongs in the frame, not in a page
       * you have to go looking for. Status is carried by the word, not only by the icon.
       */}
      <button
        type="button"
        onClick={() => setView('settings')}
        title={collapsed ? (gh?.account ? `GitHub: ${gh.account}` : 'GitHub: not signed in') : undefined}
        className={cn(
          'flex items-center gap-2.5 rounded-card border border-border-subtle bg-surface-1 text-left transition-colors duration-(--duration-fast) hover:border-border hover:bg-surface-2',
          collapsed ? 'mx-2.5 mb-3 justify-center px-0 py-2' : 'mx-2.5 mb-3 px-2.5 py-2'
        )}
      >
        {/* The real mark, in a filled disc: an account row wants a face, and a line drawing beside
            two lines of text read as one more nav icon. */}
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-text-primary text-surface-1">
          <GitHubMark className="size-[15px]" />
        </span>
        {collapsed ? null : (
          <>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-text-muted">GitHub</span>
              <span className="truncate text-[12.5px] text-text-secondary">
                {gh?.account ?? (gh ? 'Not signed in' : 'Checking…')}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-text-muted" strokeWidth={1.75} />
          </>
        )}
      </button>
    </nav>
  );
}

function NavButton({
  item,
  active,
  collapsed,
  onClick
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onClick: (view: View) => void;
}) {
  const { Icon, label, view } = item;
  // From the same list the keys are bound off, so a hint cannot name a key that does something else.
  const hint = shortcutLabel(SHORTCUT_VIEWS.indexOf(view));

  return (
    <div className="group/item relative">
      {/* The rail mark. Outside the pill and in the gutter, so the selected row reads as attached
          to the edge of the app rather than floating in the middle of a column. */}
      {active && !collapsed ? (
        <span
          aria-hidden
          className="absolute top-1/2 -left-1.5 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent-bright"
        />
      ) : null}
      <button
        type="button"
        onClick={() => onClick(view)}
        aria-current={active ? 'page' : undefined}
        title={collapsed ? `${label} · ${hint}` : undefined}
        className={cn(
          'flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-[13px] transition-colors duration-(--duration-fast)',
          collapsed && 'justify-center px-0',
          active
            ? 'bg-accent-subtle font-medium text-accent-bright'
            : 'text-text-secondary hover:bg-surface-2 hover:text-text-primary'
        )}
      >
        <Icon className="size-[17px] shrink-0" strokeWidth={active ? 2 : 1.75} />
        {collapsed ? null : (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{label}</span>
            {/* Shown on hover only: the rail should be quiet until you are looking for a way out
                of it. These are real keys — see client/hooks/useNavShortcuts.ts. */}
            <kbd
              className={cn(
                'shrink-0 font-sans text-[10.5px] tracking-[0.02em] text-text-muted opacity-0 transition-opacity duration-(--duration-fast) group-hover/item:opacity-100',
                active && 'text-accent-bright/70'
              )}
            >
              {hint}
            </kbd>
          </>
        )}
      </button>
    </div>
  );
}
