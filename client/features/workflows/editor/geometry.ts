/**
 * The canvas, as arithmetic. No React, no DOM — so every bit of it can be tested, and the
 * interaction code above it never has to reason about coordinate spaces while also handling a
 * pointer event.
 *
 * TWO SPACES, ALWAYS NAMED. "Screen" is pixels in the viewport element; "canvas" is the space the
 * graph is stored in, which is what a step's `position` means. Everything below converts between
 * them explicitly, because a bug where the two are confused shows up as nodes that drift away from
 * the cursor as you zoom, which is maddening to chase after the fact.
 */
import { type StepKind, type StepPosition } from '@shared/workflows';

export interface Point {
  x: number;
  y: number;
}

/** Where the canvas sits in the viewport: a translation in SCREEN pixels, then a scale. */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Panned right of the palette, which floats over the left of the canvas: at the origin the trigger
 * of a new workflow would open hidden behind it.
 */
export const DEFAULT_VIEWPORT: Viewport = { x: 220, y: 40, zoom: 1 };

/** Below this a node is unreadable; above it you are inspecting pixels, not a graph. */
export const MIN_ZOOM = 0.4;
export const MAX_ZOOM = 2;

/** Positions snap to this, which is what keeps a hand-dragged graph looking aligned. */
export const GRID = 8;

export const NODE_WIDTH = 240;

/** Heights are fixed per kind rather than measured: an edge has to be drawn to a port before the
 *  browser has laid the node out, and a measured height makes the first frame wrong. */
const NODE_HEIGHTS: Record<StepKind, number> = {
  agent: 80,
  http: 80,
  git: 80,
  branch: 96,
  note: 80
};

export const TRIGGER_SIZE = { width: 180, height: 64 };

/** Space between a group's frame and the nodes inside it. */
export const GROUP_PADDING = 28;
/** The strip above those nodes that carries the group's name and its collapse control. */
export const GROUP_HEADER = 34;
/** A collapsed group is drawn as one node, so it sits in a row of nodes without standing out. */
export const COLLAPSED_GROUP_SIZE = { width: NODE_WIDTH, height: 80 };

export function nodeHeight(kind: StepKind): number {
  return NODE_HEIGHTS[kind];
}

export function snap(value: number, grid = GRID): number {
  return Math.round(value / grid) * grid;
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToCanvas(point: Point, viewport: Viewport): Point {
  return { x: (point.x - viewport.x) / viewport.zoom, y: (point.y - viewport.y) / viewport.zoom };
}

export function canvasToScreen(point: Point, viewport: Viewport): Point {
  return { x: point.x * viewport.zoom + viewport.x, y: point.y * viewport.zoom + viewport.y };
}

/**
 * Zoom about a fixed screen point — the cursor, or the middle of the viewport.
 *
 * The identity that matters: whatever canvas point was under `anchor` before is under it after. Get
 * this wrong and the graph slides out from under the pointer on every wheel notch.
 */
export function zoomAt(viewport: Viewport, anchor: Point, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom);
  const before = screenToCanvas(anchor, viewport);
  return { zoom, x: anchor.x - before.x * zoom, y: anchor.y - before.y * zoom };
}

/** Where an edge leaves a node: the right-hand side, vertically centred. */
export function outputPoint(position: StepPosition, kind: StepKind): Point {
  return { x: position.x + NODE_WIDTH, y: position.y + nodeHeight(kind) / 2 };
}

/**
 * A branch has two outputs, at a third and two thirds of its height.
 *
 * Thirds rather than halves-of-halves because the labels sit beside them: evenly spaced ports with
 * room for "true" and "false" between them read as two choices, not as one port drawn twice.
 */
export function branchOutputPoint(position: StepPosition, output: 'true' | 'false'): Point {
  const height = nodeHeight('branch');
  return { x: position.x + NODE_WIDTH, y: position.y + (output === 'true' ? height / 3 : (height * 2) / 3) };
}

/** Where an edge arrives: the left-hand side, vertically centred. */
export function inputPoint(position: StepPosition, kind: StepKind): Point {
  return { x: position.x, y: position.y + nodeHeight(kind) / 2 };
}

export function triggerOutputPoint(position: StepPosition): Point {
  return { x: position.x + TRIGGER_SIZE.width, y: position.y + TRIGGER_SIZE.height / 2 };
}

/**
 * The curve between two ports, as an SVG path.
 *
 * A cubic with horizontal handles, so every edge leaves a node going right and arrives going right:
 * the direction of the flow is readable from any single edge, even one that doubles back. The
 * handle length grows with the gap but is clamped, or a long edge becomes a loop and a short one a
 * kink.
 */
export function edgePath(from: Point, to: Point): string {
  const distance = Math.abs(to.x - from.x);
  const handle = Math.min(Math.max(distance / 2, 32), 160);
  return `M ${from.x} ${from.y} C ${from.x + handle} ${from.y}, ${to.x - handle} ${to.y}, ${to.x} ${to.y}`;
}

/** The midpoint of that curve, where its delete affordance sits. Cubic Bézier at t = 0.5. */
export function edgeMidpoint(from: Point, to: Point): Point {
  const distance = Math.abs(to.x - from.x);
  const handle = Math.min(Math.max(distance / 2, 32), 160);
  const c1 = { x: from.x + handle, y: from.y };
  const c2 = { x: to.x - handle, y: to.y };
  return {
    x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8,
    y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8
  };
}

/**
 * The same curve turned ninety degrees: down out of one node and down into the next.
 *
 * Side ports assume the next node is to the right. When it is directly BELOW instead — which is how
 * the steps inside a group are stacked — a side-to-side edge has to travel a whole node's width
 * backwards to get there, and bulges out and back across the nodes to do it. Going down is both
 * shorter and honest about where the flow is heading.
 */
export function downEdgePath(from: Point, to: Point): string {
  const distance = Math.abs(to.y - from.y);
  const handle = Math.min(Math.max(distance / 2, 20), 120);
  return `M ${from.x} ${from.y} C ${from.x} ${from.y + handle}, ${to.x} ${to.y - handle}, ${to.x} ${to.y}`;
}

export function downEdgeMidpoint(from: Point, to: Point): Point {
  const distance = Math.abs(to.y - from.y);
  const handle = Math.min(Math.max(distance / 2, 20), 120);
  const c1 = { x: from.x, y: from.y + handle };
  const c2 = { x: to.x, y: to.y - handle };
  return {
    x: (from.x + 3 * c1.x + 3 * c2.x + to.x) / 8,
    y: (from.y + 3 * c1.y + 3 * c2.y + to.y) / 8
  };
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The smallest box holding every node, in canvas space. Null when there is nothing to frame. */
export function boundsOf(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * The box a group is drawn as, from the boxes of the steps inside it.
 *
 * Derived rather than stored, so a group can never disagree with where its members actually are.
 * Expanded it is their bounds plus padding, with the header above them; collapsed it is one
 * node-sized box pinned to the same top-left corner, so collapsing moves nothing else on the
 * canvas and expanding puts it back exactly where it was.
 *
 * Null when the group holds nothing: an empty group has no place to be, and drawing it at the
 * origin would put it on top of the trigger.
 */
export function groupBox(memberBoxes: Box[], collapsed: boolean): Box | null {
  const bounds = boundsOf(memberBoxes);
  if (!bounds) return null;
  const x = bounds.x - GROUP_PADDING;
  const y = bounds.y - GROUP_PADDING - GROUP_HEADER;
  if (collapsed) return { x, y, ...COLLAPSED_GROUP_SIZE };
  return {
    x,
    y,
    width: bounds.width + GROUP_PADDING * 2,
    height: bounds.height + GROUP_PADDING * 2 + GROUP_HEADER
  };
}

/** Where an edge arrives at a group box: its left-hand side, vertically centred. */
export function boxInputPoint(box: Box): Point {
  return { x: box.x, y: box.y + box.height / 2 };
}

/** Where an edge leaves a group box: its right-hand side, vertically centred. */
export function boxOutputPoint(box: Box): Point {
  return { x: box.x + box.width, y: box.y + box.height / 2 };
}

/**
 * Whether an edge between these two boxes reads better going down than across.
 *
 * Only when the target is BOTH not clear to the right and fully below: that is the vertical stack,
 * and nothing else. An edge that doubles back to a node beside or above its source still goes out
 * sideways, where its long sweep is the readable signal that the flow turned round.
 */
export function routesDown(from: Box, to: Box): boolean {
  return to.x < from.x + from.width && to.y >= from.y + from.height;
}

export function bottomPoint(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height };
}

export function topPoint(box: Box): Point {
  return { x: box.x + box.width / 2, y: box.y };
}

/**
 * A branch's two outputs along the bottom edge, at a third and two thirds of its width.
 *
 * The same thirds as the side ports, turned through ninety degrees, so "true" and "false" stay two
 * visibly separate places to leave from however the edge is routed.
 */
export function branchBottomPoint(box: Box, output: 'true' | 'false'): Point {
  return { x: box.x + (output === 'true' ? box.width / 3 : (box.width * 2) / 3), y: box.y + box.height };
}

/** `branchOutputPoint` against a box rather than a position, for code that already has one. */
export function branchBoxOutputPoint(box: Box, output: 'true' | 'false'): Point {
  return { x: box.x + box.width, y: box.y + (output === 'true' ? box.height / 3 : (box.height * 2) / 3) };
}

/** The input port is a 10px dot centred on the arrival point: half of it, plus a gap to see. */
export const PORT_CLEARANCE = 10;
/** A down edge arrives at a bare top edge, so it only has to not quite touch it. */
export const TOP_CLEARANCE = 4;

/**
 * Where an arrow actually ends — short of the node, so the head never lands under the port dot.
 *
 * The path is shortened here rather than the arrowhead being pulled back with the marker's `refX`.
 * A `refX` pullback is measured along the path's tangent at the very end, so an edge that is still
 * curving hard at its last pixel leaves the head floating beside the line instead of on it. Ending
 * the path early keeps the two together whatever the curve does on the way in.
 */
export function arrivalPoint(box: Box, down: boolean): Point {
  if (down) {
    const top = topPoint(box);
    return { x: top.x, y: top.y - TOP_CLEARANCE };
  }
  const input = boxInputPoint(box);
  return { x: input.x - PORT_CLEARANCE, y: input.y };
}

/**
 * The viewport that frames `bounds` inside a viewport of `size`, with padding.
 *
 * Never zooms past 1: filling the screen with four enormous nodes because that is all there is
 * looks like a bug, and "fit" should mean "show me everything", not "magnify".
 */
export function fitViewport(bounds: Box | null, size: { width: number; height: number }, padding = 64): Viewport {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return DEFAULT_VIEWPORT;
  const zoom = clampZoom(
    Math.min(1, (size.width - padding * 2) / bounds.width, (size.height - padding * 2) / bounds.height)
  );
  return {
    zoom,
    x: size.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: size.height / 2 - (bounds.y + bounds.height / 2) * zoom
  };
}
