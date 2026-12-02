import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseProject } from './validation.ts';
import { planDxf } from './dxf.ts';

test('planDxf generates valid ASCII R12 DXF with architectural layers in meters', () => {
  const raw = readFileSync(new URL('../../examples/modern-house.mopple', import.meta.url), 'utf8');
  const project = parseProject(raw);
  const dxf = planDxf(project, project.building.floors[0].id);

  assert.ok(dxf.startsWith('0\r\nSECTION\r\n2\r\nHEADER\r\n'));
  assert.ok(dxf.trimEnd().endsWith('0\r\nEOF'));
  assert.ok(dxf.includes('$INSUNITS\r\n70\r\n6\r\n'));
  for (const layer of ['A-WALL', 'A-DOOR', 'A-WIND', 'A-FURN', 'A-ROOM-TXT']) {
   assert.ok(dxf.includes(`8\r\n${layer}\r\n`), `Missing DXF layer ${layer}`);
  }
  assert.ok(dxf.includes('Living and dining'));
});
