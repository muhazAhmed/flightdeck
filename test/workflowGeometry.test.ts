import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIEWPORT,
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_WIDTH,
  boundsOf,
  branchOutputPoint,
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
