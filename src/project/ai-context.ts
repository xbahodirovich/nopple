import { distance, polygonArea, roomPolygon } from './geometry.ts';
import type {
  MoppleDoor,
  MoppleFloor,
  MoppleInteriorObject,
  MoppleLight,
  MoppleMaterial,
  MoppleProject,
  MoppleRoom,
  MoppleWall,
  MoppleWindow,
} from './schema.ts';
import { validateProject } from './validation.ts';

export type AiSelection =
  | { type: 'object'; id: string }
  | { type: 'wall'; id: string }
  | { type: 'room'; id: string };

export const AI_SELECTION_REQUIRED = 'Select a room, wall, or object first';

function selectedObject(project: MoppleProject, selection: AiSelection): MoppleInteriorObject {
  const object = project.interior.objects.find(item => item.id === selection.id);
  if (!object) throw new Error('This selection no longer exists. Select it again.');
  return object;
}

function selectedRoom(project: MoppleProject, selection: AiSelection): MoppleRoom {
  const room = project.building.rooms.find(item => item.id === selection.id);
  if (!room) throw new Error('This selection no longer exists. Select it again.');
  return room;
}

/**
 * Builds a schema-valid project containing the selected entity, its room(s),
 * one hop of adjacent rooms, and only the floors, walls, openings, furniture
 * and materials needed to reason about that selection. Never the full house.
 */
export function buildAiContext(project: MoppleProject, selection: AiSelection): MoppleProject {
  const object = selection.type === 'object' ? selectedObject(project, selection) : undefined;
  const wall = selection.type === 'wall' ? project.building.walls.find(item => item.id === selection.id) : undefined;
  const room = selection.type === 'room' ? selectedRoom(project, selection) : undefined;
  if (selection.type === 'wall' && !wall) throw new Error('This selection no longer exists. Select it again.');

  const focusRooms = selection.type === 'room'
    ? [room!]
    : selection.type === 'object'
      ? project.building.rooms.filter(item => item.id === object!.roomId)
      : project.building.rooms.filter(item => item.boundary.some(edge => edge.wallId === wall!.id));
  const focusRoomIds = new Set(focusRooms.map(item => item.id));
  const focusWallIds = new Set(focusRooms.flatMap(item => item.boundary.map(edge => edge.wallId)));
  const adjacentRooms = project.building.rooms.filter(item =>
    !focusRoomIds.has(item.id) && item.boundary.some(edge => focusWallIds.has(edge.wallId)));
  const rooms = [...focusRooms, ...adjacentRooms];

  const walls = project.building.walls.filter(item =>
    item.id === wall?.id || rooms.some(roomItem => roomItem.boundary.some(edge => edge.wallId === item.id)));
  const wallIds = new Set(walls.map(item => item.id));
  const doors = project.building.doors.filter(item => wallIds.has(item.wallId));
  const windows = project.building.windows.filter(item => wallIds.has(item.wallId));
  const floors = project.building.floors.filter(item =>
    rooms.some(roomItem => roomItem.floorId === item.id) || walls.some(wallItem => wallItem.floorId === item.id));

  const objects = project.interior.objects.filter(item =>
    selection.type === 'object' ? item.id === selection.id : focusRoomIds.has(item.roomId));

  const materialIds = new Set<string>();
  for (const roomItem of rooms) {
    for (const id of [roomItem.materials?.floor, roomItem.materials?.wall, roomItem.materials?.ceiling]) {
      if (id) materialIds.add(id);
    }
  }
  for (const wallItem of walls) if (wallItem.materialId) materialIds.add(wallItem.materialId);
  for (const opening of [...doors, ...windows]) if (opening.materialId) materialIds.add(opening.materialId);
  for (const objectItem of objects) {
    if (objectItem.materialId) materialIds.add(objectItem.materialId);
    for (const override of objectItem.materialOverrides ?? []) materialIds.add(override.materialId);
  }

  return validateProject({
    format: project.format,
    version: project.version,
    project: { ...project.project, name: 'Selection edit context' },
    building: {
      floors,
      rooms,
      walls,
      doors,
      windows,
    },
    interior: { objects },
    materials: project.materials.filter(item => materialIds.has(item.id)),
    lighting: [],
    metadata: {},
  });
}

export const SMALL_SCENE_TOKEN_THRESHOLD = 4000;

export const PATCH_SCHEMA_DESCRIPTION = [
  'Return ONLY a JSON array of 1..100 patch operations (no prose, no markdown fences):',
  '1) {"op":"update","id":"<entity_id>","set":{...}} — updates allowed fields on an existing entity (for rectangular rooms, set.width / set.depth resize the room in meters; never change id).',
  '2) {"op":"add","parent":"<parent_id>","item":{...}} — adds a door/window under parent wallId, an object under parent roomId, a wall/room under parent floorId, or a floor/material/light under project.id.',
  '3) {"op":"delete","id":"<entity_id>"} — deletes an unreferenced entity (empty room furniture before deleting a room).',
  '4) {"op":"move","id":"<entity_id>","to":{...}} — moves an object ({x,z,y?,rotation?,roomId?}), wall ({start:{x,z},end:{x,z}}), or opening ({position:0..1,wallId?}).',
  'Coordinates: right-handed meters, Y up, X/Z floor plan. Opening position is normalized 0..1 along its wall.',
].join('\n');

export interface ContextIndexEntry {
  id: string;
  type: 'floor' | 'room' | 'wall' | 'door' | 'window' | 'object' | 'material' | 'light';
  name: string;
  dimensions: string;
  parentId?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  units: 'meters';
  floors: number;
  style?: string;
  rooms: {
    id: string;
    name: string;
    type: MoppleRoom['type'];
    areaM2: number;
    widthM: number;
    depthM: number;
    style?: string;
  }[];
}

export interface FocusDetailSlice {
  floors: MoppleFloor[];
  rooms: MoppleRoom[];
  walls: MoppleWall[];
  doors: MoppleDoor[];
  windows: MoppleWindow[];
  objects: MoppleInteriorObject[];
  materials: MoppleMaterial[];
  lighting: MoppleLight[];
}

export interface PatchContext {
  mode: 'full' | 'slice';
  estimatedTokens: number;
  needsFocusResolution: boolean;
  schema: string;
  summary: ProjectSummary;
  focusIds: string[];
  focusDetail?: FocusDetailSlice;
  index: ContextIndexEntry[];
  fullScene?: MoppleProject;
}

export function estimateTokens(serializedOrValue: unknown): number {
  const text = typeof serializedOrValue === 'string' ? serializedOrValue : JSON.stringify(serializedOrValue);
  return Math.ceil(text.length / 4);
}

export function isGlobalEditRequest(request: string): boolean {
  const text = request.trim();
  if (!text) return false;
  return (
    /\b(whole|entire|full)\s+(house|home|layout|plan|project|floorplan|floor\s+plan|building|design)\b/i.test(text) ||
    /\b(redo|redesign|restyle|rearrange|remodel|rebuild|overhaul|transform)\s+(the\s+)?(whole|entire|all|everything)\b/i.test(text) ||
    /\b(all|every)\s+(rooms?|walls?|floors?|furniture|lights?|lighting)\b/i.test(text) ||
    /\bredo\s+the\s+(whole\s+)?layout\b/i.test(text)
  );
}

export function buildProjectSummary(scene: MoppleProject): ProjectSummary {
  const rooms = scene.building.rooms.map(room => {
    const poly = roomPolygon(scene, room);
    const xs = poly.map(p => p.x);
    const zs = poly.map(p => p.z);
    const widthM = xs.length ? Math.round((Math.max(...xs) - Math.min(...xs)) * 100) / 100 : 0;
    const depthM = zs.length ? Math.round((Math.max(...zs) - Math.min(...zs)) * 100) / 100 : 0;
    const areaM2 = Math.round(polygonArea(poly) * 100) / 100;
    return {
      id: room.id,
      name: room.name,
      type: room.type,
      areaM2,
      widthM,
      depthM,
      ...(room.style ? { style: room.style } : {}),
    };
  });
  const style = scene.metadata.designBrief?.style ?? rooms.find(r => r.style)?.style;
  return {
    id: scene.project.id,
    name: scene.project.name,
    units: scene.project.units,
    floors: scene.building.floors.length,
    ...(style ? { style } : {}),
    rooms,
  };
}

export function buildContextIndex(scene: MoppleProject): ContextIndexEntry[] {
  const entries: ContextIndexEntry[] = [];
  for (const floor of scene.building.floors) {
    entries.push({
      id: floor.id,
      type: 'floor',
      name: floor.name,
      dimensions: `elev ${floor.elevation}m, h ${floor.height}m`,
      parentId: scene.project.id,
    });
  }
  for (const room of scene.building.rooms) {
    const poly = roomPolygon(scene, room);
    const xs = poly.map(p => p.x);
    const zs = poly.map(p => p.z);
    const w = xs.length ? (Math.max(...xs) - Math.min(...xs)).toFixed(2) : '0';
    const d = zs.length ? (Math.max(...zs) - Math.min(...zs)).toFixed(2) : '0';
    const area = polygonArea(poly).toFixed(1);
    entries.push({
      id: room.id,
      type: 'room',
      name: room.name,
      dimensions: `${w}m × ${d}m (${area}m²), h ${room.height}m`,
      parentId: room.floorId,
    });
  }
  for (const wall of scene.building.walls) {
    const len = distance(wall.start, wall.end).toFixed(2);
    entries.push({
      id: wall.id,
      type: 'wall',
      name: `Wall (${wall.start.x.toFixed(1)},${wall.start.z.toFixed(1)}→${wall.end.x.toFixed(1)},${wall.end.z.toFixed(1)})`,
      dimensions: `${len}m × ${wall.thickness}m × ${wall.height}m`,
      parentId: wall.floorId,
    });
  }
  for (const door of scene.building.doors) {
    entries.push({
      id: door.id,
      type: 'door',
      name: `Door on ${door.wallId}`,
      dimensions: `${door.width}m × ${door.height}m @ pos ${door.position.toFixed(2)}`,
      parentId: door.wallId,
    });
  }
  for (const win of scene.building.windows) {
    entries.push({
      id: win.id,
      type: 'window',
      name: `Window on ${win.wallId}`,
      dimensions: `${win.width}m × ${win.height}m, sill ${win.sillHeight}m @ pos ${win.position.toFixed(2)}`,
      parentId: win.wallId,
    });
  }
  for (const obj of scene.interior.objects) {
    const dims = obj.size
      ? `${(obj.size.x * obj.scale.x).toFixed(2)}m × ${(obj.size.y * obj.scale.y).toFixed(2)}m × ${(obj.size.z * obj.scale.z).toFixed(2)}m`
      : `scale ${obj.scale.x.toFixed(2)}×${obj.scale.y.toFixed(2)}×${obj.scale.z.toFixed(2)}`;
    entries.push({
      id: obj.id,
      type: 'object',
      name: `${obj.kind} (${obj.assetId})`,
      dimensions: dims,
      parentId: obj.roomId,
    });
  }
  for (const mat of scene.materials) {
    entries.push({
      id: mat.id,
      type: 'material',
      name: mat.name,
      dimensions: `${mat.kind} ${mat.color}`,
      parentId: scene.project.id,
    });
  }
  for (const light of scene.lighting) {
    entries.push({
      id: light.id,
      type: 'light',
      name: `${light.type} light`,
      dimensions: `intensity ${light.intensity}, ${light.color}`,
      parentId: scene.project.id,
    });
  }
  return entries;
}

function resolveFocusSlice(scene: MoppleProject, focusIds: string[]): FocusDetailSlice {
  const focusSet = new Set(focusIds);
  const focusRooms = new Map<string, MoppleRoom>();
  const focusWalls = new Map<string, MoppleWall>();
  const focusOpenings = new Set<string>();
  const focusObjects = new Map<string, MoppleInteriorObject>();
  const focusLights = new Map<string, MoppleLight>();
  const focusMaterials = new Set<string>();
  const focusFloors = new Set<string>();

  const addRoomAndNeighbors = (room: MoppleRoom) => {
    focusRooms.set(room.id, room);
    const roomWallIds = new Set(room.boundary.map(e => e.wallId));
    for (const wall of scene.building.walls) {
      if (roomWallIds.has(wall.id)) focusWalls.set(wall.id, wall);
    }
    for (const obj of scene.interior.objects) {
      if (obj.roomId === room.id) focusObjects.set(obj.id, obj);
    }
    // 1-hop adjacent rooms sharing any boundary wall.
    for (const other of scene.building.rooms) {
      if (other.id !== room.id && other.boundary.some(e => roomWallIds.has(e.wallId))) {
        focusRooms.set(other.id, other);
        for (const edge of other.boundary) {
          const w = scene.building.walls.find(item => item.id === edge.wallId);
          if (w) focusWalls.set(w.id, w);
        }
      }
    }
  };

  for (const id of focusSet) {
    const obj = scene.interior.objects.find(o => o.id === id);
    if (obj) {
      focusObjects.set(obj.id, obj);
      const room = scene.building.rooms.find(r => r.id === obj.roomId);
      if (room) addRoomAndNeighbors(room);
      continue;
    }
    const room = scene.building.rooms.find(r => r.id === id);
    if (room) {
      addRoomAndNeighbors(room);
      continue;
    }
    const wall = scene.building.walls.find(w => w.id === id);
    if (wall) {
      focusWalls.set(wall.id, wall);
      for (const r of scene.building.rooms) {
        if (r.boundary.some(e => e.wallId === wall.id)) addRoomAndNeighbors(r);
      }
      continue;
    }
    const door = scene.building.doors.find(d => d.id === id);
    if (door) {
      focusOpenings.add(door.id);
      const w = scene.building.walls.find(item => item.id === door.wallId);
      if (w) {
        focusWalls.set(w.id, w);
        for (const r of scene.building.rooms) {
          if (r.boundary.some(e => e.wallId === w.id)) addRoomAndNeighbors(r);
        }
      }
      continue;
    }
    const win = scene.building.windows.find(w => w.id === id);
    if (win) {
      focusOpenings.add(win.id);
      const w = scene.building.walls.find(item => item.id === win.wallId);
      if (w) {
        focusWalls.set(w.id, w);
        for (const r of scene.building.rooms) {
          if (r.boundary.some(e => e.wallId === w.id)) addRoomAndNeighbors(r);
        }
      }
      continue;
    }
    const floor = scene.building.floors.find(f => f.id === id);
    if (floor) {
      focusFloors.add(floor.id);
      continue;
    }
    const mat = scene.materials.find(m => m.id === id);
    if (mat) {
      focusMaterials.add(mat.id);
      continue;
    }
    const light = scene.lighting.find(l => l.id === id);
    if (light) {
      focusLights.set(light.id, light);
    }
  }

  const wallIds = new Set(focusWalls.keys());
  const doors = scene.building.doors.filter(d => wallIds.has(d.wallId) || focusOpenings.has(d.id));
  const windows = scene.building.windows.filter(w => wallIds.has(w.wallId) || focusOpenings.has(w.id));

  for (const r of focusRooms.values()) {
    focusFloors.add(r.floorId);
    for (const id of [r.materials?.floor, r.materials?.wall, r.materials?.ceiling]) {
      if (id) focusMaterials.add(id);
    }
  }
  for (const w of focusWalls.values()) {
    focusFloors.add(w.floorId);
    if (w.materialId) focusMaterials.add(w.materialId);
  }
  for (const o of [...doors, ...windows]) {
    if (o.materialId) focusMaterials.add(o.materialId);
  }
  for (const obj of focusObjects.values()) {
    if (obj.materialId) focusMaterials.add(obj.materialId);
    for (const ov of obj.materialOverrides ?? []) focusMaterials.add(ov.materialId);
  }

  return structuredClone({
    floors: scene.building.floors.filter(f => focusFloors.has(f.id)),
    rooms: [...focusRooms.values()],
    walls: [...focusWalls.values()],
    doors,
    windows,
    objects: [...focusObjects.values()],
    materials: scene.materials.filter(m => focusMaterials.has(m.id)),
    lighting: [...focusLights.values()],
  });
}

/**
 * Builds a compact AI editing context for a scene and request:
 * - If the serialized scene is under ~4,000 tokens or the request is clearly
 *   global, returns mode: 'full' with fullScene.
 * - Otherwise returns mode: 'slice' with full detail ONLY for focusIds and
 *   their direct neighbors, plus a lightweight index for everything else.
 *   When focusIds is empty/omitted, needsFocusResolution is true so the caller
 *   can ask the model in a cheap first call to pick focus IDs from the index.
 */
export function buildContext(
  scene: MoppleProject,
  request: string,
  focusIds: string[] = [],
  options: { tokenThreshold?: number } = {},
): PatchContext {
  const tokenThreshold = options.tokenThreshold ?? SMALL_SCENE_TOKEN_THRESHOLD;
  const serialized = JSON.stringify(scene);
  const estimatedTokens = estimateTokens(serialized);
  const summary = buildProjectSummary(scene);
  const fullIndex = buildContextIndex(scene);
  const validIdSet = new Set([scene.project.id, ...fullIndex.map(entry => entry.id)]);
  const validFocusIds = [...new Set(focusIds)].filter(id => validIdSet.has(id));

  if (estimatedTokens < tokenThreshold || isGlobalEditRequest(request)) {
    return {
      mode: 'full',
      estimatedTokens,
      needsFocusResolution: false,
      schema: PATCH_SCHEMA_DESCRIPTION,
      summary,
      focusIds: validFocusIds,
      index: [],
      fullScene: structuredClone(scene),
    };
  }

  if (validFocusIds.length === 0) {
    return {
      mode: 'slice',
      estimatedTokens,
      needsFocusResolution: true,
      schema: PATCH_SCHEMA_DESCRIPTION,
      summary,
      focusIds: [],
      index: fullIndex,
    };
  }

  const focusDetail = resolveFocusSlice(scene, validFocusIds);
  const detailedIds = new Set<string>([
    ...focusDetail.floors.map(f => f.id),
    ...focusDetail.rooms.map(r => r.id),
    ...focusDetail.walls.map(w => w.id),
    ...focusDetail.doors.map(d => d.id),
    ...focusDetail.windows.map(w => w.id),
    ...focusDetail.objects.map(o => o.id),
    ...focusDetail.materials.map(m => m.id),
    ...focusDetail.lighting.map(l => l.id),
  ]);

  return {
    mode: 'slice',
    estimatedTokens,
    needsFocusResolution: false,
    schema: PATCH_SCHEMA_DESCRIPTION,
    summary,
    focusIds: validFocusIds,
    focusDetail,
    index: fullIndex.filter(entry => !detailedIds.has(entry.id)),
  };
}
