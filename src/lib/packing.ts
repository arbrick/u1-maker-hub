/**
 * Places several models on one U1 plate. Shared by the browser preview and the server, so the
 * layout people see is the layout that gets sliced.
 */

/** The U1 printable area in bed coordinates, and its height, in mm. */
export const U1_BED = { minX: 0.5, minY: 1, maxX: 270.5, maxY: 271, height: 270 };

/** Kept free for the prime tower: wipe_tower_x/y 15/220, 35 mm wide plus a 5 mm brim, with margin. */
export const TOWER_ZONE = { minX: 0, minY: 205, maxX: 65, maxY: 271 };

const MARGIN = 5;
const GAP = 6;

/** Width (X), depth (Y) and height after a uniform scale and a rotation around the vertical axis. */
export function footprint(bbox: number[], scale: number, rotation: number): [number, number, number] {
  const w = (bbox[3] - bbox[0]) * scale;
  const d = (bbox[4] - bbox[1]) * scale;
  const a = (rotation * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
  return [w * c + d * s, w * s + d * c, (bbox[5] - bbox[2]) * scale];
}

export type Placement = { x: number; y: number } | null;

/**
 * Shelf packing, front to back: rows of models from the front-left corner, deepest first, skipping
 * the prime tower corner unless `tower` is false (a single-colour plate has no tower). Footprints
 * marked `first` are placed before the others. Returns each footprint's centre on the bed, or null
 * when it does not fit.
 */
export function packPlate(sizes: { w: number; d: number; first?: boolean }[], tower = true): Placement[] {
  const left = U1_BED.minX + MARGIN;
  const right = U1_BED.maxX - MARGIN;
  const back = U1_BED.maxY - MARGIN;
  const order = sizes
    .map((_, i) => i)
    .sort((a, b) => Number(Boolean(sizes[b].first)) - Number(Boolean(sizes[a].first)) || sizes[b].d - sizes[a].d || sizes[b].w - sizes[a].w || a - b);
  const result: Placement[] = sizes.map(() => null);
  let rowY = U1_BED.minY + MARGIN;
  let rowDepth = 0;
  let cursor = left;

  const clearOfTower = (x: number, y: number, w: number, d: number) =>
    !tower || x + w <= TOWER_ZONE.minX || x >= TOWER_ZONE.maxX || y + d <= TOWER_ZONE.minY || y >= TOWER_ZONE.maxY ? x : Math.max(x, TOWER_ZONE.maxX + GAP);

  for (const i of order) {
    const { w, d } = sizes[i];
    if (w > right - left || d > back - (U1_BED.minY + MARGIN)) continue;
    let x = clearOfTower(cursor, rowY, w, d);
    if (x + w > right) {
      rowY += rowDepth + GAP;
      rowDepth = 0;
      x = clearOfTower(left, rowY, w, d);
    }
    if (rowY + d > back || x + w > right) continue;
    result[i] = { x: x + w / 2, y: rowY + d / 2 };
    cursor = x + w + GAP;
    rowDepth = Math.max(rowDepth, d);
  }
  return centreGroup(sizes, result, tower);
}

/** Whether a footprint centred at (x, y) stays clear of the prime tower corner. */
function clearOfTowerZone(x: number, y: number, w: number, d: number) {
  return x + w / 2 <= TOWER_ZONE.minX || x - w / 2 >= TOWER_ZONE.maxX || y + d / 2 <= TOWER_ZONE.minY || y - d / 2 >= TOWER_ZONE.maxY;
}

/**
 * Moves the packed models together towards the centre of the bed: the middle of the bed is where
 * the U1 levels and prints best. The group moves as far as it can without entering the prime tower
 * corner, keeping the gaps the packing left between models.
 */
function centreGroup(sizes: { w: number; d: number }[], places: Placement[], tower: boolean): Placement[] {
  const placed = places.map((p, i) => (p ? { ...p, ...sizes[i] } : null)).filter((p) => p !== null);
  if (!placed.length) return places;
  const minX = Math.min(...placed.map((p) => p.x - p.w / 2));
  const maxX = Math.max(...placed.map((p) => p.x + p.w / 2));
  const minY = Math.min(...placed.map((p) => p.y - p.d / 2));
  const maxY = Math.max(...placed.map((p) => p.y + p.d / 2));
  const dx = (U1_BED.minX + U1_BED.maxX) / 2 - (minX + maxX) / 2;
  const dy = (U1_BED.minY + U1_BED.maxY) / 2 - (minY + maxY) / 2;
  // Packing starts in the front-left corner, so the group only ever moves back and right, inside the bed.
  // X and Y are searched separately: moving back can be blocked by the tower while moving right is not.
  const STEPS = 20;
  let best = { sx: 0, sy: 0, miss: Infinity };
  for (let i = 0; i <= STEPS; i++) {
    for (let j = 0; j <= STEPS; j++) {
      const [sx, sy] = [(dx * i) / STEPS, (dy * j) / STEPS];
      const miss = (dx - sx) ** 2 + (dy - sy) ** 2;
      if (miss >= best.miss) continue;
      if (!tower || placed.every((p) => clearOfTowerZone(p.x + sx, p.y + sy, p.w, p.d))) best = { sx, sy, miss };
    }
  }
  return places.map((p) => (p ? { x: p.x + best.sx, y: p.y + best.sy } : null));
}

/** Whether a model prints with more than one toolhead, and so may need the prime tower. */
export function multiTool(filamentToTool: number[]): boolean {
  return new Set(filamentToTool).size > 1;
}

export type BedPlacement = { bed: number; x: number; y: number } | null;

/** More plates than this means something is wrong; stop rather than loop. */
export const MAX_BEDS = 20;

/**
 * Spreads footprints over as many U1 plates as needed, numbered from 1. Footprints of different
 * `group`s (the models of the plate list) never share a U1 plate unless pinned there: each model
 * gets its own plates, and only its copies are packed together. A footprint with `bed` set is pinned
 * to that plate and moves on to the next plate if it does not fit. Plates left empty are dropped,
 * so the result is always numbered 1..n. Null means the footprint is bigger than the bed.
 * `tower: false` marks a single-colour footprint: a plate keeps the prime tower corner free only when
 * one of its footprints prints with several toolheads, so a big single-colour model can use it.
 */
export function packBeds(sizes: { w: number; d: number; bed?: number; group?: number; tower?: boolean }[]): BedPlacement[] {
  const result: BedPlacement[] = sizes.map(() => null);
  const pin = sizes.map((s) => (s.bed && s.bed > 0 ? Math.min(MAX_BEDS, Math.round(s.bed)) : 0));
  const tower = (items: number[]) => items.some((i) => sizes[i].tower !== false);
  const fits = sizes.map((s, i) => packPlate([s], tower([i]))[0] !== null);
  const used = (bed: number) => result.some((p) => p?.bed === bed);
  /** Places `items` from `firstBed` on; returns the last plate used. Groups skip plates already taken. */
  const place = (items: number[], firstBed: number, pinned: boolean) => {
    let remaining = items;
    let last = firstBed - 1;
    for (let bed = firstBed; remaining.length && bed <= MAX_BEDS; bed++) {
      if (!pinned && used(bed)) continue;
      const candidates = pinned ? remaining.filter((i) => pin[i] <= bed) : remaining;
      if (!candidates.length) continue;
      const places = packPlate(
        candidates.map((i) => sizes[i]),
        tower(candidates),
      );
      candidates.forEach((i, k) => {
        const p = places[k];
        if (p) {
          result[i] = { bed, ...p };
          last = bed;
        }
      });
      remaining = remaining.filter((i) => !result[i]);
    }
    return last;
  };
  // Pinned footprints first, on the plates chosen for them; then each group on the next free plates, in list order.
  place(sizes.map((_, i) => i).filter((i) => fits[i] && pin[i] > 0), 1, true);
  const groups = [...new Set(sizes.map((s) => s.group ?? 0))];
  let next = 1;
  for (const g of groups) {
    const items = sizes.map((_, i) => i).filter((i) => fits[i] && pin[i] === 0 && (sizes[i].group ?? 0) === g);
    if (items.length) next = place(items, next, false) + 1;
  }
  // Renumber the plates actually used, in order.
  const beds = [...new Set(result.filter((p) => p).map((p) => p!.bed))].sort((a, b) => a - b);
  return result.map((p) => (p ? { ...p, bed: beds.indexOf(p.bed) + 1 } : null));
}
