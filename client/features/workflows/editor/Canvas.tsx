import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import type { RunStepStatus } from '@shared/runs';
import { TRIGGER_ID, type BranchOutput, type StepPosition } from '@shared/workflows';
import { EdgeLayer, type GhostEdge } from './EdgeLayer';
import {
  GRID,
  NODE_WIDTH,
  TRIGGER_SIZE,
  boundsOf,
  branchOutputPoint,
  fitViewport,
  nodeHeight,
  outputPoint,
  screenToCanvas,
  snap,
  triggerOutputPoint,
  zoomAt,
  type Point,
  type Viewport
} from './geometry';
import { stepHidden, stepsInGroup, type Graph, type GraphWarning } from './graph';
import { boxOfGroup } from './groupLayout';
import { GroupFrame } from './GroupFrame';
import { StepNode } from './StepNode';
import { TriggerNode } from './TriggerNode';
import type { Selection } from './useWorkflowEditor';

export interface CanvasProps {
  graph: Graph;
  selection: Selection;
  warnings: GraphWarning[];
  viewport: Viewport;
  onViewportChange: (viewport: Viewport) => void;
  onSizeChange: (size: { width: number; height: number }) => void;
  onSelect: (selection: Selection) => void;
  /** Called on every frame of a node drag — the parent treats these as transient. */
  onNodeDrag: (id: string, position: StepPosition) => void;
  /** The same, for a group: every member moves, so they arrive together in one change. */
  onNodesDrag: (moves: { id: string; position: StepPosition }[]) => void;
  onRenameGroup: (id: string, name: string) => void;
  onToggleGroup: (id: string) => void;
  onDeleteGroup: (id: string) => void;
  /** Pointer up at the end of any drag: the parent turns the gesture into one undo entry + save. */
  onGestureEnd: () => void;
  onConnect: (from: string, to: string, branchLabel?: BranchOutput) => void;
  onDisconnect: (edgeId: string) => void;
  /** Ask whether a connection is allowed; returns a sentence explaining a refusal, or null. */
  connectionProblem: (from: string, to: string, branchLabel?: BranchOutput) => string | null;
  /** How each node fared in the run being watched, if any. Empty when nothing has run. */
  stepStatuses?: Record<string, RunStepStatus>;
}

/** Pointer travel below this is a click, not a drag — a shaky hand must not move a node or deselect it. */
const DRAG_THRESHOLD = 4;
/** Half a port's hit area: how far outside its node's box a node still answers for a drop. */
const PORT_SLACK = 8;
const ZOOM_STEP = 1.2;

interface Connection {
  from: string;
  start: Point;
  pointer: Point;
  /** Pointer in viewport pixels, for the refusal card. */
  screen: Point;
  target: string | null;
  problem: string | null;
}

export function Canvas(props: CanvasProps) {
  const { graph, selection, warnings, viewport, onViewportChange, onSelect } = props;

  const viewportRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  // Gesture handlers outlive the render that created them; they read the newest props from here.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  const [panning, setPanning] = useState(false);
  const [connection, setConnection] = useState<Connection | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      sizeRef.current = { width, height };
      latest.current.onSizeChange({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // React attaches onWheel as passive, so it cannot stop the browser zooming the whole page.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = latest.current.viewport;
      if (event.ctrlKey || event.metaKey) {
        const rect = element.getBoundingClientRect();
        const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        latest.current.onViewportChange(zoomAt(current, anchor, current.zoom * Math.exp(-event.deltaY * 0.01)));
        return;
      }
      const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dy = event.shiftKey ? 0 : event.deltaY;
      latest.current.onViewportChange({ ...current, x: current.x - dx, y: current.y - dy });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const connecting = connection !== null;
  useEffect(() => {
    if (!connecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      cancelled.current = true;
      setConnection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [connecting]);

  const toCanvas = useCallback((clientX: number, clientY: number) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    const screen = { x: clientX - rect.left, y: clientY - rect.top };
    return { screen, canvas: screenToCanvas(screen, latest.current.viewport) };
  }, []);

  /** Run a pointer gesture on `element` until the pointer is released; capture keeps it alive off-element. */
  const track = useCallback(
    (
      event: PointerEvent<HTMLElement>,
      handlers: { move: (e: globalThis.PointerEvent) => void; up: (e: globalThis.PointerEvent) => void }
    ) => {
      const element = event.currentTarget;
      element.setPointerCapture(event.pointerId);
      const end = (e: globalThis.PointerEvent) => {
        element.removeEventListener('pointermove', handlers.move);
        element.removeEventListener('pointerup', end);
        element.removeEventListener('pointercancel', end);
        if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId);
        handlers.up(e);
      };
      element.addEventListener('pointermove', handlers.move);
      element.addEventListener('pointerup', end);
      element.addEventListener('pointercancel', end);
    },
    []
  );

  const startPan = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    const origin = latest.current.viewport;
    const startX = event.clientX;
    const startY = event.clientY;
    const isMiddle = event.button === 1;
    let moved = false;
    if (isMiddle) event.preventDefault();
    setPanning(true);
    track(event, {
      move: (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        moved = true;
        latest.current.onViewportChange({ ...origin, x: origin.x + dx, y: origin.y + dy });
      },
      up: () => {
        setPanning(false);
        if (!moved && !isMiddle) latest.current.onSelect(null);
      }
    });
  };

  const startNodeDrag = (event: PointerEvent<HTMLElement>, id: string, origin: StepPosition) => {
    if (event.button !== 0) return; // middle button falls through to the viewport and pans
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    let last = origin;
    track(event, {
      move: (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        moved = true;
        const zoom = latest.current.viewport.zoom;
        const next = { x: snap(origin.x + dx / zoom), y: snap(origin.y + dy / zoom) };
        if (next.x === last.x && next.y === last.y) return;
        last = next;
        latest.current.onNodeDrag(id, next);
      },
      up: () => {
        if (moved) latest.current.onGestureEnd();
        else latest.current.onSelect(id === TRIGGER_ID ? { kind: 'trigger' } : { kind: 'step', id });
      }
    });
  };

  /** Dragging a group moves its members by one shared, snapped delta, so their layout inside it survives. */
  const startGroupDrag = (event: PointerEvent<HTMLElement>, groupId: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const origins = stepsInGroup(latest.current.graph, groupId).map((step) => ({ id: step.id, ...step.position }));
    let moved = false;
    let lastX = 0;
    let lastY = 0;
    track(event, {
      move: (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        moved = true;
        const zoom = latest.current.viewport.zoom;
        const sx = snap(dx / zoom);
        const sy = snap(dy / zoom);
        if (sx === lastX && sy === lastY) return;
        lastX = sx;
        lastY = sy;
        latest.current.onNodesDrag(origins.map(({ id, x, y }) => ({ id, position: { x: x + sx, y: y + sy } })));
      },
      up: () => {
        if (moved) latest.current.onGestureEnd();
      }
    });
  };

  /**
   * The step under a canvas point. Hit-tested on geometry: a node is a far bigger target than its
   * dot. The slack covers the ports, which hang half outside the node's box — dropping a connection
   * on a node's own dot should still mean that node.
   */
  const stepAt = (point: Point): string | null => {
    const slack = PORT_SLACK;
    for (const step of latest.current.graph.steps) {
      if (stepHidden(latest.current.graph, step.id)) continue; // not drawn, so not a target
      if (step.kind === 'note') continue; // no ports, so nothing can connect to it
      const height = nodeHeight(step.kind);
      if (
        point.x >= step.position.x - slack &&
        point.x <= step.position.x + NODE_WIDTH + slack &&
        point.y >= step.position.y &&
        point.y <= step.position.y + height
      ) {
        return step.id;
      }
    }
    return null;
  };

  const startConnection = (event: PointerEvent<HTMLElement>, from: string, start: Point, label?: BranchOutput) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    cancelled.current = false;
    let target: string | null = null;
    let problem: string | null = null;
    const update = (e: globalThis.PointerEvent) => {
      const { screen, canvas } = toCanvas(e.clientX, e.clientY);
      target = stepAt(canvas);
      problem = target ? latest.current.connectionProblem(from, target, label) : null;
      setConnection({ from, start, pointer: canvas, screen, target, problem });
    };
    update(event.nativeEvent);
    track(event, {
      move: (e) => {
        if (!cancelled.current) update(e);
      },
      up: () => {
        const dropped = cancelled.current ? null : target;
        setConnection(null);
        if (dropped && !problem) latest.current.onConnect(from, dropped, label);
      }
    });
  };

  const fit = () => {
    const { graph: g } = latest.current;
    const boxes = [
      { ...g.trigger.position, ...TRIGGER_SIZE },
      ...g.steps.map((step) => ({ ...step.position, width: NODE_WIDTH, height: nodeHeight(step.kind) }))
    ];
    onViewportChange(fitViewport(boundsOf(boxes), sizeRef.current));
  };

  const zoomBy = (factor: number) => {
    const { width, height } = sizeRef.current;
    onViewportChange(zoomAt(viewport, { x: width / 2, y: height / 2 }, viewport.zoom * factor));
  };

  const warningFor = new Map(warnings.map((warning) => [warning.stepId, warning.message]));
  const ghost: GhostEdge | null = connection && {
    from: connection.start,
    to: connection.pointer,
    refused: connection.problem !== null
  };
  const tile = GRID * 2 * viewport.zoom;

  return (
    <div
      ref={viewportRef}
      onPointerDown={startPan}
      className={`relative h-full w-full touch-none select-none overflow-hidden bg-bg-base ${
        connection ? 'cursor-crosshair' : panning ? 'cursor-grabbing' : 'cursor-grab'
      }`}
      style={{
        backgroundImage: 'radial-gradient(var(--border) 1px, transparent 1px)',
        backgroundSize: `${tile}px ${tile}px`,
        // Half a tile back, so the dots sit on the grid nodes snap to rather than between them.
        backgroundPosition: `${viewport.x - tile / 2}px ${viewport.y - tile / 2}px`
      }}
    >
      {/* A wash of the accent, pinned to the window rather than to the graph, so the canvas has a
          top-left where a run begins instead of being a uniform field of dots. It does not pan: it
          is lighting, not content, and anything that moved with the graph would read as an object. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(70% 75% at 88% 0%, var(--wash) 0%, transparent 66%), radial-gradient(40% 40% at 0% 100%, var(--wash) 0%, transparent 72%)'
        }}
      />

      <div
        className="absolute left-0 top-0"
        style={{
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
          transformOrigin: '0 0'
        }}
      >
        {graph.groups.map((group) => {
          const box = boxOfGroup(graph, group);
          if (!box) return null;
          return (
            <GroupFrame
              key={group.id}
              group={group}
              box={box}
              stepCount={stepsInGroup(graph, group.id).length}
              onRename={(name) => props.onRenameGroup(group.id, name)}
              onToggle={() => props.onToggleGroup(group.id)}
              onDelete={() => props.onDeleteGroup(group.id)}
              onDragPointerDown={(event) => startGroupDrag(event, group.id)}
            />
          );
        })}

        <EdgeLayer
          graph={graph}
          selection={selection}
          ghost={ghost}
          onSelectEdge={(id) => onSelect({ kind: 'edge', id })}
          onDisconnect={props.onDisconnect}
        />

        <TriggerNode
          trigger={graph.trigger}
          selected={selection?.kind === 'trigger'}
          onBodyPointerDown={(event) => startNodeDrag(event, TRIGGER_ID, graph.trigger.position)}
          onPortPointerDown={(event) => startConnection(event, TRIGGER_ID, triggerOutputPoint(graph.trigger.position))}
        />

        {graph.steps.filter((step) => !stepHidden(graph, step.id)).map((step) => (
          <StepNode
            key={step.id}
            step={step}
            selected={selection?.kind === 'step' && selection.id === step.id}
            warning={warningFor.get(step.id)}
            runStatus={props.stepStatuses?.[step.id]}
            target={connection?.target === step.id ? (connection.problem ? 'refused' : 'ok') : null}
            onBodyPointerDown={(event) => startNodeDrag(event, step.id, step.position)}
            onPortPointerDown={(event, output) =>
              startConnection(
                event,
                step.id,
                step.kind === 'branch'
                  ? branchOutputPoint(step.position, output ?? 'true')
                  : outputPoint(step.position, step.kind),
                output
              )
            }
          />
        ))}
      </div>

      {connection?.problem && (
        <div
          className="pointer-events-none absolute max-w-65 rounded-control border border-border-default bg-surface-1 px-2.5 py-1.5 text-xs text-danger shadow-popover"
          style={{ left: connection.screen.x + 14, top: connection.screen.y + 14 }}
        >
          {connection.problem}
        </div>
      )}

      <div
        onPointerDown={(event) => event.stopPropagation()}
        className="absolute bottom-3 right-3 flex cursor-default items-center gap-0.5 rounded-control border border-border-default bg-surface-1 p-0.5 shadow-card"
      >
        <ZoomButton label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <Minus className="h-3.5 w-3.5" aria-hidden />
        </ZoomButton>
        <span className="min-w-10 text-center text-xs tabular-nums text-text-secondary">
          {Math.round(viewport.zoom * 100)}%
        </span>
        <ZoomButton label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}>
          <Plus className="h-3.5 w-3.5" aria-hidden />
        </ZoomButton>
        <span className="mx-0.5 h-4 w-px bg-border-subtle" />
        <ZoomButton label="Fit to screen" onClick={fit}>
          <Maximize className="h-3.5 w-3.5" aria-hidden />
          <span className="text-xs">Fit</span>
        </ZoomButton>
      </div>
    </div>
  );
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="flex h-7 items-center gap-1 rounded-chip px-1.5 text-text-secondary hover:bg-surface-2 hover:text-text-primary"
    >
      {children}
    </button>
  );
}
