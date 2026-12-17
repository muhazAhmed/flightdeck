import { TRIGGER_ID, type StepPosition } from '@shared/workflows';
import type { Selection } from './useWorkflowEditor';
import { edgeAnchor, edgeVisible, groupById, type Graph } from './graph';
import { boxOfGroup } from './groupLayout';
import {
  NODE_WIDTH,
  TRIGGER_SIZE,
  arrivalPoint,
  boxOutputPoint,
  bottomPoint,
  branchBottomPoint,
  branchBoxOutputPoint,
  downEdgeMidpoint,
  downEdgePath,
  edgeMidpoint,
  edgePath,
  nodeHeight,
  routesDown,
  type Box,
  type Point
} from './geometry';

/**
 * One end of an edge as a rectangle, plus whether it has the two outputs a branch has.
 *
 * A collapsed group reports itself as an ordinary node even when a branch is inside it: shut, it
 * has one way out, and that is the one the edge should leave by.
 */
type End = { box: Box; branching: boolean };

function triggerEnd(position: StepPosition): End {
  return { box: { x: position.x, y: position.y, ...TRIGGER_SIZE }, branching: false };
}

function endOf(graph: Graph, stepId: string): End | null {
  const anchor = edgeAnchor(graph, stepId);
  if (anchor.kind === 'group') {
    const group = groupById(graph, anchor.id);
    const box = group && boxOfGroup(graph, group);
    return box ? { box, branching: false } : null;
  }
  const step = graph.steps.find((candidate) => candidate.id === stepId);
  if (!step) return null;
  return {
    box: { x: step.position.x, y: step.position.y, width: NODE_WIDTH, height: nodeHeight(step.kind) },
    branching: step.kind === 'branch'
  };
}

export interface GhostEdge {
  from: Point;
  to: Point;
  refused: boolean;
}

interface EdgeLayerProps {
  graph: Graph;
  selection: Selection;
  ghost: GhostEdge | null;
  onSelectEdge: (id: string) => void;
  onDisconnect: (id: string) => void;
}

/** Marker fills go through a style, not a class: a marker lives in <defs>, outside the edge it paints. */
const MARKERS = [
  { id: 'fd-arrow', fill: 'var(--edge)' },
  { id: 'fd-arrow-accent', fill: 'var(--accent-bright)' },
  { id: 'fd-arrow-danger', fill: 'var(--danger)' }
] as const;

export function EdgeLayer({ graph, selection, ghost, onSelectEdge, onDisconnect }: EdgeLayerProps) {
  const stepsById = new Map(graph.steps.map((step) => [step.id, step]));

  return (
    <svg className="pointer-events-none absolute left-0 top-0 h-px w-px overflow-visible" aria-hidden>
      <defs>
        {MARKERS.map((marker) => (
          // The tip sits exactly on the end of the path; the clearance from the node is in the path
          // itself (geometry's `arrivalPoint`), so the head stays on the line however it curves in.
          <marker
            key={marker.id}
            id={marker.id}
            viewBox="0 0 10 10"
            refX={10}
            refY={5}
            markerWidth={10}
            markerHeight={10}
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0 1 L10 5 L0 9 z" style={{ fill: marker.fill }} />
          </marker>
        ))}
      </defs>

      {graph.edges.map((edge) => {
        if (!edgeVisible(graph, edge)) return null;
        if (!stepsById.has(edge.to)) return null;

        // Both ends as BOXES first. The side an edge leaves by depends on where the other end is,
        // so neither point can be chosen until both rectangles are known.
        const source = edge.from === TRIGGER_ID ? triggerEnd(graph.trigger.position) : endOf(graph, edge.from);
        const target = endOf(graph, edge.to);
        if (!source || !target) return null;

        const down = routesDown(source.box, target.box);
        const label = edge.branchLabel ?? 'true';

        const from = source.branching
          ? down
            ? branchBottomPoint(source.box, label)
            : branchBoxOutputPoint(source.box, label)
          : down
            ? bottomPoint(source.box)
            : boxOutputPoint(source.box);
        const to = arrivalPoint(target.box, down);

        const path = down ? downEdgePath(from, to) : edgePath(from, to);

        const ends = (id: string) => selection?.kind === 'step' && selection.id === id;
        const selected = selection?.kind === 'edge' && selection.id === edge.id;
        const active =
          selected || ends(edge.to) || ends(edge.from) || (edge.from === TRIGGER_ID && selection?.kind === 'trigger');
        const mid = down ? downEdgeMidpoint(from, to) : edgeMidpoint(from, to);

        return (
          <g key={edge.id}>
            {/* A 1.5px line cannot be clicked; the invisible stroke behind it is what takes the pointer. */}
            <path
              d={path}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              className="pointer-events-auto cursor-pointer"
              onPointerDown={(event) => {
                if (event.button === 0) event.stopPropagation();
              }}
              onClick={() => onSelectEdge(edge.id)}
            />
            <path
              d={path}
              fill="none"
              strokeWidth={active ? 2 : 1.5}
              // Dashed false path: the two outputs must be tellable apart without colour.
              strokeDasharray={edge.branchLabel === 'false' ? '6 4' : undefined}
              className={active ? 'stroke-[color:var(--accent-bright)]' : 'stroke-[color:var(--edge)]'}
              markerEnd={`url(#${active ? 'fd-arrow-accent' : 'fd-arrow'})`}
            />
            {selected && (
              <g
                transform={`translate(${mid.x} ${mid.y})`}
                className="pointer-events-auto cursor-pointer"
                role="button"
                aria-label="Delete connection"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onDisconnect(edge.id)}
              >
                <circle r={9} className="fill-[color:var(--surface-1)] stroke-[color:var(--border)]" strokeWidth={1} />
                <path
                  d="M -3 -3 L 3 3 M 3 -3 L -3 3"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  className="stroke-[color:var(--text-secondary)]"
                />
              </g>
            )}
          </g>
        );
      })}

      {ghost && (
        <path
          d={edgePath(ghost.from, ghost.to)}
          fill="none"
          strokeWidth={2}
          strokeDasharray="4 4"
          className={ghost.refused ? 'stroke-[color:var(--danger)]' : 'stroke-[color:var(--accent-bright)]'}
          markerEnd={`url(#${ghost.refused ? 'fd-arrow-danger' : 'fd-arrow-accent'})`}
        />
      )}
    </svg>
  );
}
