import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyPatch, parsePatchOps, validateScene, describePatchOps } from './patch.ts';
import { parseProject } from './validation.ts';

const exampleJson = readFileSync(new URL('../../examples/modern-house.mopple', import.meta.url), 'utf8');
const fixture = () => parseProject(exampleJson);

test('applyPatch updates, adds, deletes, and moves immutably and atomically', () => {
  const original = fixture();
  const snapshot = JSON.stringify(original);

  const res = applyPatch(original, [
    { op: 'update', id: 'room_living', set: { name: 'Main Living', style: 'nordic' } },
    { op: 'move', id: 'object_sofa', to: { x: -2.0, z: 0.9 } },
    {
      op: 'add',
      parent: 'room_living',
      item: {
        id: 'object_armchair',
        assetId: 'chair_accent',
        kind: 'chair',
        position: { x: -1.0, y: 0, z: 1.5 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    },
    { op: 'delete', id: 'object_table' },
  ]);

  assert.deepEqual(res.errors, []);
  assert.notEqual(res.scene, original);
  assert.equal(JSON.stringify(original), snapshot, 'original scene is never mutated');
  assert.equal(res.scene.building.rooms.find(r => r.id === 'room_living')?.name, 'Main Living');
  assert.equal(res.scene.interior.objects.find(o => o.id === 'object_sofa')?.position.x, -2.0);
  assert.ok(res.scene.interior.objects.some(o => o.id === 'object_armchair'));
  assert.equal(res.scene.interior.objects.some(o => o.id === 'object_table'), false);
});

test('applyPatch supports resizing a rectangular room by width/depth and adding a window', () => {
  const original = fixture();
  const res = applyPatch(original, [
    { op: 'update', id: 'room_living', set: { width: 6.5 } },
    {
      op: 'add',
      parent: 'wall_ws',
      item: { entityType: 'window', id: 'win_living_new', position: 0.5, width: 1.0, height: 1.2, sillHeight: 0.9 },
    },
  ]);
  assert.deepEqual(res.errors, []);
  assert.ok(res.scene.building.windows.some(w => w.id === 'win_living_new' && w.wallId === 'wall_ws'));
});

test('applyPatch is atomic: unknown ID or post-validation failure leaves scene untouched', () => {
  const original = fixture();
  const snapshot = JSON.stringify(original);

  const badId = applyPatch(original, [
    { op: 'update', id: 'room_living', set: { name: 'Should Revert' } },
    { op: 'delete', id: 'nonexistent_id' },
  ]);
  assert.equal(badId.scene, original);
  assert.ok(badId.errors.some(e => /Unknown target ID/i.test(e)));
  assert.equal(JSON.stringify(original), snapshot);

  const badOpening = applyPatch(original, [
    { op: 'update', id: 'room_living', set: { name: 'Should Also Revert' } },
    {
      op: 'add',
      parent: 'wall_nw',
      item: { entityType: 'window', id: 'win_oob', position: 0.99, width: 3.0, height: 1.2, sillHeight: 0.9 },
    },
  ]);
  assert.equal(badOpening.scene, original);
  assert.ok(badOpening.errors.length > 0);
  assert.equal(JSON.stringify(original), snapshot);
});

test('validateScene catches negative dimensions, unknown refs, overlapping rooms, and insane limits', () => {
  const ok = validateScene(fixture());
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, []);

  const negWall = fixture();
  negWall.building.walls[0].thickness = -0.2;
  assert.equal(validateScene(negWall).valid, false);

  const hugeWall = fixture();
  hugeWall.building.walls[0].thickness = 25;
  const hugeRes = validateScene(hugeWall);
  assert.equal(hugeRes.valid, false);
  assert.ok(hugeRes.errors.some(e => /limit/i.test(e)));

  const badOpening = fixture();
  badOpening.building.windows[0].wallId = 'wall_missing';
  assert.equal(validateScene(badOpening).valid, false);

  const overlap = fixture();
  // Move wall_center_n across room_kitchen to overlap room_bedroom
  overlap.building.walls.find(w => w.id === 'wall_center_n')!.start.x = -6;
  assert.equal(validateScene(overlap).valid, false);
});

test('parsePatchOps strips markdown fences and thinking blocks and rejects wrong ops', () => {
  const fenced = '<think>planning...</think>\n```json\n[{"op":"delete","id":"object_sofa"}]\n```';
  const parsed = parsePatchOps(fenced);
  assert.ok(parsed.ops);
  assert.equal(parsed.ops[0].op, 'delete');

  assert.equal(parsePatchOps('not json at all').ops, null);
  assert.equal(parsePatchOps('Here is the patch: [{"op":"delete","id":"object_sofa"}]').ops, null);
  assert.equal(parsePatchOps('[{"op":"exec","id":"x"}]').ops, null);
  assert.equal(parsePatchOps('[{"op":"update","id":"room_living","set":{}}]').ops, null);
  assert.equal(parsePatchOps('[{"op":"add","item":{}}]').ops, null);
  assert.equal(parsePatchOps('[]').ops, null);
  assert.equal(parsePatchOps('{"op":"delete","id":"object_sofa"}').ops, null);

  const labels = describePatchOps(fixture(), [
    { op: 'update', id: 'room_living', set: { width: 4.2 } },
    { op: 'add', parent: 'wall_nw', item: { entityType: 'window', position: 0.5, width: 1.2, height: 1.1, sillHeight: 0.9 } },
  ]);
  assert.equal(labels[0], 'Resize Living and dining to 4.2m wide');
  assert.match(labels[1], /^Add window to /);
});

test('applyPatch rejects immutable id updates, unknown update fields, and invalid move payloads atomically', () => {
  const original = fixture();
  const snapshot = JSON.stringify(original);

  const changeId = applyPatch(original, [{ op: 'update', id: 'room_living', set: { id: 'room_new' } }]);
  assert.equal(changeId.scene, original);
  assert.ok(changeId.errors.some(e => /immutable id/i.test(e)));

  const badKey = applyPatch(original, [{ op: 'update', id: 'room_living', set: { bogus: 123 } }]);
  assert.equal(badKey.scene, original);
  assert.ok(badKey.errors.some(e => /unknown or disallowed/i.test(e)));

  const badMove = applyPatch(original, [{ op: 'move', id: 'room_living', to: { x: 1, z: 2 } }]);
  assert.equal(badMove.scene, original);
  assert.ok(badMove.errors.some(e => /Cannot move room/i.test(e)));

  const coordLimit = fixture();
  coordLimit.interior.objects[0].position.x = 5000;
  assert.equal(validateScene(coordLimit).valid, false);

  assert.equal(JSON.stringify(original), snapshot);
});
