import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCourtyardResidence } from '../project/courtyard.ts';
import { MoppleProjectEngine, type CommitMeta } from '../project/engine.ts';
import type { MoppleInteriorObject, MoppleProject } from '../project/schema.ts';
import {
  buildDesignScene,
  disposeTree,
  hasOnlySafeNonGeometryChanges,
  isOperationSafeForIncrementalSync,
  syncDesignSceneGroups,
} from './scene-design.ts';

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round(n: number) {
  return Math.round(n * 1e5) / 1e5;
}

function summarizeObjectGroup(group: THREE.Object3D) {
  const meshes: { type: string; colors: string[]; opacities: number[]; roughnesses: number[] }[] = [];
  group.traverse(node => {
    if (node instanceof THREE.Mesh) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      meshes.push({
        type: node.geometry.type,
        colors: mats.map(m => ('color' in m && m.color instanceof THREE.Color ? m.color.getHexString() : '')),
        opacities: mats.map(m => round(m.opacity)),
        roughnesses: mats.map(m => ('roughness' in m && typeof m.roughness === 'number' ? round(m.roughness) : -1)),
      });
    }
  });
  return {
    name: group.name,
    roomId: group.userData.roomId,
    pos: [round(group.position.x), round(group.position.y), round(group.position.z)],
    rot: [round(group.rotation.x), round(group.rotation.y), round(group.rotation.z)],
    scale: [round(group.scale.x), round(group.scale.y), round(group.scale.z)],
    meshes,
  };
}

function summarizeScene(groups: { buildingGroup: THREE.Group; furnitureGroup: THREE.Group; lightingGroup: THREE.Group }) {
  const furniture = [...groups.furnitureGroup.children]
    .map(summarizeObjectGroup)
    .sort((a, b) => a.name.localeCompare(b.name));
  const lights = [...groups.lightingGroup.children]
    .filter((n): n is THREE.Light => n instanceof THREE.Light)
    .map(l => ({
      name: l.name,
      type: l.type,
      color: l.color.getHexString(),
      intensity: round(l.intensity),
      pos: [round(l.position.x), round(l.position.y), round(l.position.z)],
      target: l instanceof THREE.DirectionalLight
        ? [round(l.target.position.x), round(l.target.position.y), round(l.target.position.z)]
        : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const buildingMaterials: string[] = [];
  groups.buildingGroup.traverse(node => {
    if (node instanceof THREE.Mesh) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      buildingMaterials.push(
        mats.map(m => ('color' in m && m.color instanceof THREE.Color ? `${m.color.getHexString()}:${round(m.opacity)}` : '')).join(','),
      );
    }
  });
  return {
    buildingCount: groups.buildingGroup.children.length,
    buildingMaterials,
    furniture,
    lights,
  };
}

function assertVecClose(actual: number[], expected: number[], label: string) {
  assert.equal(actual.length, expected.length, `${label} length`);
  for (let i = 0; i < actual.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= 1e-4, `${label}[${i}]: ${actual[i]} vs ${expected[i]}`);
  }
}

function assertSceneMatches(
  incremental: { buildingGroup: THREE.Group; furnitureGroup: THREE.Group; lightingGroup: THREE.Group },
  referenceProject: MoppleProject,
  label: string,
) {
  const ref = buildDesignScene(referenceProject);
  try {
    const a = summarizeScene(incremental);
    const b = summarizeScene({ buildingGroup: ref.building, furnitureGroup: ref.furniture, lightingGroup: ref.lighting });
    assert.equal(a.buildingCount, b.buildingCount, `${label} buildingCount`);
    assert.deepEqual(a.buildingMaterials, b.buildingMaterials, `${label} buildingMaterials`);
    assert.deepEqual(a.lights, b.lights, `${label} lights`);
    assert.equal(a.furniture.length, b.furniture.length, `${label} furniture length`);
    for (let i = 0; i < a.furniture.length; i++) {
      const fa = a.furniture[i], fb = b.furniture[i];
      assert.equal(fa.name, fb.name, `${label} furniture name`);
      assert.equal(fa.roomId, fb.roomId, `${label} ${fa.name} roomId`);
      assertVecClose(fa.pos, fb.pos, `${label} ${fa.name} pos`);
      assertVecClose(fa.rot, fb.rot, `${label} ${fa.name} rot`);
      assertVecClose(fa.scale, fb.scale, `${label} ${fa.name} scale`);
      assert.deepEqual(fa.meshes, fb.meshes, `${label} ${fa.name} meshes`);
    }
  } finally {
    disposeTree(ref.building);
    disposeTree(ref.furniture);
    disposeTree(ref.lighting);
  }
}

test('seeded scene-graph consistency across incremental furniture, material and undo operations', () => {
  const rand = mulberry32(0xA12026);
  const engine = new MoppleProjectEngine(createCourtyardResidence());

  const initial = buildDesignScene(engine.getSnapshot());
  const groups = {
    buildingGroup: initial.building,
    furnitureGroup: initial.furniture,
    lightingGroup: initial.lighting,
  };
  let prev = engine.getSnapshot();
  let lastMeta: CommitMeta | undefined;
  let seq = 0;

  const canIncremental = (oldP: MoppleProject, newP: MoppleProject, meta?: CommitMeta) => {
    if (!meta || meta.source === 'undo' || meta.source === 'redo' || meta.source === 'load') return false;
    if (meta.source === 'operations') return Boolean(meta.operations?.every(op => isOperationSafeForIncrementalSync(op, oldP)));
    if (meta.source === 'import') return hasOnlySafeNonGeometryChanges(oldP, newP);
    return false;
  };

  engine.subscribe((next, meta) => {
    lastMeta = meta;
    const mats = new Map(next.materials.map(m => [m.id, m]));
    if (canIncremental(prev, next, meta)) {
      syncDesignSceneGroups(groups, prev, next, mats);
    } else {
      disposeTree(groups.buildingGroup);
      disposeTree(groups.furnitureGroup);
      disposeTree(groups.lightingGroup);
      const rebuilt = buildDesignScene(next);
      groups.buildingGroup = rebuilt.building;
      groups.furnitureGroup = rebuilt.furniture;
      groups.lightingGroup = rebuilt.lighting;
    }
    prev = next;
  });

  // Confirm stairs edits always force full rebuild fallback.
  const stair = engine.getSnapshot().interior.objects.find(o => o.kind === 'stairs')!;
  assert.equal(isOperationSafeForIncrementalSync({ type: 'move_object', targetId: stair.id, position: stair.position }, engine.getSnapshot()), false);
  assert.equal(isOperationSafeForIncrementalSync({ type: 'add_object', object: { ...stair, id: 'stair_copy' } }, engine.getSnapshot()), false);

  const nonStairsIds = () => engine.getSnapshot().interior.objects.filter(o => o.kind !== 'stairs').map(o => o.id);
  const addedIds: string[] = [];

  for (let step = 0; step < 60; step++) {
    const snap = engine.getSnapshot();
    const candidates = nonStairsIds();
    const pick = <T,>(list: T[]) => list[Math.floor(rand() * list.length)];
    const actionRoll = rand();

    const firstBuildingChild = groups.buildingGroup.children[0];
    const targetId = pick(candidates);
    const existingTargetGroup = groups.furnitureGroup.getObjectByName(targetId);

    if (actionRoll < 0.22) {
      // Move furniture (via applyOperations)
      const obj = snap.interior.objects.find(o => o.id === targetId)!;
      const dx = (rand() - 0.5) * 1.2;
      const dz = (rand() - 0.5) * 1.2;
      engine.moveInteriorObject(obj.id, { x: obj.position.x + dx, y: obj.position.y, z: obj.position.z + dz }, obj.rotation, obj.roomId);
      assert.equal(lastMeta?.source, 'operations');
      assert.equal(groups.buildingGroup.children[0], firstBuildingChild, 'buildingGroup must not rebuild on furniture move');
      assert.equal(groups.furnitureGroup.getObjectByName(targetId), existingTargetGroup, 'moved furniture group should update in-place');
    } else if (actionRoll < 0.42) {
      // Rotate furniture
      const obj = snap.interior.objects.find(o => o.id === targetId)!;
      const dy = (rand() - 0.5) * Math.PI;
      engine.moveInteriorObject(obj.id, obj.position, { x: 0, y: obj.rotation.y + dy, z: 0 }, obj.roomId);
      assert.equal(groups.buildingGroup.children[0], firstBuildingChild, 'buildingGroup must not rebuild on furniture rotate');
      assert.equal(groups.furnitureGroup.getObjectByName(targetId), existingTargetGroup, 'rotated furniture group should update in-place');
    } else if (actionRoll < 0.60) {
      // Scale furniture
      const obj = snap.interior.objects.find(o => o.id === targetId)!;
      const factor = 0.75 + rand() * 0.6;
      engine.scaleInteriorObject(obj.id, { x: factor, y: factor, z: factor });
      assert.equal(groups.buildingGroup.children[0], firstBuildingChild, 'buildingGroup must not rebuild on furniture scale');
      assert.equal(groups.furnitureGroup.getObjectByName(targetId), existingTargetGroup, 'scaled furniture group should update in-place');
    } else if (actionRoll < 0.76) {
      // Add furniture (non-stairs) via both operations and importProject
      const assets: { kind: MoppleInteriorObject['kind']; assetId: string; size?: { x: number; y: number; z: number } }[] = [
        { kind: 'chair', assetId: 'oak_chair', size: { x: 0.52, y: 0.84, z: 0.5 } },
        { kind: 'lamp', assetId: 'lamp' },
        { kind: 'table', assetId: 'round_coffee_table', size: { x: 0.9, y: 0.42, z: 0.9 } },
        { kind: 'cabinet', assetId: 'cabinet', size: { x: 1.0, y: 0.85, z: 0.45 } },
      ];
      const spec = pick(assets);
      const id = `seeded_item_${++seq}`;
      const newObj: MoppleInteriorObject = {
        id,
        kind: spec.kind,
        assetId: spec.assetId,
        roomId: 'living',
        position: { x: 1 + rand() * 5, y: 0, z: 1 + rand() * 5 },
        rotation: { x: 0, y: rand() * Math.PI * 2, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        ...(spec.size ? { size: spec.size } : {}),
        materialId: 'oak',
      };
      addedIds.push(id);
      if (step % 2 === 0) {
        engine.addInteriorObject(newObj);
      } else {
        const cloned = engine.getSnapshot();
        cloned.interior.objects.push(newObj);
        engine.importProject(JSON.stringify(cloned));
      }
      assert.equal(groups.buildingGroup.children[0], firstBuildingChild, 'buildingGroup must not rebuild on furniture add');
      assert.ok(groups.furnitureGroup.getObjectByName(id), 'added item present in furnitureGroup');
    } else if (actionRoll < 0.88 && addedIds.length > 0) {
      // Remove furniture
      const removeId = addedIds.pop()!;
      engine.removeInteriorObject(removeId);
      assert.equal(groups.buildingGroup.children[0], firstBuildingChild, 'buildingGroup must not rebuild on furniture remove');
      assert.equal(groups.furnitureGroup.getObjectByName(removeId), undefined, 'removed item removed from furnitureGroup');
    } else if (actionRoll < 0.94 && engine.canUndo) {
      engine.undo();
      if (engine.canRedo && rand() < 0.5) engine.redo();
    } else {
      // Sun / material edit mixed in
      engine.applyOperations({
        operations: [{
          type: 'update_sun',
          sun: { mode: 'manual', azimuth: Math.round(rand() * 360), elevation: 15 + Math.round(rand() * 55), intensity: 2.8, warmth: 0.25 },
        }],
      });
      assert.equal(groups.buildingGroup.children[0], firstBuildingChild);
    }

    assertSceneMatches(groups, engine.getSnapshot(), `step ${step}`);
  }

  disposeTree(groups.buildingGroup);
  disposeTree(groups.furnitureGroup);
  disposeTree(groups.lightingGroup);
});
