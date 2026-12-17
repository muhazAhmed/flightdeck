import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIEWPORT,
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_WIDTH,
  PORT_CLEARANCE,
  TOP_CLEARANCE,
  arrivalPoint,
  boundsOf,
  boxInputPoint,
  bottomPoint,
  branchBottomPoint,
  branchBoxOutputPoint,
  branchOutputPoint,
  downEdgeMidpoint,
  downEdgePath,
  routesDown,
  topPoint,
  canvasToScreen,
  clampZoom,
  edgeMidpoint,
  edgePath,
  fitViewport,
  inputPoint,
  nodeHeight,
  outputPoint,
  screenToCanvas,
  snap,
  zoomAt,
  type Viewport
} from '../client/features/workflows/editor/geometry.ts';

const viewport: Viewport = { x: 120, y: -40, zoom: 1.5 };

test('screen and canvas space are exact inverses', () => {
  const point = { x: 317, y: 42 };
  const roundTrip = canvasToScreen(screenToCanvas(point, viewport), viewport);
  assert.ok(Math.abs(roundTrip.x - point.x) < 1e-9);
  assert.ok(Math.abs(roundTrip.y - point.y) < 1e-9);
});

test('zooming keeps whatever was under the cursor under the cursor', () => {
  /*
   * THE BUG THIS PINS. Get this wrong and the graph slides out from under the pointer on every
   * wheel notch — which feels like the canvas fighting you and is maddening to diagnose after the
   * fact, because every individual number looks plausible.
   */
  const anchor = { x: 640, y: 360 };
  const before = screenToCanvas(anchor, viewport);
  for (const zoom of [0.5, 0.9, 1.2, 2]) {
    const after = screenToCanvas(anchor, zoomAt(viewport, anchor, zoom));
    assert.ok(Math.abs(after.x - before.x) < 1e-9, `x drifted at ${zoom}`);
    assert.ok(Math.abs(after.y - before.y) < 1e-9, `y drifted at ${zoom}`);
  }
});

test('zoom is clamped, and zoomAt clamps too', () => {
  assert.equal(clampZoom(0.01), MIN_ZOOM);
  assert.equal(clampZoom(99), MAX_ZOOM);
  assert.equal(zoomAt(viewport, { x: 0, y: 0 }, 99).zoom, MAX_ZOOM);
});

test('ports sit on the edges of the node the geometry claims', () => {
  const position = { x: 100, y: 200 };
  assert.deepEqual(inputPoint(position, 'agent'), { x: 100, y: 200 + nodeHeight('agent') / 2 });
  assert.deepEqual(outputPoint(position, 'agent'), { x: 100 + NODE_WIDTH, y: 200 + nodeHeight('agent') / 2 });
});

test('a condition’s two outputs are apart, in order, and on its right edge', () => {
  const position = { x: 0, y: 0 };
  const yes = branchOutputPoint(position, 'true');
  const no = branchOutputPoint(position, 'false');
  assert.equal(yes.x, NODE_WIDTH);
  assert.equal(no.x, NODE_WIDTH);
  assert.ok(yes.y < no.y, 'true sits above false, which is the order the labels read in');
  assert.ok(no.y - yes.y >= 24, 'far enough apart for two labels and two edges');
  assert.ok(no.y < nodeHeight('branch'), 'both stay on the card');
});

test('an edge starts and ends exactly at its ports', () => {
  const path = edgePath({ x: 10, y: 20 }, { x: 300, y: 80 });
  assert.match(path, /^M 10 20 C /);
  assert.match(path, / 300 80$/);
});

test('the midpoint of a flat edge is halfway along it', () => {
  const middle = edgeMidpoint({ x: 0, y: 50 }, { x: 400, y: 50 });
  assert.ok(Math.abs(middle.x - 200) < 1e-9);
  assert.equal(middle.y, 50, 'a flat edge has a flat midpoint, so the delete button sits on the line');
});

test('snapping lands on the grid in both directions', () => {
  assert.equal(snap(0), 0);
  assert.equal(snap(5), 8);
  assert.equal(snap(-5), -8);
  assert.equal(snap(11), 8);
});

test('fit frames everything and never magnifies', () => {
  const bounds = boundsOf([
    { x: 0, y: 0, width: 240, height: 80 },
    { x: 600, y: 400, width: 240, height: 96 }
  ]);
  assert.deepEqual(bounds, { x: 0, y: 0, width: 840, height: 496 });

  const tight = fitViewport(bounds, { width: 800, height: 600 });
  assert.ok(tight.zoom < 1, 'a graph wider than the viewport is zoomed out to fit');

  // Four nodes blown up to fill a 4K screen looks like a rendering bug, not a feature.
  const roomy = fitViewport(bounds, { width: 4000, height: 3000 });
  assert.equal(roomy.zoom, 1);

  // And the centre of the bounds lands in the centre of the viewport.
  const centre = canvasToScreen({ x: 420, y: 248 }, tight);
  assert.ok(Math.abs(centre.x - 400) < 1e-6);
  assert.ok(Math.abs(centre.y - 300) < 1e-6);
});

test('fitting nothing is the default viewport, not a division by zero', () => {
  assert.deepEqual(fitViewport(null, { width: 800, height: 600 }), DEFAULT_VIEWPORT);
  assert.deepEqual(boundsOf([]), null);
});

// ─── Which way an edge leaves ───────────────────────────────────────────────

/** A node-sized box at a position, which is what both ends of an edge resolve to. */
function box(x: number, y: number, width = NODE_WIDTH, height = 80) {
  return { x, y, width, height };
}

test('an edge to a node on the right goes across', () => {
  assert.equal(routesDown(box(0, 0), box(300, 0)), false, 'the ordinary case');
  assert.equal(routesDown(box(0, 0), box(300, 400)), false, 'right and below is still across');
});

test('an edge to a node directly below goes down', () => {
  // The vertical stack inside a group: same x, next one lower. Going across would mean travelling a
  // whole node's width backwards, which is what made these edges zigzag.
  assert.equal(routesDown(box(0, 0), box(0, 120)), true);
  assert.equal(routesDown(box(0, 0), box(60, 120)), true, 'still down when barely offset');
});

test('an edge that doubles back or climbs still goes across', () => {
  // A long sideways sweep is the readable signal that the flow turned round; a vertical edge
  // between two rows would just look like a short line going the wrong way.
  assert.equal(routesDown(box(600, 0), box(0, 0)), false, 'straight back');
  assert.equal(routesDown(box(0, 400), box(0, 0)), false, 'upwards is never down');
  assert.equal(routesDown(box(0, 0), box(0, 40)), false, 'overlapping vertically is not below');
});

test('a down edge leaves the bottom and arrives at the top, both centred', () => {
  const from = box(100, 100);
  const to = box(100, 300);
  assert.deepEqual(bottomPoint(from), { x: 100 + NODE_WIDTH / 2, y: 180 });
  assert.deepEqual(topPoint(to), { x: 100 + NODE_WIDTH / 2, y: 300 });
});

test('a down edge is a curve with vertical handles, and its midpoint sits on it', () => {
  const from = { x: 100, y: 0 };
  const to = { x: 100, y: 200 };
  const path = downEdgePath(from, to);
  assert.match(path, /^M 100 0 C 100 100, 100 100, 100 200$/, 'handles run down, not sideways');
  // Straight down, so the midpoint is halfway and on the line.
  assert.deepEqual(downEdgeMidpoint(from, to), { x: 100, y: 100 });
});

test("a branch keeps two tellable-apart outputs whichever way it routes", () => {
  const b = box(0, 0, NODE_WIDTH, 96);
  const downYes = branchBottomPoint(b, 'true');
  const downNo = branchBottomPoint(b, 'false');
  assert.notEqual(downYes.x, downNo.x, 'along the bottom they separate by x');
  assert.equal(downYes.y, downNo.y);

  const acrossYes = branchBoxOutputPoint(b, 'true');
  const acrossNo = branchBoxOutputPoint(b, 'false');
  assert.notEqual(acrossYes.y, acrossNo.y, 'up the side they separate by y');
  assert.equal(acrossYes.x, acrossNo.x);
});

test('an arrow stops short of the node, in the path rather than in the marker', () => {
  // The clearance has to be in the geometry: a marker refX offsets along the tangent, which on an
  // edge still curving at its last pixel puts the arrowhead beside the line instead of on it.
  const target = box(400, 200);
  const across = arrivalPoint(target, false);
  const input = boxInputPoint(target);
  assert.equal(across.y, input.y, 'still arrives at the middle of the left side');
  assert.equal(across.x, input.x - PORT_CLEARANCE, 'clear of the 10px port dot');

  const down = arrivalPoint(target, true);
  const top = topPoint(target);
  assert.equal(down.x, top.x, 'still arrives at the middle of the top edge');
  assert.equal(down.y, top.y - TOP_CLEARANCE, 'only just short: nothing is drawn there');
  assert.ok(TOP_CLEARANCE < PORT_CLEARANCE, 'a bare edge needs less room than a port');
});
