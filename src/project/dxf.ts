import type { MoppleProject } from './schema.ts';
import { roomPolygon, polygonArea } from './geometry.ts';

/** Pure ASCII R12 DXF floor plan exporter in real meters (layers: A-WALL, A-DOOR, A-WIND, A-FURN, A-ROOM-TXT). */
export function planDxf(project: MoppleProject, floorId = project.building.floors[0]?.id): string {
  const lines: string[] = [];
  const pair = (code: number, value: string | number) => {
    lines.push(String(code), String(value));
  };
  const sanitizeText = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();
  const dxfLine = (layer: string, x1: number, z1: number, x2: number, z2: number) => {
    pair(0, 'LINE');
    pair(8, layer);
    pair(10, x1.toFixed(4));
    pair(20, (-z1).toFixed(4));
    pair(30, '0.0');
    pair(11, x2.toFixed(4));
    pair(21, (-z2).toFixed(4));
    pair(31, '0.0');
  };

  pair(0, 'SECTION');
  pair(2, 'HEADER');
  pair(9, '$ACADVER');
  pair(1, 'AC1009');
  pair(9, '$INSUNITS');
  pair(70, 6); // 6 = meters
  pair(0, 'ENDSEC');

  pair(0, 'SECTION');
  pair(2, 'TABLES');
  pair(0, 'TABLE');
  pair(2, 'LAYER');
  pair(70, 5);
  for (const [name, color] of [
    ['A-WALL', 7],
    ['A-DOOR', 3],
    ['A-WIND', 4],
    ['A-FURN', 8],
    ['A-ROOM-TXT', 5],
  ] as const) {
    pair(0, 'LAYER');
    pair(2, name);
    pair(70, 0);
    pair(62, color);
    pair(6, 'CONTINUOUS');
  }
  pair(0, 'ENDTAB');
  pair(0, 'ENDSEC');

  pair(0, 'SECTION');
  pair(2, 'ENTITIES');
  const walls = project.building.walls.filter(w => !floorId || w.floorId === floorId);
  for (const w of walls) {
    const dx = w.end.x - w.start.x;
    const dz = w.end.z - w.start.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const nx = (-dz / len) * (w.thickness / 2);
    const nz = (dx / len) * (w.thickness / 2);
    dxfLine('A-WALL', w.start.x + nx, w.start.z + nz, w.end.x + nx, w.end.z + nz);
    dxfLine('A-WALL', w.start.x - nx, w.start.z - nz, w.end.x - nx, w.end.z - nz);
    dxfLine('A-WALL', w.start.x + nx, w.start.z + nz, w.start.x - nx, w.start.z - nz);
    dxfLine('A-WALL', w.end.x + nx, w.end.z + nz, w.end.x - nx, w.end.z - nz);

    for (const door of project.building.doors.filter(d => d.wallId === w.id)) {
      const cx = w.start.x + dx * door.position;
      const cz = w.start.z + dz * door.position;
      const ux = dx / len;
      const uz = dz / len;
      const hx = cx - ux * (door.width / 2);
      const hz = cz - uz * (door.width / 2);
      const lx = hx + -uz * door.width;
      const lz = hz + ux * door.width;
      dxfLine('A-DOOR', hx, hz, lx, lz);
    }
    for (const win of project.building.windows.filter(win => win.wallId === w.id)) {
      const cx = w.start.x + dx * win.position;
      const cz = w.start.z + dz * win.position;
      const ux = dx / len;
      const uz = dz / len;
      dxfLine(
        'A-WIND',
        cx - ux * (win.width / 2),
        cz - uz * (win.width / 2),
        cx + ux * (win.width / 2),
        cz + uz * (win.width / 2),
      );
    }
  }

  const rooms = project.building.rooms.filter(r => !floorId || r.floorId === floorId);
  const roomIds = new Set(rooms.map(r => r.id));
  for (const room of rooms) {
    const poly = roomPolygon(project, room);
    if (!poly.length) continue;
    const xs = poly.map(p => p.x);
    const zs = poly.map(p => p.z);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    pair(0, 'TEXT');
    pair(8, 'A-ROOM-TXT');
    pair(10, cx.toFixed(4));
    pair(20, (-cz).toFixed(4));
    pair(30, '0.0');
    pair(40, '0.28');
    pair(1, sanitizeText(`${room.name} (${polygonArea(poly).toFixed(1)} m2)`));
  }

  for (const obj of project.interior.objects.filter(o => roomIds.has(o.roomId))) {
    const sx = ((obj.size?.x ?? 1) * obj.scale.x) / 2;
    const sz = ((obj.size?.z ?? 1) * obj.scale.z) / 2;
    const c = Math.cos(obj.rotation.y);
    const s = Math.sin(obj.rotation.y);
    const corners = [
      [-sx, -sz],
      [sx, -sz],
      [sx, sz],
      [-sx, sz],
    ].map(([lx, lz]) => ({
      x: obj.position.x + lx * c + lz * s,
      z: obj.position.z - lx * s + lz * c,
    }));
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      dxfLine('A-FURN', a.x, a.z, b.x, b.z);
    }
  }

  pair(0, 'ENDSEC');
  pair(0, 'EOF');
  return lines.join('\r\n') + '\r\n';
}
