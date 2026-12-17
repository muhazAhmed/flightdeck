import { TRIGGER_ID } from '@shared/workflows';
import type { Selection } from './useWorkflowEditor';
import { edgeAnchor, edgeVisible, groupById, type Graph } from './graph';
import { boxOfGroup } from './groupLayout';
import {
  boxInputPoint,
  boxOutputPoint,
  branchOutputPoint,
  edgeMidpoint,
  edgePath,
  inputPoint,
  outputPoint,
  triggerOutputPoint,
  type Point
} from './geometry';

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
          // refX past the tip stops the arrow 6px short of the port, so the port dot never hides it.
          <marker
            key={marker.id}
            id={marker.id}
            viewBox="0 0 10 10"
            refX={16}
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
        const target = stepsById.get(edge.to);
        if (!target) return null;
        let from: Point;
        if (edge.from === TRIGGER_ID) {
          from = triggerOutputPoint(graph.trigger.position);
        } else {
          const source = stepsById.get(edge.from);
          if (!source) return null;
          const anchor = edgeAnchor(graph, edge.from);
          const group = anchor.kind === 'group' ? groupById(graph, anchor.id) : undefined;
          const box = group && boxOfGroup(graph, group);
          if (anchor.kind === 'group') {
            if (!box) return null;
            from = boxOutputPoint(box);
          } else {
            from =
              source.kind === 'branch'
                ? branchOutputPoint(source.position, edge.branchLabel ?? 'true')
                : outputPoint(source.position, source.kind);
          }
        }
        const toAnchor = edgeAnchor(graph, edge.to);
        let to: Point;
        if (toAnchor.kind === 'group') {
          const group = groupById(graph, toAnchor.id);
          const box = group && boxOfGroup(graph, group);
          if (!box) return null;
          to = boxInputPoint(box);
        } else {
          to = inputPoint(target.position, target.kind);
        }
        const path = edgePath(from, to);

        const ends = (id: string) => selection?.kind === 'step' && selection.id === id;
        const selected = selection?.kind === 'edge' && selection.id === edge.id;
        const active =
          selected || ends(edge.to) || ends(edge.from) || (edge.from === TRIGGER_ID && selection?.kind === 'trigger');
        const mid = edgeMidpoint(from, to);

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
