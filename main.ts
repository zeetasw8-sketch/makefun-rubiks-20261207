// Rubik's Cube solver written for this entry.
//
// Method: Kociemba-style two-phase search. Phase 1 orients every cubie and
// puts the four slice edges into the slice. Phase 2 permutes the cube using
// only moves that preserve that state. Coordinate move tables and pruning
// tables are generated at startup from the cubie model below, then each cube
// is searched under a fixed node budget so two runs write identical bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

const FACES = 'URFDLB';
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Basic quarter turns in cubie form, faces U R F D L B.
const BASIC: Cubie[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function identity(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function clone(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function multiply(c: Cubie, m: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    cp[i] = c.cp[m.cp[i]];
    co[i] = (c.co[m.cp[i]] + m.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = c.ep[m.ep[i]];
    eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2;
  }
  return { cp, co, ep, eo };
}
function applyMove(c: Cubie, move: number): Cubie {
  let out = c;
  const face = BASIC[Math.floor(move / 3)];
  for (let i = 0; i <= move % 3; i++) out = multiply(out, face);
  return out;
}
function parseCube(text: string): Cubie {
  const s = text.trim();
  const cube = identity();
  for (let i = 0; i < 8; i++) {
    const colors = CORNER_FACELET[i].map((p) => s[p]);
    const id = CORNER_COLOR.findIndex((name) => [...name].sort().join('') === [...colors].sort().join(''));
    cube.cp[i] = id;
    cube.co[i] = colors.findIndex((color) => color === 'U' || color === 'D');
  }
  for (let i = 0; i < 12; i++) {
    const colors = EDGE_FACELET[i].map((p) => s[p]);
    const id = EDGE_COLOR.findIndex((name) => [...name].sort().join('') === [...colors].sort().join(''));
    cube.ep[i] = id;
    const primary = EDGE_COLOR[id][0];
    cube.eo[i] = colors[0] === primary ? 0 : 1;
  }
  return cube;
}
function solved(c: Cubie): boolean {
  return c.cp.every((v, i) => v === i && c.co[i] === 0) &&
    c.ep.every((v, i) => v === i && c.eo[i] === 0);
}

// Coordinates.
function twistOf(c: Cubie): number {
  let n = 0;
  for (let i = 0; i < 7; i++) n = n * 3 + c.co[i];
  return n;
}
function flipOf(c: Cubie): number {
  let n = 0;
  for (let i = 0; i < 11; i++) n = n * 2 + c.eo[i];
  return n;
}
const CHOOSE: number[][] = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) {
  CHOOSE[n][0] = CHOOSE[n][n] = 1;
  for (let k = 1; k < n; k++) CHOOSE[n][k] = CHOOSE[n - 1][k - 1] + CHOOSE[n - 1][k];
}
function sliceOf(c: Cubie): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  let rank = 0;
  for (let i = 0; i < 4; i++) rank += CHOOSE[pos[i]][i + 1];
  return rank;
}
function permRank(p: number[]): number {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank = rank * (p.length - i) + smaller;
  }
  return rank;
}
function permUnrank(rank: number, n: number, offset = 0): number[] {
  const items = Array.from({ length: n }, (_, i) => i + offset);
  const out: number[] = [];
  for (let i = n; i >= 1; i--) {
    let fact = 1;
    for (let k = 2; k < i; k++) fact *= k;
    const idx = Math.floor(rank / fact);
    rank %= fact;
    out.push(items.splice(idx, 1)[0]);
  }
  return out;
}
function cornerPermOf(c: Cubie): number { return permRank(c.cp); }
function udEdgePermOf(c: Cubie): number { return permRank(c.ep.slice(0, 8)); }
function slicePermOf(c: Cubie): number {
  return permRank(c.ep.slice(8).map((v) => v - 8));
}

function representative(kind: string, coord: number): Cubie {
  const c = identity();
  if (kind === 'twist') {
    let sum = 0;
    for (let i = 6; i >= 0; i--) {
      c.co[i] = coord % 3;
      sum += c.co[i];
      coord = Math.floor(coord / 3);
    }
    c.co[7] = (3 - (sum % 3)) % 3;
  } else if (kind === 'flip') {
    let sum = 0;
    for (let i = 10; i >= 0; i--) {
      c.eo[i] = coord % 2;
      sum += c.eo[i];
      coord = Math.floor(coord / 2);
    }
    c.eo[11] = sum % 2;
  } else if (kind === 'slice') {
    const pos: number[] = [];
    let rest = coord;
    for (let k = 4; k >= 1; k--) {
      let p = k - 1;
      while (CHOOSE[p + 1][k] <= rest) p++;
      pos.unshift(p);
      rest -= CHOOSE[p][k];
    }
    const sliceEdges = [8, 9, 10, 11];
    const udEdges = [0, 1, 2, 3, 4, 5, 6, 7];
    for (let i = 0; i < 12; i++) {
      c.ep[i] = pos.includes(i) ? sliceEdges.shift()! : udEdges.shift()!;
    }
  } else if (kind === 'corner') {
    c.cp = permUnrank(coord, 8);
  } else if (kind === 'udedge') {
    c.ep = [...permUnrank(coord, 8), 8, 9, 10, 11];
  } else if (kind === 'sliceperm') {
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7, ...permUnrank(coord, 4, 8)];
  }
  return c;
}
const COORDS: Record<string, { size: number; of: (c: Cubie) => number }> = {
  twist: { size: 2187, of: twistOf },
  flip: { size: 2048, of: flipOf },
  slice: { size: 495, of: sliceOf },
  corner: { size: 40320, of: cornerPermOf },
  udedge: { size: 40320, of: udEdgePermOf },
  sliceperm: { size: 24, of: slicePermOf },
};
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const PHASE2_MOVES = [0, 1, 2, 3 * 3, 3 * 3 + 1, 3 * 3 + 2, 3 + 1, 2 * 3 + 1, 4 * 3 + 1, 5 * 3 + 1];
function moveTable(kind: string, moves: number[]): Int32Array {
  const spec = COORDS[kind];
  const table = new Int32Array(spec.size * moves.length);
  for (let coord = 0; coord < spec.size; coord++) {
    const rep = representative(kind, coord);
    moves.forEach((move, i) => {
      table[coord * moves.length + i] = spec.of(applyMove(rep, move));
    });
  }
  return table;
}
const twistMove = moveTable('twist', ALL_MOVES);
const flipMove = moveTable('flip', ALL_MOVES);
const sliceMove = moveTable('slice', ALL_MOVES);
const cornerMove = moveTable('corner', PHASE2_MOVES);
const udEdgeMove = moveTable('udedge', PHASE2_MOVES);
const slicePermMove = moveTable('sliceperm', PHASE2_MOVES);
const SLICE_GOAL = sliceOf(identity());

function pruningTable(
  sizeA: number,
  sizeB: number,
  tableA: Int32Array,
  tableB: Int32Array,
  moves: number[],
  goalA: number,
  goalB: number,
): Int16Array {
  const dist = new Int16Array(sizeA * sizeB).fill(-1);
  const queue = [goalA * sizeB + goalB];
  dist[queue[0]] = 0;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const a = Math.floor(cur / sizeB);
    const b = cur % sizeB;
    const d = dist[cur];
    for (let i = 0; i < moves.length; i++) {
      const na = tableA[a * moves.length + i];
      const nb = tableB[b * moves.length + i];
      const next = na * sizeB + nb;
      if (dist[next] < 0) {
        dist[next] = d + 1;
        queue.push(next);
      }
    }
  }
  return dist;
}
const pruneTwistSlice = pruningTable(2187, 495, twistMove, sliceMove, ALL_MOVES, 0, SLICE_GOAL);
const pruneFlipSlice = pruningTable(2048, 495, flipMove, sliceMove, ALL_MOVES, 0, SLICE_GOAL);
const pruneCornerSlice = pruningTable(40320, 24, cornerMove, slicePermMove, PHASE2_MOVES, 0, 0);
const pruneUdSlice = pruningTable(40320, 24, udEdgeMove, slicePermMove, PHASE2_MOVES, 0, 0);

function phase1Heuristic(twist: number, flip: number, slice: number): number {
  return Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice]);
}
function phase2Heuristic(corner: number, ud: number, sp: number): number {
  return Math.max(pruneCornerSlice[corner * 24 + sp], pruneUdSlice[ud * 24 + sp]);
}
function allowed(move: number, prevFace: number): boolean {
  const face = Math.floor(move / 3);
  if (face === prevFace) return false;
  // Opposite faces commute; keep one order to cut duplicate branches.
  if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) return false;
  return true;
}

let nodes = 0;
const NODE_LIMIT = 30_000_000;

function solvePhase2(cube: Cubie, maxDepth: number): number[] | null {
  const start = [cornerPermOf(cube), udEdgePermOf(cube), slicePermOf(cube)];
  if (phase2Heuristic(start[0], start[1], start[2]) > maxDepth) return null;
  const path: number[] = [];
  function dfs(corner: number, ud: number, sp: number, depth: number, prevFace: number): boolean {
    if (++nodes > NODE_LIMIT) return false;
    const h = phase2Heuristic(corner, ud, sp);
    if (h === 0) return true;
    if (depth + h > maxDepth) return false;
    for (let i = 0; i < PHASE2_MOVES.length; i++) {
      const move = PHASE2_MOVES[i];
      if (!allowed(move, prevFace)) continue;
      path.push(move);
      if (dfs(
        cornerMove[corner * PHASE2_MOVES.length + i],
        udEdgeMove[ud * PHASE2_MOVES.length + i],
        slicePermMove[sp * PHASE2_MOVES.length + i],
        depth + 1,
        Math.floor(move / 3),
      )) return true;
      path.pop();
      if (nodes > NODE_LIMIT) return false;
    }
    return false;
  }
  for (let bound = phase2Heuristic(start[0], start[1], start[2]); bound <= maxDepth; bound++) {
    path.length = 0;
    if (dfs(start[0], start[1], start[2], 0, -1)) return path.slice();
    if (nodes > NODE_LIMIT) return null;
  }
  return null;
}

function solveCube(startCube: Cubie): number[] {
  if (solved(startCube)) return [];
  nodes = 0;
  let best: number[] | null = null;
  const startTwist = twistOf(startCube);
  const startFlip = flipOf(startCube);
  const startSlice = sliceOf(startCube);
  const path: number[] = [];

  function dfsPhase1(
    twist: number,
    flip: number,
    slice: number,
    depth: number,
    phase1Depth: number,
    prevFace: number,
  ): void {
    if (++nodes > NODE_LIMIT) return;
    const h = phase1Heuristic(twist, flip, slice);
    if (depth + h > phase1Depth) return;
    if (depth === phase1Depth) {
      if (twist !== 0 || flip !== 0 || slice !== SLICE_GOAL) return;
      let cube = clone(startCube);
      for (const move of path) cube = applyMove(cube, move);
      const h2 = phase2Heuristic(cornerPermOf(cube), udEdgePermOf(cube), slicePermOf(cube));
      const limit = Math.min(18, (best ? best.length - 1 : 22) - depth);
      if (h2 > limit) return;
      const rest = solvePhase2(cube, limit);
      if (rest && (!best || depth + rest.length < best.length)) {
        best = [...path, ...rest];
      }
      return;
    }
    for (let move = 0; move < 18; move++) {
      if (!allowed(move, prevFace)) continue;
      path.push(move);
      dfsPhase1(
        twistMove[twist * 18 + move],
        flipMove[flip * 18 + move],
        sliceMove[slice * 18 + move],
        depth + 1,
        phase1Depth,
        Math.floor(move / 3),
      );
      path.pop();
      if (nodes > NODE_LIMIT) return;
    }
  }

  const firstDepth = phase1Heuristic(startTwist, startFlip, startSlice);
  for (let depth = firstDepth; depth <= 12 && nodes <= NODE_LIMIT; depth++) {
    if (best && depth >= best.length) break;
    path.length = 0;
    dfsPhase1(startTwist, startFlip, startSlice, 0, depth, -1);
  }
  if (!best) throw new Error('no solution found within node budget');
  return best;
}
function moveName(move: number): string {
  return FACES[Math.floor(move / 3)] + ['', '2', "'"][move % 3];
}

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(inputDir).sort()) {
  const cube = parseCube(readFileSync(join(inputDir, id, 'cube.txt'), 'utf8'));
  const solution = solveCube(cube);
  let check = clone(cube);
  for (const move of solution) check = applyMove(check, move);
  if (!solved(check)) throw new Error(`internal check failed for ${id}`);
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
}
