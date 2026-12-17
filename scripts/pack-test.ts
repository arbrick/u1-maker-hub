// Checks packBeds: overflow onto new plates, pinning, renumbering, models too big for the bed and centring.
// Run: node --experimental-strip-types scripts/pack-test.ts
import assert from "node:assert/strict";
import { packBeds, TOWER_ZONE, U1_BED } from "../src/lib/packing.ts";

const big = { w: 130, d: 130 };
const small = { w: 40, d: 40 };

// Four 130 mm squares fit 2 per row; the prime tower corner takes room, so the rest overflows.
const overflow = packBeds([big, big, big, big, big]);
assert.ok(overflow.every((p) => p !== null));
assert.ok(Math.max(...overflow.map((p) => p!.bed)) >= 2, "five big parts need a second plate");

// A part pinned to plate 2 lands there even though plate 1 has room.
const pinned = packBeds([small, { ...small, bed: 2 }]);
assert.equal(pinned[0]!.bed, 1);
assert.equal(pinned[1]!.bed, 2);

// Only pinned to plate 3: plates are renumbered so nothing is left empty.
assert.equal(packBeds([{ ...small, bed: 3 }])[0]!.bed, 1);

// Too big for the bed: null, everything else still placed.
const tooBig = packBeds([{ w: 400, d: 50 }, small]);
assert.equal(tooBig[0], null);
assert.equal(tooBig[1]!.bed, 1);

// No overlaps between parts on the same plate.
const many = packBeds(Array.from({ length: 30 }, (_, i) => ({ w: 30 + (i % 5) * 10, d: 25 + (i % 3) * 15 })));
const sizes = Array.from({ length: 30 }, (_, i) => ({ w: 30 + (i % 5) * 10, d: 25 + (i % 3) * 15 }));
for (let a = 0; a < 30; a++)
  for (let b = a + 1; b < 30; b++) {
    const [p, q] = [many[a]!, many[b]!];
    if (p.bed !== q.bed) continue;
    const apart = Math.abs(p.x - q.x) >= (sizes[a].w + sizes[b].w) / 2 || Math.abs(p.y - q.y) >= (sizes[a].d + sizes[b].d) / 2;
    assert.ok(apart, `parts ${a} and ${b} overlap on plate ${p.bed}`);
  }

// Parts stay on the bed and out of the prime tower corner, after being moved towards the centre.
for (const [i, p] of many.entries()) {
  const { w, d } = sizes[i];
  assert.ok(p!.x - w / 2 >= U1_BED.minX && p!.x + w / 2 <= U1_BED.maxX && p!.y - d / 2 >= U1_BED.minY && p!.y + d / 2 <= U1_BED.maxY, `part ${i} is off the bed`);
  const inTower = p!.x - w / 2 < TOWER_ZONE.maxX && p!.y + d / 2 > TOWER_ZONE.minY;
  assert.ok(!inTower, `part ${i} is in the prime tower corner`);
}

// One part, or a small group, sits in the middle of the bed.
const centre = [(U1_BED.minX + U1_BED.maxX) / 2, (U1_BED.minY + U1_BED.maxY) / 2];
const one = packBeds([small])[0]!;
assert.ok(Math.abs(one.x - centre[0]) < 0.01 && Math.abs(one.y - centre[1]) < 0.01, `one part is not centred: ${one.x}, ${one.y}`);
const pair = packBeds([small, small]);
assert.ok(Math.abs((pair[0]!.x + pair[1]!.x) / 2 - centre[0]) < 0.01, "two parts are not centred together");

// Two wide parts stacked front to back (the Spa circuit plates): moving back would hit the tower
// corner, but the group must still move right to the middle.
const stacked = [{ w: 165, d: 70 }, { w: 148, d: 117.7 }];
const sp = packBeds(stacked);
const left = Math.min(...sp.map((p, i) => p!.x - stacked[i].w / 2));
const right = Math.max(...sp.map((p, i) => p!.x + stacked[i].w / 2));
assert.ok(Math.abs((left + right) / 2 - centre[0]) < 0.01, `stacked parts are not centred left to right: ${left}..${right}`);

// Different models never share a U1 plate, even when they would fit together; copies of one model do.
const separate = packBeds([{ ...small, group: 0 }, { ...small, group: 1 }, { ...small, group: 1 }, { ...small, group: 2 }]);
assert.deepEqual(separate.map((p) => p!.bed), [1, 2, 2, 3]);
// A model pinned to plate 1 keeps it; the next model takes the next free plate.
const pinnedFirst = packBeds([{ ...small, group: 0 }, { ...small, group: 1, bed: 1 }]);
assert.deepEqual(pinnedFirst.map((p) => p!.bed), [2, 1]);

// A big single-colour model (Gridfinity base, 210 × 212 mm) only fits by using the prime tower corner.
assert.equal(packBeds([{ w: 210, d: 212 }])[0], null, "with the tower corner kept free it does not fit");
const gridfinity = packBeds([{ w: 210, d: 212, tower: false }, { w: 210, d: 168, tower: false, group: 1 }]);
assert.deepEqual(gridfinity.map((p) => p?.bed), [1, 2]);
console.log("packBeds ok:", Math.max(...many.map((p) => p!.bed)), "plates for 30 parts");
