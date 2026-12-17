import { create } from 'zustand';

/**
 * Which page is showing.
 *
 * One field rather than a boolean per page: three mutually-exclusive booleans can represent states
 * that must never happen, and every new page would add another pair of writes to keep in step. Here
 * the exclusivity is the type.
 */
export type View = 'workflows' | 'projects' | 'chat' | 'terminal' | 'settings';

/**
 * Navigation and selection — the only genuinely global state. Server data (projects, workflows,
 * chats) is fetched where it is used rather than mirrored here; two copies of the same list is how
 * a UI starts lying to its user.
 */
interface WorkspaceState {
  view: View;
  /** The workflow open on the Workflows page, or null for the list. */
  selectedWorkflowId: string | null;
  sidebarCollapsed: boolean;
  setView: (view: View) => void;
  selectWorkflow: (id: string | null) => void;
  toggleSidebar: () => void;
}

export const useWorkspace = create<WorkspaceState>((set) => ({
  view: 'workflows',
  selectedWorkflowId: null,
  sidebarCollapsed: false,

  setView: (view) => set({ view }),
  selectWorkflow: (selectedWorkflowId) => set({ selectedWorkflowId }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed }))
}));
