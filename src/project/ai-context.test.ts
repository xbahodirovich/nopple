import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAiContext, buildContext, buildContextIndex, isGlobalEditRequest, type AiSelection } from './ai-context.ts';
import { createCourtyardResidence } from './courtyard.ts';
import { parseProject, validateProject } from './validation.ts';

const project = parseProject(readFileSync(new URL('../../examples/modern-house.mopple', import.meta.url), 'utf8'));

test('AI context for a selected room, wall and object is schema-valid and scoped', () => {
  const selections: AiSelection[] = [
    { type: 'room', id: 'room_living' },
    { type: 'wall', id: 'wall_center_n' },
    { type: 'object', id: 'object_sofa' },
  ];
  for (const selection of selections) {
    const context = buildAiContext(project, selection);
    assert.doesNotThrow(() => validateProject(context));
    assert.equal(context.project.name, 'Selection edit context');
    assert.equal(context.lighting.length, 0);
    assert.equal(context.metadata.geo, undefined);
    assert.equal(context.metadata.sun, undefined);
    assert.equal(context.metadata.designBrief, undefined);
    if (selection.type !== 'wall') assert.ok(context.building.rooms.length < project.building.rooms.length, `${selection.type} context excludes unrelated rooms`);
  }

  const room = buildAiContext(project, { type: 'room', id: 'room_living' });
  assert.ok(room.building.rooms.some(item => item.id === 'room_living'));
  assert.ok(room.building.rooms.some(item => item.id === 'room_kitchen'), 'one adjacent room is included');
  assert.equal(room.building.rooms.some(item => item.id === 'room_bedroom'), false, 'a two-hop room is excluded');
  assert.ok(room.interior.objects.every(item => item.roomId !== 'room_bedroom'));
  assert.ok(room.building.walls.every(wall => room.building.rooms.some(item => item.boundary.some(edge => edge.wallId === wall.id))));

  const wall = buildAiContext(project, { type: 'wall', id: 'wall_center_n' });
  assert.ok(wall.building.walls.some(item => item.id === 'wall_center_n'));
  assert.ok(wall.building.rooms.some(item => item.id === 'room_kitchen'));
  assert.ok(wall.building.rooms.some(item => item.id === 'room_bedroom'));

  const object = buildAiContext(project, { type: 'object', id: 'object_sofa' });
  assert.ok(object.interior.objects.some(item => item.id === 'object_sofa'));
  assert.equal(object.interior.objects.some(item => item.id === 'object_bed'), false);
  assert.ok(object.building.rooms.some(item => item.id === 'room_living'));
});

test('buildContext slices large scenes to focus + direct neighbors + lightweight index', () => {
  const courtyard = createCourtyardResidence();
  const focusRoom = courtyard.building.rooms[0];
  const ctx = buildContext(courtyard, 'widen the living room slightly', [focusRoom.id]);

  assert.equal(ctx.mode, 'slice');
  assert.equal(ctx.needsFocusResolution, false);
  assert.equal(ctx.fullScene, undefined);
  assert.ok(ctx.focusDetail);
  assert.ok(ctx.focusDetail.rooms.some(r => r.id === focusRoom.id));
  assert.ok(ctx.focusDetail.rooms.length < courtyard.building.rooms.length, 'unrelated distant rooms are excluded from full detail');
  assert.ok(ctx.index.length > 0, 'non-focus entities appear in lightweight index');
  const detailIds = new Set([
    ...ctx.focusDetail.rooms.map(r => r.id),
    ...ctx.focusDetail.walls.map(w => w.id),
    ...ctx.focusDetail.objects.map(o => o.id),
  ]);
  assert.ok(ctx.index.every(entry => !detailIds.has(entry.id)), 'index does not duplicate detailed focus items');
  assert.ok(ctx.summary.rooms.length === courtyard.building.rooms.length);
  assert.match(ctx.schema, /"op":"update"/);
});

test('buildContext flags needsFocusResolution when large scene has no focusIds', () => {
  const courtyard = createCourtyardResidence();
  const ctx = buildContext(courtyard, 'add a window to the kitchen');
  assert.equal(ctx.mode, 'slice');
  assert.equal(ctx.needsFocusResolution, true);
  assert.equal(ctx.focusDetail, undefined);
  assert.equal(ctx.index.length, buildContextIndex(courtyard).length);
});

test('buildContext falls back to full scene for small projects (<4000 tokens) or global requests', () => {
  // modern-house.mopple is ~3265 tokens (< 4000)
  const smallCtx = buildContext(project, 'move the sofa left', ['object_sofa']);
  assert.equal(smallCtx.mode, 'full');
  assert.ok(smallCtx.fullScene);
  assert.ok(smallCtx.estimatedTokens < 4000);

  // Large scene + global request -> full scene
  const courtyard = createCourtyardResidence();
  assert.equal(isGlobalEditRequest('redo the whole layout'), true);
  const globalCtx = buildContext(courtyard, 'redo the whole layout', [courtyard.building.rooms[0].id]);
  assert.equal(globalCtx.mode, 'full');
  assert.ok(globalCtx.fullScene);
});
