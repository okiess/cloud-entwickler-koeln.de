// Run with: node --test tests/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneAt, clamp, smoothstep, FOG_EDGE } from '../assets/js/timeline.js';

const page = { viewport: 1000, pageHeight: 6000, fog: { top: 1450, bottom: 2590 }, hasNight: true };
const at = (scrollY, overrides = {}) => sceneAt({ ...page, scrollY, ...overrides });

test('clamp and smoothstep stay inside their range', () => {
  assert.equal(clamp(-1), 0);
  assert.equal(clamp(2), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  assert.equal(smoothstep(0, 1, 9), 1);
});

test('the page opens in clear daylight', () => {
  const scene = at(0);
  assert.equal(scene.night, 0);
  assert.equal(scene.aurora, 0);
  assert.equal(scene.covered, false);
  assert.ok(scene.fogIn > 0.5);
});

test('fog is fully opaque before the fog content starts, at every scroll position', () => {
  for (let y = 0; y <= 5000; y += 50) {
    const top = (page.fog.top - y) / page.viewport;
    assert.ok(at(y).fogIn + FOG_EDGE <= top + 1e-9);
  }
});

test('day switches to night only while fog covers the whole screen', () => {
  for (let y = 0; y <= 5000; y += 5) {
    const scene = at(y);
    if (scene.night > 0 && scene.night < 1) assert.equal(scene.covered, true, `visible switch at ${y}`);
  }
});

test('the page ends at night', () => {
  const scene = at(5000);
  assert.equal(scene.night, 1);
  assert.ok(scene.aurora > 0.5);
});

test('legal pages stay in the fog and never turn to night', () => {
  const scene = at(5000, { hasNight: false });
  assert.equal(scene.night, 0);
  assert.equal(scene.covered, true);
});

test('a page without fog content keeps the opening scene', () => {
  assert.equal(at(3000, { fog: null }).night, 0);
});
