import { z } from 'zod';
import { distance, EPSILON, polygonArea, roomPolygon, samePoint } from './geometry.ts';
import {
  doorSchema,
  floorSchema,
  idSchema,
  lightSchema,
  materialSchema,
  objectSchema,
  pointSchema,
  roomSchema,
  vectorSchema,
  wallSchema,
  windowSchema,
  type MoppleDoor,
  type MoppleFloor,
  type MoppleInteriorObject,
  type MoppleLight,
  type MoppleMaterial,
  type MoppleProject,
  type MoppleRoom,
  type MoppleWall,
  type MoppleWindow,
  type Point,
} from './schema.ts';
import { MoppleValidationError, validateProject } from './validation.ts';

export const MAX_SCENE_COORD = 1000;
export const MAX_WALL_THICKNESS = 5;
export const MAX_VERTICAL_METERS = 20;
export const MAX_WALL_LENGTH = 500;
export const MAX_OPENING_METERS = 20;
export const MAX_ROOM_AREA_M2 = 2000;
export const MAX_OBJECT_SCALE = 50;
export const MAX_OBJECT_SIZE = 50;
export const MAX_ENTITIES_TOTAL = 5000;

export const moveToObjectSchema = z.strictObject({
  x: z.number(),
  y: z.number().optional(),
  z: z.number(),
  rotation: vectorSchema.optional(),
  roomId: idSchema.optional(),
});

export const moveToWallSchema = z.strictObject({
  start: pointSchema,
  end: pointSchema,
});

export const moveToOpeningSchema = z.strictObject({
  position: z.number().min(0).max(1),
  wallId: idSchema.optional(),
});

export const patchMoveToSchema = z.union([
  moveToObjectSchema,
  moveToWallSchema,
  moveToOpeningSchema,
]);

export const patchOpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('update'),
    id: idSchema,
    set: z.record(z.string(), z.unknown()).refine(
      value => Object.keys(value).length > 0,
      'set must include at least one field',
    ),
  }),
  z.strictObject({
    op: z.literal('add'),
    parent: idSchema,
    item: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    op: z.literal('delete'),
    id: idSchema,
  }),
  z.strictObject({
    op: z.literal('move'),
    id: idSchema,
    to: patchMoveToSchema,
  }),
]);

export const patchOpsSchema = z.array(patchOpSchema).min(1).max(100);

export type PatchOp = z.infer<typeof patchOpSchema>;
export type PatchMoveTo = z.infer<typeof patchMoveToSchema>;

export interface ValidateSceneResult {
  valid: boolean;
  errors: string[];
}

export interface ApplyPatchResult {
  scene: MoppleProject;
  errors: string[];
}

/**
 * Strips thinking blocks and markdown code fences from raw model text,
 * parses JSON, and validates against patchOpsSchema.
 */
export function parsePatchOps(raw: unknown): { ops: PatchOp[]; errors: [] } | { ops: null; errors: string[] } {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const stripped = raw
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    if (!stripped) return { ops: null, errors: ['Empty AI response; expected a JSON array of patch ops.'] };
    try {
      parsed = JSON.parse(stripped);
    } catch (error) {
      return {
        ops: null,
        errors: [`Malformed JSON: ${error instanceof Error ? error.message : 'Unable to parse JSON'}`],
      };
    }
  }
  const result = patchOpsSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ops: null,
      errors: result.error.issues.map(issue => `${issue.path.join('.') || 'patch'}: ${issue.message}`),
    };
  }
  return { ops: result.data, errors: [] };
}

function checkCoord(value: number, label: string, errors: string[]): void {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_SCENE_COORD) {
    errors.push(`${label}: coordinate ${value} exceeds sane limit (±${MAX_SCENE_COORD}m)`);
  }
}

/**
 * Validates the scene using existing schema/geometry rules plus sane limits
 * (no overlapping rooms, openings on real walls, positive dimensions, all
 * referenced IDs exist, bounded sizes/coordinates). Never throws.
 */
export function validateScene(scene: unknown): ValidateSceneResult {
  let validated: MoppleProject;
  try {
    validated = validateProject(scene);
  } catch (error) {
    if (error instanceof MoppleValidationError) {
      return { valid: false, errors: error.issues.map(issue => `${issue.path}: ${issue.message}`) };
    }
    return { valid: false, errors: [error instanceof Error ? error.message : String(error)] };
  }

  const errors: string[] = [];
  const totalEntities =
    validated.building.floors.length +
    validated.building.rooms.length +
    validated.building.walls.length +
    validated.building.doors.length +
    validated.building.windows.length +
    validated.interior.objects.length +
    validated.materials.length +
    validated.lighting.length;
  if (totalEntities > MAX_ENTITIES_TOTAL) {
    errors.push(`scene: total entity count ${totalEntities} exceeds limit (${MAX_ENTITIES_TOTAL})`);
  }

  for (const floor of validated.building.floors) {
    if (floor.elevation < -100 || floor.elevation > 500) {
      errors.push(`${floor.id}: floor elevation ${floor.elevation}m out of sane range [-100, 500]`);
    }
    if (floor.height > MAX_VERTICAL_METERS) {
      errors.push(`${floor.id}: floor height ${floor.height}m exceeds ${MAX_VERTICAL_METERS}m limit`);
    }
  }

  for (const wall of validated.building.walls) {
    checkCoord(wall.start.x, `${wall.id}.start.x`, errors);
    checkCoord(wall.start.z, `${wall.id}.start.z`, errors);
    checkCoord(wall.end.x, `${wall.id}.end.x`, errors);
    checkCoord(wall.end.z, `${wall.id}.end.z`, errors);
    const len = distance(wall.start, wall.end);
    if (len > MAX_WALL_LENGTH) errors.push(`${wall.id}: wall length ${len.toFixed(2)}m exceeds ${MAX_WALL_LENGTH}m limit`);
    if (wall.thickness > MAX_WALL_THICKNESS) errors.push(`${wall.id}: wall thickness ${wall.thickness}m exceeds ${MAX_WALL_THICKNESS}m limit`);
    if (wall.height > MAX_VERTICAL_METERS) errors.push(`${wall.id}: wall height ${wall.height}m exceeds ${MAX_VERTICAL_METERS}m limit`);
  }

  for (const room of validated.building.rooms) {
    if (room.height > MAX_VERTICAL_METERS) {
      errors.push(`${room.id}: room height ${room.height}m exceeds ${MAX_VERTICAL_METERS}m limit`);
    }
    const area = polygonArea(roomPolygon(validated, room));
    if (area > MAX_ROOM_AREA_M2) {
      errors.push(`${room.id}: room area ${area.toFixed(1)}m² exceeds ${MAX_ROOM_AREA_M2}m² limit`);
    }
  }

  for (const door of validated.building.doors) {
    if (door.width > MAX_OPENING_METERS) errors.push(`${door.id}: door width ${door.width}m exceeds ${MAX_OPENING_METERS}m`);
    if (door.height > MAX_OPENING_METERS) errors.push(`${door.id}: door height ${door.height}m exceeds ${MAX_OPENING_METERS}m`);
  }
  for (const win of validated.building.windows) {
    if (win.width > MAX_OPENING_METERS) errors.push(`${win.id}: window width ${win.width}m exceeds ${MAX_OPENING_METERS}m`);
    if (win.height > MAX_OPENING_METERS) errors.push(`${win.id}: window height ${win.height}m exceeds ${MAX_OPENING_METERS}m`);
    if (win.sillHeight > MAX_VERTICAL_METERS) errors.push(`${win.id}: sillHeight ${win.sillHeight}m exceeds ${MAX_VERTICAL_METERS}m`);
  }

  for (const obj of validated.interior.objects) {
    checkCoord(obj.position.x, `${obj.id}.position.x`, errors);
    checkCoord(obj.position.y, `${obj.id}.position.y`, errors);
    checkCoord(obj.position.z, `${obj.id}.position.z`, errors);
    if (obj.scale.x > MAX_OBJECT_SCALE || obj.scale.y > MAX_OBJECT_SCALE || obj.scale.z > MAX_OBJECT_SCALE) {
      errors.push(`${obj.id}: scale exceeds ${MAX_OBJECT_SCALE} limit`);
    }
    if (obj.size && (obj.size.x > MAX_OBJECT_SIZE || obj.size.y > MAX_OBJECT_SIZE || obj.size.z > MAX_OBJECT_SIZE)) {
      errors.push(`${obj.id}: size exceeds ${MAX_OBJECT_SIZE}m limit`);
    }
  }

  return { valid: errors.length === 0, errors };
}

type EntityTarget =
  | { kind: 'project'; entity: MoppleProject['project'] }
  | { kind: 'floor'; entity: MoppleFloor; index: number }
  | { kind: 'room'; entity: MoppleRoom; index: number }
  | { kind: 'wall'; entity: MoppleWall; index: number }
  | { kind: 'door'; entity: MoppleDoor; index: number }
  | { kind: 'window'; entity: MoppleWindow; index: number }
  | { kind: 'object'; entity: MoppleInteriorObject; index: number }
  | { kind: 'material'; entity: MoppleMaterial; index: number }
  | { kind: 'light'; entity: MoppleLight; index: number };

function findEntity(scene: MoppleProject, id: string): EntityTarget | undefined {
  if (scene.project.id === id) return { kind: 'project', entity: scene.project };
  let idx = scene.building.floors.findIndex(f => f.id === id);
  if (idx >= 0) return { kind: 'floor', entity: scene.building.floors[idx], index: idx };
  idx = scene.building.rooms.findIndex(r => r.id === id);
  if (idx >= 0) return { kind: 'room', entity: scene.building.rooms[idx], index: idx };
  idx = scene.building.walls.findIndex(w => w.id === id);
  if (idx >= 0) return { kind: 'wall', entity: scene.building.walls[idx], index: idx };
  idx = scene.building.doors.findIndex(d => d.id === id);
  if (idx >= 0) return { kind: 'door', entity: scene.building.doors[idx], index: idx };
  idx = scene.building.windows.findIndex(w => w.id === id);
  if (idx >= 0) return { kind: 'window', entity: scene.building.windows[idx], index: idx };
  idx = scene.interior.objects.findIndex(o => o.id === id);
  if (idx >= 0) return { kind: 'object', entity: scene.interior.objects[idx], index: idx };
  idx = scene.materials.findIndex(m => m.id === id);
  if (idx >= 0) return { kind: 'material', entity: scene.materials[idx], index: idx };
  idx = scene.lighting.findIndex(l => l.id === id);
  if (idx >= 0) return { kind: 'light', entity: scene.lighting[idx], index: idx };
  return undefined;
}

function collectAllIds(scene: MoppleProject): Set<string> {
  return new Set([
    scene.project.id,
    ...scene.building.floors.map(f => f.id),
    ...scene.building.rooms.map(r => r.id),
    ...scene.building.walls.map(w => w.id),
    ...scene.building.doors.map(d => d.id),
    ...scene.building.windows.map(w => w.id),
    ...scene.interior.objects.map(o => o.id),
    ...scene.materials.map(m => m.id),
    ...scene.lighting.map(l => l.id),
  ]);
}

function generateUniqueId(prefix: string, used: Set<string>): string {
  let candidate = `${prefix}_${globalThis.crypto.randomUUID()}`;
  while (used.has(candidate)) candidate = `${prefix}_${globalThis.crypto.randomUUID()}`;
  return candidate;
}

function moveVertices(scene: MoppleProject, floorId: string, moves: { from: Point; to: Point }[]): void {
  for (const wall of scene.building.walls) {
    if (wall.floorId !== floorId) continue;
    for (const end of ['start', 'end'] as const) {
      const move = moves.find(m => samePoint(wall[end], m.from));
      if (move) wall[end] = { ...move.to };
    }
  }
}

function resizeRoomRect(scene: MoppleProject, room: MoppleRoom, width?: number, depth?: number): string | null {
  const polygon = roomPolygon(scene, room);
  const xs = polygon.map(v => v.x);
  const zs = polygon.map(v => v.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minZ = Math.min(...zs), maxZ = Math.max(...zs);
  if (
    polygon.length !== 4 ||
    new Set(xs).size !== 2 ||
    new Set(zs).size !== 2 ||
    polygon.some((a, i) => {
      const next = polygon[(i + 1) % polygon.length];
      return Math.abs(a.x - next.x) > EPSILON && Math.abs(a.z - next.z) > EPSILON;
    })
  ) {
    return `${room.id}: resizing by width/depth requires an axis-aligned rectangular room`;
  }
  const currentW = maxX - minX;
  const currentD = maxZ - minZ;
  const targetW = width ?? currentW;
  const targetD = depth ?? currentD;
  if (!Number.isFinite(targetW) || targetW <= 0 || !Number.isFinite(targetD) || targetD <= 0) {
    return `${room.id}: width and depth must be positive numbers`;
  }
  moveVertices(
    scene,
    room.floorId,
    polygon.map(from => ({
      from,
      to: {
        x: minX + ((from.x - minX) / currentW) * targetW,
        z: minZ + ((from.z - minZ) / currentD) * targetD,
      },
    })),
  );
  return null;
}

function assertAllowedKeys(setObj: Record<string, unknown>, allowed: readonly string[], entityId: string): string | null {
  for (const key of Object.keys(setObj)) {
    if (key === 'id') return `${entityId}: cannot change immutable id`;
    if (!allowed.includes(key)) return `${entityId}: unknown or disallowed field "${key}"`;
  }
  return null;
}

function formatZodIssues(prefix: string, issues: z.ZodIssue[]): string[] {
  return issues.map(issue => `${prefix}.${issue.path.join('.') || 'value'}: ${issue.message}`);
}

function applyUpdateOp(draft: MoppleProject, op: Extract<PatchOp, { op: 'update' }>): string[] {
  const target = findEntity(draft, op.id);
  if (!target) return [`Unknown target ID: ${op.id}`];

  if (target.kind === 'room') {
    const keyError = assertAllowedKeys(op.set, ['name', 'type', 'height', 'materials', 'style', 'boundary', 'width', 'depth'], op.id);
    if (keyError) return [keyError];
    const { width, depth, ...rest } = op.set as Record<string, unknown> & { width?: unknown; depth?: unknown };
    if (width !== undefined && (typeof width !== 'number' || !Number.isFinite(width) || width <= 0)) {
      return [`${op.id}: width must be a positive number`];
    }
    if (depth !== undefined && (typeof depth !== 'number' || !Number.isFinite(depth) || depth <= 0)) {
      return [`${op.id}: depth must be a positive number`];
    }
    const candidate = {
      ...target.entity,
      ...rest,
      ...(rest.materials && typeof rest.materials === 'object'
        ? { materials: { ...target.entity.materials, ...(rest.materials as Record<string, unknown>) } }
        : {}),
    };
    const parsed = roomSchema.safeParse(candidate);
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.building.rooms[target.index] = parsed.data;
    if (width !== undefined || depth !== undefined) {
      const resizeError = resizeRoomRect(draft, parsed.data, width as number | undefined, depth as number | undefined);
      if (resizeError) return [resizeError];
    }
    return [];
  }

  if (target.kind === 'wall') {
    const keyError = assertAllowedKeys(op.set, ['thickness', 'height', 'materialId', 'start', 'end'], op.id);
    if (keyError) return [keyError];
    const parsed = wallSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.building.walls[target.index] = parsed.data;
    return [];
  }

  if (target.kind === 'door') {
    const keyError = assertAllowedKeys(op.set, ['wallId', 'position', 'width', 'height', 'materialId'], op.id);
    if (keyError) return [keyError];
    const parsed = doorSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.building.doors[target.index] = parsed.data;
    return [];
  }

  if (target.kind === 'window') {
    const keyError = assertAllowedKeys(op.set, ['wallId', 'position', 'width', 'height', 'sillHeight', 'materialId'], op.id);
    if (keyError) return [keyError];
    const parsed = windowSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.building.windows[target.index] = parsed.data;
    return [];
  }

  if (target.kind === 'object') {
    const keyError = assertAllowedKeys(
      op.set,
      ['assetId', 'roomId', 'kind', 'position', 'rotation', 'scale', 'size', 'materialId', 'materialOverrides'],
      op.id,
    );
    if (keyError) return [keyError];
    const parsed = objectSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.interior.objects[target.index] = parsed.data;
    return [];
  }

  if (target.kind === 'floor') {
    const keyError = assertAllowedKeys(op.set, ['name', 'elevation', 'height'], op.id);
    if (keyError) return [keyError];
    const parsed = floorSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.building.floors[target.index] = parsed.data;
    return [];
  }

  if (target.kind === 'material') {
    const keyError = assertAllowedKeys(op.set, ['name', 'kind', 'color', 'roughness', 'metalness', 'opacity'], op.id);
    if (keyError) return [keyError];
    const parsed = materialSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.materials[target.index] = parsed.data;
    return [];
  }

  if (target.kind === 'light') {
    const keyError = assertAllowedKeys(op.set, ['color', 'intensity', 'position', 'target', 'range'], op.id);
    if (keyError) return [keyError];
    const parsed = lightSchema.safeParse({ ...target.entity, ...op.set });
    if (!parsed.success) return formatZodIssues(op.id, parsed.error.issues);
    draft.lighting[target.index] = parsed.data;
    return [];
  }

  const keyError = assertAllowedKeys(op.set, ['name'], op.id);
  if (keyError) return [keyError];
  if (typeof op.set.name !== 'string' || !op.set.name.trim() || op.set.name.trim().length > 200) {
    return [`${op.id}: project name must be a non-empty string up to 200 chars`];
  }
  draft.project.name = op.set.name.trim();
  return [];
}

function applyAddOp(draft: MoppleProject, op: Extract<PatchOp, { op: 'add' }>): string[] {
  const parent = findEntity(draft, op.parent);
  if (!parent) return [`Unknown parent ID: ${op.parent}`];
  const existingIds = collectAllIds(draft);
  const rawItem = { ...op.item };

  if (parent.kind === 'wall') {
    const hint = rawItem.entityType ?? rawItem.type ?? rawItem.kind;
    const isWindow = hint === 'window' || ('sillHeight' in rawItem && hint !== 'door');
    delete rawItem.entityType;
    if (hint === 'door' || hint === 'window') {
      delete rawItem.type;
      delete rawItem.kind;
    }
    if (rawItem.wallId !== undefined && rawItem.wallId !== op.parent) {
      return [`item.wallId (${String(rawItem.wallId)}) does not match parent (${op.parent})`];
    }
    rawItem.wallId = op.parent;
    if (rawItem.id === undefined) rawItem.id = generateUniqueId(isWindow ? 'window' : 'door', existingIds);
    else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) {
      return [`Duplicate ID: ${rawItem.id}`];
    }
    if (isWindow) {
      if (rawItem.sillHeight === undefined) rawItem.sillHeight = 0.9;
      const parsed = windowSchema.safeParse(rawItem);
      if (!parsed.success) return formatZodIssues('add.window', parsed.error.issues);
      draft.building.windows.push(parsed.data);
      return [];
    }
    const parsed = doorSchema.safeParse(rawItem);
    if (!parsed.success) return formatZodIssues('add.door', parsed.error.issues);
    draft.building.doors.push(parsed.data);
    return [];
  }

  if (parent.kind === 'room') {
    if (rawItem.roomId !== undefined && rawItem.roomId !== op.parent) {
      return [`item.roomId (${String(rawItem.roomId)}) does not match parent (${op.parent})`];
    }
    rawItem.roomId = op.parent;
    if (rawItem.id === undefined) rawItem.id = generateUniqueId('object', existingIds);
    else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) {
      return [`Duplicate ID: ${rawItem.id}`];
    }
    if (rawItem.rotation === undefined) rawItem.rotation = { x: 0, y: 0, z: 0 };
    if (rawItem.scale === undefined) rawItem.scale = { x: 1, y: 1, z: 1 };
    const parsed = objectSchema.safeParse(rawItem);
    if (!parsed.success) return formatZodIssues('add.object', parsed.error.issues);
    draft.interior.objects.push(parsed.data);
    return [];
  }

  if (parent.kind === 'floor') {
    if (rawItem.floorId !== undefined && rawItem.floorId !== op.parent) {
      return [`item.floorId (${String(rawItem.floorId)}) does not match parent (${op.parent})`];
    }
    rawItem.floorId = op.parent;
    if ('boundary' in rawItem) {
      if (rawItem.id === undefined) rawItem.id = generateUniqueId('room', existingIds);
      else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) return [`Duplicate ID: ${rawItem.id}`];
      const parsed = roomSchema.safeParse(rawItem);
      if (!parsed.success) return formatZodIssues('add.room', parsed.error.issues);
      draft.building.rooms.push(parsed.data);
      return [];
    }
    if ('start' in rawItem || 'end' in rawItem) {
      if (rawItem.id === undefined) rawItem.id = generateUniqueId('wall', existingIds);
      else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) return [`Duplicate ID: ${rawItem.id}`];
      const parsed = wallSchema.safeParse(rawItem);
      if (!parsed.success) return formatZodIssues('add.wall', parsed.error.issues);
      draft.building.walls.push(parsed.data);
      return [];
    }
    return [`Cannot infer wall or room from item added under floor ${op.parent}`];
  }

  if (parent.kind === 'project') {
    if ('elevation' in rawItem) {
      if (rawItem.id === undefined) rawItem.id = generateUniqueId('floor', existingIds);
      else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) return [`Duplicate ID: ${rawItem.id}`];
      const parsed = floorSchema.safeParse(rawItem);
      if (!parsed.success) return formatZodIssues('add.floor', parsed.error.issues);
      draft.building.floors.push(parsed.data);
      return [];
    }
    if ('roughness' in rawItem) {
      if (rawItem.id === undefined) rawItem.id = generateUniqueId('mat', existingIds);
      else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) return [`Duplicate ID: ${rawItem.id}`];
      const parsed = materialSchema.safeParse(rawItem);
      if (!parsed.success) return formatZodIssues('add.material', parsed.error.issues);
      draft.materials.push(parsed.data);
      return [];
    }
    if ('intensity' in rawItem) {
      if (rawItem.id === undefined) rawItem.id = generateUniqueId('light', existingIds);
      else if (typeof rawItem.id === 'string' && existingIds.has(rawItem.id)) return [`Duplicate ID: ${rawItem.id}`];
      const parsed = lightSchema.safeParse(rawItem);
      if (!parsed.success) return formatZodIssues('add.light', parsed.error.issues);
      draft.lighting.push(parsed.data);
      return [];
    }
    return [`Cannot infer floor, material, or light from item added under project ${op.parent}`];
  }

  return [`Cannot add child items under ${parent.kind} (${op.parent})`];
}

function applyDeleteOp(draft: MoppleProject, op: Extract<PatchOp, { op: 'delete' }>): string[] {
  const target = findEntity(draft, op.id);
  if (!target) return [`Unknown target ID: ${op.id}`];

  switch (target.kind) {
    case 'project':
      return [`Cannot delete root project (${op.id})`];
    case 'floor':
      draft.building.floors.splice(target.index, 1);
      return [];
    case 'room':
      if (draft.interior.objects.some(o => o.roomId === op.id)) {
        return [`${op.id}: remove or move this room's furniture before deleting the room`];
      }
      draft.building.rooms.splice(target.index, 1);
      return [];
    case 'wall':
      draft.building.walls.splice(target.index, 1);
      return [];
    case 'door':
      draft.building.doors.splice(target.index, 1);
      return [];
    case 'window':
      draft.building.windows.splice(target.index, 1);
      return [];
    case 'object':
      draft.interior.objects.splice(target.index, 1);
      return [];
    case 'material':
      draft.materials.splice(target.index, 1);
      return [];
    case 'light':
      draft.lighting.splice(target.index, 1);
      return [];
  }
}

function applyMoveOp(draft: MoppleProject, op: Extract<PatchOp, { op: 'move' }>): string[] {
  const target = findEntity(draft, op.id);
  if (!target) return [`Unknown target ID: ${op.id}`];

  if (target.kind === 'object') {
    if (!('x' in op.to && 'z' in op.to)) {
      return [`${op.id}: moving an object requires { x, z, y?, rotation?, roomId? }`];
    }
    const obj = target.entity;
    obj.position = {
      x: op.to.x,
      y: op.to.y ?? obj.position.y,
      z: op.to.z,
    };
    if (op.to.rotation) obj.rotation = op.to.rotation;
    if (op.to.roomId) obj.roomId = op.to.roomId;
    return [];
  }

  if (target.kind === 'wall') {
    if (!('start' in op.to && 'end' in op.to)) {
      return [`${op.id}: moving a wall requires { start: {x, z}, end: {x, z} }`];
    }
    const wall = target.entity;
    moveVertices(draft, wall.floorId, [
      { from: { ...wall.start }, to: { ...op.to.start } },
      { from: { ...wall.end }, to: { ...op.to.end } },
    ]);
    return [];
  }

  if (target.kind === 'door' || target.kind === 'window') {
    if (!('position' in op.to)) {
      return [`${op.id}: moving an opening requires { position: 0..1, wallId? }`];
    }
    target.entity.position = op.to.position;
    if (op.to.wallId) target.entity.wallId = op.to.wallId;
    return [];
  }

  return [`Cannot move ${target.kind} (${op.id})`];
}

/**
 * Pure, immutable, atomic patch applier. Either all ops succeed and the
 * resulting scene passes validateScene, or the original scene is returned
 * unchanged alongside descriptive errors.
 */
export function applyPatch(scene: MoppleProject, ops: unknown): ApplyPatchResult {
  const parsed = patchOpsSchema.safeParse(ops);
  if (!parsed.success) {
    return {
      scene,
      errors: parsed.error.issues.map(issue => `${issue.path.join('.') || 'patch'}: ${issue.message}`),
    };
  }

  const draft = structuredClone(scene);
  for (const op of parsed.data) {
    let opErrors: string[];
    switch (op.op) {
      case 'update':
        opErrors = applyUpdateOp(draft, op);
        break;
      case 'add':
        opErrors = applyAddOp(draft, op);
        break;
      case 'delete':
        opErrors = applyDeleteOp(draft, op);
        break;
      case 'move':
        opErrors = applyMoveOp(draft, op);
        break;
    }
    if (opErrors.length > 0) {
      return { scene, errors: opErrors };
    }
  }

  const check = validateScene(draft);
  if (!check.valid) {
    return { scene, errors: check.errors };
  }
  return { scene: draft, errors: [] };
}

/**
 * Generates short, user-readable bullet descriptions for a validated list of
 * patch operations against the source scene.
 */
export function describePatchOps(scene: MoppleProject, ops: PatchOp[]): string[] {
  const roomName = (roomId: string) => scene.building.rooms.find(r => r.id === roomId)?.name ?? roomId;
  const wallLabel = (wallId: string) => {
    const rooms = scene.building.rooms.filter(r => r.boundary.some(e => e.wallId === wallId));
    if (rooms.length === 1) return `${rooms[0].name} wall`;
    if (rooms.length > 1) return `wall between ${rooms.map(r => r.name).join(' and ')}`;
    return wallId;
  };
  const entityLabel = (id: string) => {
    const room = scene.building.rooms.find(r => r.id === id);
    if (room) return room.name;
    const obj = scene.interior.objects.find(o => o.id === id);
    if (obj) return `${obj.kind.replaceAll('_', ' ')} in ${roomName(obj.roomId)}`;
    const wall = scene.building.walls.find(w => w.id === id);
    if (wall) return wallLabel(wall.id);
    const door = scene.building.doors.find(d => d.id === id);
    if (door) return `door on ${wallLabel(door.wallId)}`;
    const win = scene.building.windows.find(w => w.id === id);
    if (win) return `window on ${wallLabel(win.wallId)}`;
    const mat = scene.materials.find(m => m.id === id);
    if (mat) return mat.name;
    const floor = scene.building.floors.find(f => f.id === id);
    if (floor) return floor.name;
    return id;
  };

  return ops.map(op => {
    switch (op.op) {
      case 'update': {
        const label = entityLabel(op.id);
        const set = op.set;
        if (typeof set.width === 'number' && typeof set.depth === 'number') {
          return `Resize ${label} to ${set.width}m × ${set.depth}m`;
        }
        if (typeof set.width === 'number') return `Resize ${label} to ${set.width}m wide`;
        if (typeof set.depth === 'number') return `Resize ${label} to ${set.depth}m deep`;
        if (typeof set.name === 'string') return `Rename ${label} to ${set.name}`;
        if (typeof set.height === 'number') return `Set ${label} height to ${set.height}m`;
        if (typeof set.style === 'string') return `Set ${label} style to ${set.style}`;
        const keys = Object.keys(set).join(', ');
        return `Update ${label} (${keys})`;
      }
      case 'add': {
        const item = op.item;
        const parent = entityLabel(op.parent);
        if ('sillHeight' in item || item.entityType === 'window' || item.kind === 'window') {
          return `Add window to ${parent}`;
        }
        if (item.entityType === 'door' || item.kind === 'door' || ('position' in item && 'width' in item && !('kind' in item))) {
          return `Add door to ${parent}`;
        }
        if (typeof item.kind === 'string') {
          return `Add ${item.kind.replaceAll('_', ' ')} to ${parent}`;
        }
        if (typeof item.name === 'string') {
          return `Add ${item.name} to ${parent}`;
        }
        return `Add item to ${parent}`;
      }
      case 'delete':
        return `Remove ${entityLabel(op.id)}`;
      case 'move': {
        const label = entityLabel(op.id);
        if ('x' in op.to && 'z' in op.to) {
          return `Move ${label} to (${op.to.x.toFixed(1)}, ${op.to.z.toFixed(1)})`;
        }
        if ('position' in op.to) {
          return `Move ${label} along wall`;
        }
        return `Move ${label}`;
      }
    }
  });
}

/** Collects entity IDs directly affected by a list of patch operations. */
export function collectAffectedIds(ops: PatchOp[]): string[] {
  const ids = new Set<string>();
  for (const op of ops) {
    if (op.op === 'add') {
      ids.add(op.parent);
      if (typeof op.item.id === 'string') ids.add(op.item.id);
    } else {
      ids.add(op.id);
    }
  }
  return [...ids];
}
