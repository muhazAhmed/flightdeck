import type { WorkflowGroup } from '@shared/workflows';
import { NODE_WIDTH, groupBox, nodeHeight, type Box } from './geometry';
import { stepsInGroup, type Graph } from './graph';

/**
 * Where a group is drawn right now, or null when it has no members.
 *
 * One place for this so the frame and the edges that attach to it cannot disagree: both read the
 * members' positions, and the group has none of its own.
 */
export function boxOfGroup(graph: Graph, group: WorkflowGroup): Box | null {
  const members = stepsInGroup(graph, group.id).map((step) => ({
    ...step.position,
    width: NODE_WIDTH,
    height: nodeHeight(step.kind)
  }));
  return groupBox(members, group.collapsed === true);
}
