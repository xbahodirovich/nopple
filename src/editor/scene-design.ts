import * as THREE from 'three';
import type { MoppleProject, MoppleLight, MoppleMaterial } from '../project/schema.ts';
import type { MoppleOperation } from '../project/operations.ts';
import { createProjectViews } from '../project/adapters.ts';
import { createFurnitureMesh } from './furniture.ts';
import {
  getWoodPlankTexture,
  getMarbleTexture,
  getTileTexture,
  getPlasterBumpTexture,
  getLawnTexture,
} from './textures.ts';

export function isOperationSafeForIncrementalSync(op: MoppleOperation, prevProject?: MoppleProject): boolean {
  switch (op.type) {
    case 'update_sun':
    case 'update_lighting':
    case 'update_geo':
    case 'rename_project':
    case 'update_design_brief':
    case 'change_material':
    case 'change_room_style':
      return true;
    case 'update_room':
      return op.changes.height === undefined;
    case 'update_wall':
      return op.changes.thickness === undefined && op.changes.height === undefined;
    case 'add_object':
      return op.object.kind !== 'stairs';
    case 'remove_object':
    case 'move_object':
    case 'scale_object': {
      const target = prevProject?.interior.objects.find(o => o.id === op.targetId);
      return Boolean(target && target.kind !== 'stairs');
    }
    default:
      return false;
  }
}

export function hasOnlySafeNonGeometryChanges(prev: MoppleProject, next: MoppleProject): boolean {
  if (prev === next) return true;
  if (prev.project.id !== next.project.id) return false;
  const pb = prev.building, nb = next.building;
  if (
    pb.floors.length !== nb.floors.length ||
    pb.rooms.length !== nb.rooms.length ||
    pb.walls.length !== nb.walls.length ||
    pb.doors.length !== nb.doors.length ||
    pb.windows.length !== nb.windows.length
  ) return false;
  if (
    JSON.stringify(pb.floors) !== JSON.stringify(nb.floors) ||
    JSON.stringify(pb.doors) !== JSON.stringify(nb.doors) ||
    JSON.stringify(pb.windows) !== JSON.stringify(nb.windows)
  ) return false;
  for (let i = 0; i < pb.walls.length; i++) {
    const a = pb.walls[i], b = nb.walls[i];
    if (
      a.id !== b.id || a.floorId !== b.floorId || a.thickness !== b.thickness || a.height !== b.height ||
      a.start.x !== b.start.x || a.start.z !== b.start.z || a.end.x !== b.end.x || a.end.z !== b.end.z
    ) return false;
  }
  for (let i = 0; i < pb.rooms.length; i++) {
    const a = pb.rooms[i], b = nb.rooms[i];
    if (a.id !== b.id || a.floorId !== b.floorId || a.height !== b.height || JSON.stringify(a.boundary) !== JSON.stringify(b.boundary)) return false;
  }
  // Stairs carve floor/ceiling cutout holes in buildingGroup and require a full rebuild if modified.
  const prevStairs = prev.interior.objects.filter(o => o.kind === 'stairs');
  const nextStairs = next.interior.objects.filter(o => o.kind === 'stairs');
  if (JSON.stringify(prevStairs) !== JSON.stringify(nextStairs)) return false;
  return true;
}

export interface SyncSceneResult {
  sunOrGeoChanged: boolean;
  lightingChanged: boolean;
  buildingMatsChanged: boolean;
  furnitureChanged: boolean;
}

export function syncDesignSceneGroups(
  groups: { buildingGroup: THREE.Group; furnitureGroup: THREE.Group; lightingGroup: THREE.Group },
  prev: MoppleProject,
  next: MoppleProject,
  nextMaterialsMap: Map<string, MoppleMaterial>,
): SyncSceneResult {
  const sunOrGeoChanged =
    JSON.stringify(prev.metadata.sun) !== JSON.stringify(next.metadata.sun) ||
    JSON.stringify(prev.metadata.geo) !== JSON.stringify(next.metadata.geo);
  const lightingChanged = JSON.stringify(prev.lighting) !== JSON.stringify(next.lighting);

  const prevMats = new Map(prev.materials.map(m => [m.id, m]));
  const nextMats = new Map(next.materials.map(m => [m.id, m]));
  const matChanged = (id?: string) => Boolean(id && JSON.stringify(prevMats.get(id)) !== JSON.stringify(nextMats.get(id)));

  const prevRooms = new Map(prev.building.rooms.map(r => [r.id, r]));
  const nextRooms = new Map(next.building.rooms.map(r => [r.id, r]));
  const prevWalls = new Map(prev.building.walls.map(w => [w.id, w]));
  const nextWalls = new Map(next.building.walls.map(w => [w.id, w]));

  const roomWallLookup = (rooms: Map<string, MoppleProject['building']['rooms'][number]>, wallId: string) => {
    for (const room of rooms.values()) if (room.boundary.some(e => e.wallId === wallId)) return room;
    return undefined;
  };
  const buildingSlotChanged = (prevId?: string, nextId?: string) => prevId !== nextId || matChanged(nextId);

  const materialsDefChanged = JSON.stringify(prev.materials) !== JSON.stringify(next.materials);
  const buildingMatsChanged =
    materialsDefChanged ||
    next.building.rooms.some(r => JSON.stringify(prevRooms.get(r.id)?.materials) !== JSON.stringify(r.materials)) ||
    next.building.walls.some(w => prevWalls.get(w.id)?.materialId !== w.materialId);

  if (buildingMatsChanged) {
    const resolve = createDesignMaterialResolver(next);
    const before = new Set<THREE.Material>();
    const after = new Set<THREE.Material>();
    const collect = (target: Set<THREE.Material>) => {
      groups.buildingGroup.traverse(node => {
        if (node instanceof THREE.Mesh) {
          for (const m of Array.isArray(node.material) ? node.material : [node.material]) target.add(m);
        }
      });
    };
    collect(before);

    groups.buildingGroup.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      let nextMat: THREE.MeshPhysicalMaterial | undefined;
      if (typeof node.userData.roomId === 'string') {
        const pId = prevRooms.get(node.userData.roomId)?.materials?.floor;
        const nId = nextRooms.get(node.userData.roomId)?.materials?.floor;
        if (buildingSlotChanged(pId, nId)) nextMat = resolve(nId, '#c4b59f', 'floor');
      } else if (node.userData.isCeiling && typeof node.userData.ceilingRoomId === 'string') {
        const pr = prevRooms.get(node.userData.ceilingRoomId), nr = nextRooms.get(node.userData.ceilingRoomId);
        const pId = pr?.materials?.ceiling ?? pr?.materials?.wall;
        const nId = nr?.materials?.ceiling ?? nr?.materials?.wall;
        if (buildingSlotChanged(pId, nId)) nextMat = resolve(nId, '#ded9cf', 'wall');
      } else if (typeof node.userData.wallId === 'string') {
        const pw = prevWalls.get(node.userData.wallId), nw = nextWalls.get(node.userData.wallId);
        const pr = roomWallLookup(prevRooms, node.userData.wallId), nr = roomWallLookup(nextRooms, node.userData.wallId);
        const pId = pw?.materialId ?? pr?.materials?.wall;
        const nId = nw?.materialId ?? nr?.materials?.wall;
        if (buildingSlotChanged(pId, nId)) nextMat = resolve(nId, '#ded9cf', 'wall');
      } else if (typeof node.userData.roofMaterialId === 'string') {
        if (matChanged(node.userData.roofMaterialId)) nextMat = resolve(node.userData.roofMaterialId, '#363d3a');
      } else if (typeof node.userData.slatMaterialId === 'string') {
        if (matChanged(node.userData.slatMaterialId)) nextMat = resolve(node.userData.slatMaterialId);
      } else if (typeof node.userData.doorMaterialId === 'string') {
        if (matChanged(node.userData.doorMaterialId || undefined)) nextMat = resolve(node.userData.doorMaterialId || undefined, '#8c6e52');
      } else if (typeof node.userData.glazingMaterialId === 'string') {
        if (matChanged(node.userData.glazingMaterialId)) nextMat = resolve(node.userData.glazingMaterialId, '#a8c6be');
      }
      if (nextMat) {
        node.material = node.userData.cutawayHeight !== undefined ? nextMat.clone() : nextMat;
      }
    });

    collect(after);
    for (const old of before) if (!after.has(old)) old.dispose();
  }

  let furnitureChanged = false;
  const prevObjects = new Map(prev.interior.objects.map(o => [o.id, o]));
  const nextObjects = new Map(next.interior.objects.map(o => [o.id, o]));

  for (const old of prev.interior.objects) {
    if (!nextObjects.has(old.id)) {
      const existing = groups.furnitureGroup.getObjectByName(old.id);
      if (existing) {
        groups.furnitureGroup.remove(existing);
        disposeTree(existing);
      }
      furnitureChanged = true;
    }
  }

  for (const obj of next.interior.objects) {
    const old = prevObjects.get(obj.id);
    const existing = groups.furnitureGroup.getObjectByName(obj.id);
    if (!old || !existing) {
      if (existing) {
        groups.furnitureGroup.remove(existing);
        disposeTree(existing);
      }
      groups.furnitureGroup.add(createFurnitureMesh(obj, nextMaterialsMap));
      furnitureChanged = true;
      continue;
    }

    const materialChanged =
      old.materialId !== obj.materialId ||
      JSON.stringify(old.materialOverrides) !== JSON.stringify(obj.materialOverrides) ||
      matChanged(obj.materialId) ||
      Boolean(obj.materialOverrides?.some(ov => matChanged(ov.materialId)));
    const shapeChanged =
      old.kind !== obj.kind ||
      old.assetId !== obj.assetId ||
      JSON.stringify(old.size) !== JSON.stringify(obj.size);

    if (materialChanged || shapeChanged) {
      groups.furnitureGroup.remove(existing);
      disposeTree(existing);
      groups.furnitureGroup.add(createFurnitureMesh(obj, nextMaterialsMap));
      furnitureChanged = true;
      continue;
    }

    let transformed = false;
    if (old.position.x !== obj.position.x || old.position.y !== obj.position.y || old.position.z !== obj.position.z) {
      existing.position.set(obj.position.x, obj.position.y, obj.position.z);
      transformed = true;
    }
    if (old.rotation.x !== obj.rotation.x || old.rotation.y !== obj.rotation.y || old.rotation.z !== obj.rotation.z) {
      existing.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z);
      transformed = true;
    }
    if (old.scale.x !== obj.scale.x || old.scale.y !== obj.scale.y || old.scale.z !== obj.scale.z) {
      const base = (existing.userData.baseScale as { x: number; y: number; z: number } | undefined) ?? { x: 1, y: 1, z: 1 };
      existing.scale.set(base.x * obj.scale.x, base.y * obj.scale.y, base.z * obj.scale.z);
      transformed = true;
    }
    if (old.roomId !== obj.roomId) {
      existing.userData.roomId = obj.roomId;
      transformed = true;
    }
    if (transformed) furnitureChanged = true;
  }

  if (lightingChanged) {
    const sameStructure =
      prev.lighting.length === next.lighting.length &&
      next.lighting.every((light, i) => light.id === prev.lighting[i].id && light.type === prev.lighting[i].type);
    if (sameStructure) {
      for (const light of next.lighting) {
        const node = groups.lightingGroup.getObjectByName(light.id);
        if (light.type === 'ambient' && node instanceof THREE.AmbientLight) {
          node.color.set(light.color); node.intensity = light.intensity;
        } else if (light.type === 'directional' && node instanceof THREE.DirectionalLight) {
          node.color.set(light.color); node.intensity = light.intensity;
          node.position.set(light.position.x, light.position.y, light.position.z);
          node.target.position.set(light.target.x, light.target.y, light.target.z);
          node.target.updateMatrixWorld();
        } else if (light.type === 'point' && node instanceof THREE.PointLight) {
          node.color.set(light.color); node.intensity = light.intensity; node.distance = light.range;
          node.position.set(light.position.x, light.position.y, light.position.z);
        }
      }
    } else {
      disposeTree(groups.lightingGroup);
      const courtyard = next.project.id === 'courtyard_residence';
      for (const light of next.lighting) createDesignLightNode(light, courtyard, groups.lightingGroup);
    }
  }

  return { sunOrGeoChanged, lightingChanged, buildingMatsChanged, furnitureChanged };
}

export function createDesignMaterialResolver(project: MoppleProject) {
  const courtyard = project.project.id === 'courtyard_residence';
  const definitions = new Map(project.materials.map(m => [m.id, m]));
  const cache = new Map<string, THREE.MeshPhysicalMaterial>();
  return function material(id?: string, color = '#ded9cf', kind: 'floor' | 'wall' | 'other' = 'other') {
    const key = `${id ?? color}_${kind}`;
    let result = cache.get(key);
    if (!result) {
      const m: MoppleMaterial | undefined = id ? definitions.get(id) : undefined;
      const opacity = m?.opacity ?? (color === '#a8c6be' ? .3 : 1);
      const cat = m?.kind?.toLowerCase() || '';
      const name = (m?.name || id || '').toLowerCase();

      let map: THREE.Texture | null = null;
      let bumpMap: THREE.Texture | null = null;
      let bumpScale = 0;
      let roughness = m?.roughness ?? 0.8;
      let metalness = m?.metalness ?? 0;

      if (cat === 'wood' || name.includes('wood') || name.includes('oak') || name.includes('parquet')) {
        map = getWoodPlankTexture(m?.color ?? color, kind==='floor'?.18:1, kind==='floor'?.18:1);
        roughness = m?.roughness ?? 0.45;
      } else if (cat === 'stone' || name.includes('stone') || name.includes('marble') || name.includes('granite')) {
        map = kind==='floor' && courtyard ? getTileTexture(m?.color??color,1.25,1.25) : getMarbleTexture(2, 2);
        if(kind==='floor'&&courtyard){bumpMap=map;bumpScale=.012;}
        roughness = m?.roughness ?? 0.25;
      } else if (cat === 'tile' || name.includes('tile') || name.includes('slate') || name.includes('ceramic')) {
        map = getTileTexture(m?.color ?? color, 4, 4);
        roughness = m?.roughness ?? 0.35;
      } else if (kind === 'wall' || cat === 'wall' || name.includes('wall') || name.includes('plaster')) {
        bumpMap = getPlasterBumpTexture();
        bumpScale = 0.0025;
        roughness = m?.roughness ?? 0.88;
      } else if (cat === 'glass' || name.includes('glass') || color === '#a8c6be') {
        roughness = m?.roughness ?? 0.05;
        metalness = m?.metalness ?? 0.1;
      }

      const glass = cat === 'glass' || name.includes('glass') || color === '#a8c6be';
      result = new THREE.MeshPhysicalMaterial({
        color: map && (cat === 'wood' || (cat==='stone'&&kind==='floor'&&courtyard)) ? '#ffffff' : m?.color ?? color,
        roughness,
        metalness,
        opacity,
        transparent: opacity < 1,
        ...(glass ? {metalness:0,roughness:.08,depthWrite:false,envMapIntensity:1.2,clearcoat:1,clearcoatRoughness:.05} : {}),
        side: THREE.DoubleSide,
        ...(map ? { map } : {}),
        ...(bumpMap ? { bumpMap, bumpScale } : {})
      });
      cache.set(key, result);
    }
    return result;
  };
}

export function createDesignLightNode(light: MoppleLight, courtyard: boolean, lightingGroup: THREE.Group): THREE.Light {
  let node: THREE.Light;
  if (light.type === 'ambient') node = new THREE.AmbientLight(light.color, light.intensity);
  else if (light.type === 'directional') {
    const sun = new THREE.DirectionalLight(light.color, light.intensity);
    sun.position.set(light.position.x, light.position.y, light.position.z);
    sun.target.position.set(light.target.x, light.target.y, light.target.z); lightingGroup.add(sun.target);
    sun.castShadow = true; sun.shadow.mapSize.set(courtyard?2048:1024, courtyard?2048:1024); sun.shadow.bias = -.0004; sun.shadow.normalBias = .035;
    Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, far: 100 }); sun.shadow.camera.updateProjectionMatrix(); node = sun;
  } else {
    const point = new THREE.PointLight(light.color, light.intensity, light.range);
    point.position.set(light.position.x, light.position.y, light.position.z); node = point;
  }
  node.name = light.id;
  lightingGroup.add(node);
  return node;
}

export function disposeTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
  root.traverse(node => {
    if (node instanceof THREE.Mesh || node instanceof THREE.Line) {
      geometries.add(node.geometry);
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
    }
    if (node instanceof THREE.DirectionalLight || node instanceof THREE.PointLight || node instanceof THREE.SpotLight) node.shadow.dispose();
  });
  geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); root.clear();
}

export function buildDesignScene(project: MoppleProject) {
  const views = createProjectViews(project).scene;
  const building = new THREE.Group(), furniture = new THREE.Group(), lighting = new THREE.Group();
  const definitions = new Map(project.materials.map(m => [m.id, m]));
  const material = createDesignMaterialResolver(project);

  // Architectural site ground plinth (procedural grass)
  const courtyard = project.project.id === 'courtyard_residence';
  const siteScale=courtyard ? Math.sqrt(180/150.785) : 1;
  const siteSize = courtyard ? 14*siteScale : 64;
  const groundGeo = new THREE.BoxGeometry(siteSize, 0.4, siteSize);
  const groundMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.9,
    metalness: 0.05,
    map: courtyard ? getTileTexture('#b7b1a0',12,12) : getLawnTexture(8),
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.name = 'site_ground_plinth';
  groundMesh.position.y = -0.32;
  if(courtyard) groundMesh.position.set(5.3*siteScale,-.32,5*siteScale);
  groundMesh.receiveShadow = true;
  building.add(groundMesh);

  for (const room of views.rooms) {
    const shape = new THREE.Shape(room.polygon.map(p => new THREE.Vector2(p.x, -p.z)));
    const floor = views.floors.find(f => f.id === room.floorId)!;
    const withStairOpening = (ceiling: boolean) => {
      const slab = new THREE.Shape(room.polygon.map(p => new THREE.Vector2(p.x, -p.z)));
      for (const stair of project.interior.objects.filter(object => object.kind === 'stairs')) {
        const belongs = ceiling ? stair.roomId === room.id : room.type === 'hallway' && Math.abs(stair.position.y + (stair.size?.y ?? 2.8) - floor.elevation) < .05;
        if (!belongs) continue;
        const sideways = Math.abs(Math.sin(stair.rotation.y)) > .7;
        const halfX = (sideways ? stair.size?.z ?? 3.2 : stair.size?.x ?? 1.2) / 2 + .06;
        const halfZ = (sideways ? stair.size?.x ?? 1.2 : stair.size?.z ?? 3.2) / 2 + .06;
        const x = stair.position.x, z = stair.position.z;
        const xs = room.polygon.map(p => p.x), zs = room.polygon.map(p => p.z);
        if(x-halfX<=Math.min(...xs)||x+halfX>=Math.max(...xs)||z-halfZ<=Math.min(...zs)||z+halfZ>=Math.max(...zs))continue;
        const hole = new THREE.Path(); hole.moveTo(x-halfX,-z-halfZ); hole.lineTo(x-halfX,-z+halfZ); hole.lineTo(x+halfX,-z+halfZ); hole.lineTo(x+halfX,-z-halfZ); hole.closePath(); slab.holes.push(hole);
      }
      return slab;
    };
    // Floor slab
    const floorMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(withStairOpening(false), { depth: .12, bevelEnabled: false }), material(room.materials?.floor, '#c4b59f', 'floor'));
    floorMesh.rotation.x = -Math.PI / 2; floorMesh.position.y = floor.elevation - .12;
    floorMesh.receiveShadow = true; floorMesh.userData = { roomId: room.id, floorId: floor.id }; building.add(floorMesh);

    if (/courtyard|patio|garden/i.test(room.name) && room.type === 'custom') continue;
    // Ceiling slab
    const ceilMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(withStairOpening(true), { depth: .08, bevelEnabled: false }), material(room.materials?.ceiling ?? room.materials?.wall, '#ded9cf', 'wall'));
    ceilMesh.rotation.x = -Math.PI / 2; ceilMesh.position.y = floor.elevation + room.height;
    ceilMesh.receiveShadow = true; ceilMesh.userData = { isCeiling: true, ceilingRoomId: room.id, floorId: floor.id };
    building.add(ceilMesh);
  }

  // Each top-level room contributes its own roof, leaving courtyards open.
  const topFloor = views.floors.reduce<typeof views.floors[number] | undefined>((top, floor) => !top || floor.elevation > top.elevation ? floor : top, undefined);
  for (const room of views.rooms.filter(room => room.floorId === topFloor?.id && !/courtyard|patio|garden/i.test(room.name))) {
    const shape = new THREE.Shape(room.polygon.map(point => new THREE.Vector2(point.x, -point.z)));
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: .18, bevelEnabled: false }), material('house_stone', '#363d3a'));
    roof.rotation.x = -Math.PI / 2; roof.position.y = topFloor!.elevation + topFloor!.height + .08;
    roof.castShadow = true; roof.receiveShadow = true; roof.name = `roof_${room.id}`; roof.userData.isRoof = true; roof.userData.roofMaterialId = 'house_stone';
    building.add(roof);
  }

  for (const wall of views.walls) {
    const group = new THREE.Group(); group.name = wall.id; group.userData.floorId = wall.floorId;
    group.position.set(wall.start.x, wall.baseElevation, wall.start.z); group.rotation.y = wall.rotationY;
    const room = views.rooms.find(r => r.boundary.some(e => e.wallId === wall.id));
    const wallMaterial = material(wall.materialId ?? room?.materials?.wall, '#ded9cf', 'wall');
    function box(x0: number, x1: number, y0: number, y1: number, thickness: number, mat: THREE.Material, selectable = false) {
      if (x1 - x0 <= 1e-7 || y1 - y0 <= 1e-7) return;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, thickness), mat);
      mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0); mesh.castShadow = true; mesh.receiveShadow = true;
      if (selectable) mesh.userData.wallId = wall.id;
      group.add(mesh); return mesh;
    }
    const holes = wall.openings.map(o => ({ ...o, left: o.position * wall.length - o.width / 2, right: o.position * wall.length + o.width / 2, bottom: o.sillHeight, top: o.sillHeight + o.height }));
    const xs = [...new Set([0, wall.length, ...holes.flatMap(o => [o.left, o.right])])].sort((a, b) => a - b);
    const ys = [...new Set([0, wall.height, ...holes.flatMap(o => [o.bottom, o.top])])].sort((a, b) => a - b);
    for (let x = 0; x < xs.length - 1; x++) for (let y = 0; y < ys.length - 1; y++) {
      const cx = (xs[x] + xs[x + 1]) / 2, cy = (ys[y] + ys[y + 1]) / 2;
      if (!holes.some(h => cx > h.left && cx < h.right && cy > h.bottom && cy < h.top)) box(xs[x], xs[x + 1], ys[y], ys[y + 1], wall.thickness, wallMaterial, true);
    }
    // Skirting follows the wall's real openings instead of bridging doorways.
    for (let x = 0; x < xs.length - 1; x++) {
      const center=(xs[x]+xs[x+1])/2;
      if (!holes.some(h=>h.kind==='door' && center>h.left && center<h.right)) box(xs[x],xs[x+1],0,.085,wall.thickness+.028,material(undefined,'#d2c7b8'));
    }
    const exterior = views.rooms.filter(r=>r.boundary.some(edge=>edge.wallId===wall.id)).length === 1;
    if (exterior) {
      const plinth=box(0,wall.length,-.22,.04,wall.thickness+.055,material(undefined,'#a7a298'));
      if(plinth)plinth.name=`foundation_${wall.id}`;
      if(wall.floorId===topFloor?.id && !/courtyard|patio|garden/i.test(room?.name??'')) {
        const coping=box(-.04,wall.length+.04,wall.height+.08,wall.height+.19,wall.thickness+.13,material(undefined,'#434c47'));
        if(coping){coping.name=`coping_${wall.id}`;coping.userData.isRoof=true;}
      }
    }
    for (const opening of holes) {
      const { left, right, bottom, top } = opening;
      if (opening.kind === 'door') {
        // Door frame and door panel with metallic handle
        const frameMat = material(undefined, '#c5b7a2');
        const doorPanelMat = material(opening.materialId, '#8c6e52');
        const doorPanel = box(left, right, bottom, top, .045, doorPanelMat);
        if (doorPanel) doorPanel.userData.doorMaterialId = opening.materialId ?? '';
        box(left-.025, left + .04, bottom, top+.025, wall.thickness+.04, frameMat);
        box(right - .04, right+.025, bottom, top+.025, wall.thickness+.04, frameMat);
        box(left, right, top - .04, top+.025, wall.thickness+.04, frameMat);
        for(const side of [-1,1]) {
          const plate=new THREE.Mesh(new THREE.BoxGeometry(.035,.15,.012),material(undefined,'#424945')); plate.position.set(right-.14,bottom+1,side*.034); group.add(plate);
          const handle=new THREE.Mesh(new THREE.CylinderGeometry(.009,.009,.12,12),material(undefined,'#424945'));handle.rotation.z=Math.PI/2;handle.position.set(right-.18,bottom+1.04,side*.065);handle.castShadow=true;group.add(handle);
        }
      } else {
        const frame = Math.min(.04, opening.width / 4, opening.height / 4);
        const frameMaterial = material(undefined, '#293531');
        box(left, left + frame, bottom, top, wall.thickness+.025, frameMaterial); box(right - frame, right, bottom, top, wall.thickness+.025, frameMaterial);
        box(left + frame, right - frame, bottom, bottom + frame, wall.thickness+.025, frameMaterial); box(left + frame, right - frame, top - frame, top, wall.thickness+.025, frameMaterial);
        if(opening.width>1.4)box((left+right)/2-.012,(left+right)/2+.012,bottom+frame,top-frame,.07,frameMaterial);
        const pane=box(left + frame, right - frame, bottom + frame, top - frame, .012, material(opening.materialId ?? 'house_glass', '#a8c6be'));
        if(pane){pane.castShadow=false;pane.name=`glazing_${opening.id}`;pane.userData.glazingMaterialId=opening.materialId ?? 'house_glass';}
        const sill=box(left-.045,right+.045,bottom-.035,bottom,wall.thickness+.12,material(undefined,'#bab7ae'));
        if(sill)sill.name=`sill_${opening.id}`;
      }
    }
    if(courtyard && wall.floorId==='upper' && !(wall.start.z===0&&wall.end.z===0) && !(wall.start.x===0&&wall.end.x===0)) {
      group.traverse(node=>{if(node instanceof THREE.Mesh){node.material=Array.isArray(node.material)?node.material.map(m=>m.clone()):node.material.clone();node.userData.cutawayHeight=wall.baseElevation+.95;}});
    }
    building.add(group);
  }
  if(courtyard) {
    const timber=material('oak');
    // Front brise-soleil screens and the fine reveal below the upper volume.
    for(let i=0;i<33;i++) {
      const slat=new THREE.Mesh(new THREE.BoxGeometry(.055,2.65,.1),timber);
      slat.position.set((.2+i*.082)*siteScale,1.36,10.13*siteScale);slat.castShadow=true;slat.receiveShadow=true;
      slat.userData.floorId='ground';slat.userData.slatMaterialId='oak';building.add(slat);
    }
  }
  for (const object of project.interior.objects) furniture.add(createFurnitureMesh(object, definitions));
  for (const light of project.lighting) createDesignLightNode(light, courtyard, lighting);
  return { building, furniture, lighting };
}
