import type { ReactElement } from 'react';
import { Clock, GitBranch, Globe, MousePointerClick, Split, StickyNote, type LucideIcon } from 'lucide-react';
import type { StepKind, TriggerKind } from '@shared/workflows';
import { ClaudeMark } from '@/shared/brands/ClaudeMark';

/**
 * What an icon in these tables has to accept. lucide components take far more than this, but a
 * hand-drawn brand mark takes a class and nothing else, and the two have to be interchangeable.
 */
type KindIcon = LucideIcon | ((props: { className?: string }) => ReactElement);

/**
 * One icon and one tint per kind of step, in one place.
 *
 * The canvas, the palette, the inspector and the workflow cards all draw the same tile, so a kind
 * looks the same wherever it appears. The classes are written out in full rather than built from
 * the kind name because Tailwind reads source text, not runtime strings.
 *
 * The tints are CATEGORY, never STATUS — see the comment on the tokens in `styles/tokens.css`.
 */
export const KIND_STYLE: Record<StepKind, { icon: KindIcon; tile: string; ink: string }> = {
  agent: { icon: ClaudeMark, tile: 'bg-kind-agent-fill text-kind-agent', ink: 'text-kind-agent' },
  http: { icon: Globe, tile: 'bg-kind-http-fill text-kind-http', ink: 'text-kind-http' },
  git: { icon: GitBranch, tile: 'bg-kind-git-fill text-kind-git', ink: 'text-kind-git' },
  branch: { icon: Split, tile: 'bg-kind-branch-fill text-kind-branch', ink: 'text-kind-branch' },
  note: { icon: StickyNote, tile: 'bg-kind-note-fill text-kind-note', ink: 'text-kind-note' }
};

/**
 * The same idea for the three ways a run can start, borrowing the step palette rather than adding
 * hues: a workflow's tile is its trigger, so the card and the filter chip agree without a legend.
 * The label is always shown with the icon — a chip has to read in grayscale.
 */
export const TRIGGER_STYLE: Record<TriggerKind, { icon: LucideIcon; label: string; tile: string }> = {
  // Manual takes the accent rather than a hue of its own: pressing Run is the accent action, and
  // the most common trigger reading as the app's own colour is what keeps a list from going grey.
  manual: { icon: MousePointerClick, label: 'Manual', tile: 'bg-accent-subtle text-accent-bright' },
  webhook: { icon: Globe, label: 'Webhook', tile: 'bg-kind-http-fill text-kind-http' },
  schedule: { icon: Clock, label: 'Schedule', tile: 'bg-kind-branch-fill text-kind-branch' }
};
