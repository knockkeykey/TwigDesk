import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/shared/motionCurves'; export { migrateSettings } from './src/shared/storage';",
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { curvePresets, motionActions, motionEasing, curvePoints, sampleCurve, migrateSettings } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('legacy timing, preset inheritance and explicit original survive settings migration', () => {
  const old = migrateSettings({ treeCollapseSpeed: 53, tabRemovalSpeed: 172 });
  assert.deepEqual(old.motionCurves, {});
  assert.equal(old.treeCollapseSpeed, 53);
  assert.equal(old.tabRemovalSpeed, 172);
  const { motionCurves } = migrateSettings({
    motionCurves: { global: 'linear', close: 'in', treeExpand: 'original', insert: 'x', invalid: 'linear' },
  });
  assert.deepEqual(motionCurves, { global: 'linear', close: 'in', treeExpand: 'original' });
  assert.equal(motionEasing(motionCurves, 'treeExpand'), 'cubic-bezier(0.32, 0.72, 0, 1)');
  assert.equal(motionEasing(undefined, 'close'), 'cubic-bezier(0.65, 0, 0.35, 1)');
  assert.equal(motionEasing(motionCurves, 'close'), 'cubic-bezier(0.68, 0, 0.77, 0)');
  assert.equal(motionEasing(motionCurves, 'insert'), 'linear');
  assert.equal(motionEasing(motionCurves, 'treeCollapse'), 'linear');
});

test('velocity is the time derivative of progress and averages 1 for all curves', () => {
  for (const action of motionActions) for (const preset of curvePresets) {
    const points = curvePoints(action, preset);
    assert.equal(sampleCurve(points, 0).progress, 0);
    assert.equal(sampleCurve(points, 1).progress, 1);
    let mean = 0;
    for (let i = 0; i < 500; i++) {
      const time = (i + .5) / 500;
      const { speed, progress } = sampleCurve(points, time);
      const delta = sampleCurve(points, time + .001).progress - sampleCurve(points, time - .001).progress;
      assert.ok(speed >= 0 && Math.abs(speed - delta / .002) < .001);
      mean += speed / 500;
      if (preset === 'linear') assert.ok(Math.abs(speed - 1) < 1e-8 && Math.abs(progress - time) < 1e-6);
    }
    assert.ok(Math.abs(mean - 1) < .0001);
  }
});

test('icon hover defaults on, respects opt-out and resolves curves independently', () => {
  assert.equal(migrateSettings({}).iconHoverEnabled, true);
  const settings = migrateSettings({ iconHoverEnabled: false, motionCurves: { global: 'out', iconHover: 'linear' } });
  assert.equal(settings.iconHoverEnabled, false);
  assert.equal(motionEasing(settings.motionCurves, 'iconHover'), 'linear');
  assert.equal(motionEasing({ global: 'out' }, 'iconHover'), motionEasing(settings.motionCurves, 'drag'));
  assert.deepEqual(curvePoints('iconHover', 'original'), curvePoints('iconHover', 'gentle'));
});
