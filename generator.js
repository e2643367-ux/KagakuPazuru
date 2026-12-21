import { analyze, categories, edge, graph, hasStereo, readSmiles, structureId } from './molecular-engine.js';
import { nameMolecule } from './naming.js';

const acyclic = ['alkane', 'alkene', 'alkyne', 'diene', 'polyene', 'polyyne', 'enyne'];
const aromatics = ['aromatic', 'pah', 'complex'];
const kinds = Object.keys(categories);
const minimum = {
  alkane: 1, alkene: 2, alkyne: 2, diene: 4, polyene: 6, polyyne: 4, enyne: 4,
  cycloalkane: 3, cycloalkene: 4, cycloalkyne: 8, aromatic: 6, pah: 10, polycyclic: 7, complex: 8,
};

const presets = {
  basic: { minCarbon: 2, maxCarbon: 6, maxBranches: 1, maxDouble: 1, maxTriple: 1, maxRings: 1,
    stereo: false, aromaticPercent: 10, kinds: ['alkane', 'alkene', 'alkyne', 'cycloalkane', 'aromatic'] },
  intermediate: { minCarbon: 3, maxCarbon: 10, maxBranches: 3, maxDouble: 2, maxTriple: 1, maxRings: 1,
    stereo: true, aromaticPercent: 16, kinds: ['alkane', 'alkene', 'alkyne', 'diene', 'enyne', 'cycloalkane', 'cycloalkene', 'aromatic', 'complex'] },
  advanced: { minCarbon: 4, maxCarbon: 15, maxBranches: 5, maxDouble: 4, maxTriple: 2, maxRings: 2,
    stereo: true, aromaticPercent: 28, kinds },
  extension: { minCarbon: 4, maxCarbon: 24, maxBranches: 8, maxDouble: 8, maxTriple: 8, maxRings: 4,
    stereo: true, aromaticPercent: 30, kinds },
};
export const levels = { basic: '初級', intermediate: '中級', advanced: '上級', extension: '発展' };
export const defaults = (level = 'basic') => {
  const { kinds: enabled, ...settings } = presets[level] ?? presets.basic;
  return {
    ...settings, minRing: 3, maxRing: 14, attempts: 180, avoidDays: 7, aliases: true,
    weights: Object.fromEntries(kinds.map(kind => [kind, enabled.includes(kind) ? 1 : 0])),
  };
};

export const settingFields = {
  minCarbon: ['炭素数の下限', 1, 24], maxCarbon: ['炭素数の上限', 1, 24],
  maxBranches: ['分岐点の上限', 0, 24], maxDouble: ['非芳香族二重結合の上限', 0, 24],
  maxTriple: ['三重結合の上限', 0, 16], minRing: ['環の員数の下限', 3, 24],
  maxRing: ['環の員数の上限', 3, 24], maxRings: ['独立閉路数の上限', 0, 12],
  aromaticPercent: ['芳香族を出題する割合（%）', 0, 100], avoidDays: ['重複を避ける日数', 0, 365],
  attempts: ['1問あたりの試行回数上限', 1, 500],
};

export function settingsFor(level, saved = {}) {
  const fallback = defaults(level);
  const integer = (value, def, min, max) => Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : def;
  const settings = { ...fallback };
  for (const [key, [, min, max]] of Object.entries(settingFields)) {
    settings[key] = integer(saved[key], fallback[key], min, max);
  }
  for (const key of ['stereo', 'aliases']) if (typeof saved[key] === 'boolean') settings[key] = saved[key];
  for (const kind of kinds) settings.weights[kind] = integer(saved.weights?.[kind], fallback.weights[kind], 0, 100);
  return settings;
}

export function randomSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const integer = (random, min, max) => min + Math.floor(random() * (max - min + 1));
const pick = (random, values) => values[integer(random, 0, values.length - 1)];

function builder() {
  const atoms = [];
  const bonds = [];
  const degree = [];
  const bondSum = [];
  function atom() {
    const id = atoms.length;
    atoms.push({ id, element: 'C' });
    degree.push(0);
    bondSum.push(0);
    return id;
  }
  function connect(from, to, order = 1) {
    bonds.push({ from, to, order });
    degree[from]++;
    degree[to]++;
    bondSum[from] += order;
    bondSum[to] += order;
  }
  function extend(from, length) {
    const ids = [];
    for (let i = 0; i < length; i++) {
      const id = atom();
      if (from !== null) connect(from, id);
      ids.push(id);
      from = id;
    }
    return ids;
  }
  function ring(size, first = null) {
    const ids = first === null ? extend(null, size) : [first, ...extend(first, size - 1)];
    connect(ids.at(-1), ids[0]);
    return ids;
  }
  function increase(index, order) {
    const bond = bonds[index];
    const delta = order - bond.order;
    bond.order = order;
    bondSum[bond.from] += delta;
    bondSum[bond.to] += delta;
  }
  return { structure: { atoms, bonds }, atoms, bonds, degree, bondSum, atom, connect, extend, ring, increase };
}

function appendBranches(build, ids, target, random) {
  let available = ids.filter(id => build.bondSum[id] < 4);
  while (build.atoms.length < target && available.length) {
    const id = pick(random, available);
    const size = integer(random, 1, Math.min(3, target - build.atoms.length));
    build.extend(id, size);
    available = available.filter(point => build.bondSum[point] < 4);
  }
}

function chain(build, kind, carbons, settings, random) {
  const branch = Math.min(settings.maxBranches, Math.max(0, carbons - minimum[kind]), carbons >= 4 ? 2 : 0);
  const main = carbons - integer(random, 0, branch);
  const ids = build.extend(null, main);
  const count = {
    alkane: [], alkene: [2], alkyne: [3], diene: [2, 2], polyene: [2, 2, 2], polyyne: [3, 3], enyne: [3, 2],
  }[kind].slice();
  if (kind === 'polyene' || kind === 'polyyne' || kind === 'enyne') {
    const order = kind === 'polyyne' ? 3 : 2;
    const limit = order === 3 ? settings.maxTriple : settings.maxDouble;
    const extra = Math.min(limit - count.filter(value => value === order).length,
      Math.floor(main / 2) - count.length, 3);
    for (let i = 0, n = extra > 0 ? integer(random, 0, extra) : 0; i < n; i++) count.push(order);
  }
  // Pick distinct, non-neighboring bonds to produce ordinary conjugated or isolated systems.
  const offsets = Array.from({ length: main - count.length }, (_, i) => i);
  const picks = count.map(() => offsets.splice(integer(random, 0, offsets.length - 1), 1)[0]).sort((a, b) => a - b);
  for (const [i, offset] of picks.entries()) build.increase(offset + i, count[i]);
  appendBranches(build, ids.slice(1, -1), carbons, random);
}

function monocycle(build, kind, carbons, settings, random) {
  const min = Math.max(settings.minRing, minimum[kind]);
  const max = Math.min(settings.maxRing, carbons);
  if (min > max) return;
  const size = settings.maxBranches ? integer(random, Math.max(min, Math.min(max, carbons - 4)), max) : carbons;
  if (size > max) return;
  const ring = build.ring(size);
  if (kind !== 'cycloalkane') build.increase(integer(random, 0, size - 1), kind === 'cycloalkene' ? 2 : 3);
  appendBranches(build, ring, carbons, random);
}

function aromatic(build, kind, carbons, settings, random) {
  const base = build.ring(6);
  for (let i = 0; i < 6; i += 2) build.increase(i, 2);
  if (kind === 'pah') {
    let path = base;
    while (build.atoms.length + 4 <= carbons && build.atoms.length / 4 - 0.5 < settings.maxRings) {
      const usable = path.map((id, i) => [id, path[(i + 1) % 6]]).filter(([a, b]) =>
        build.bondSum[a] === 3 && build.bondSum[b] === 3 &&
        build.bonds.some(bond => edge(bond.from, bond.to) === edge(a, b) && bond.order === 2));
      if (!usable.length) break;
      const [from, to] = pick(random, usable);
      const offset = build.bonds.length;
      const extra = build.extend(from, 4);
      build.connect(extra.at(-1), to);
      build.increase(offset + 1, 2);
      build.increase(offset + 3, 2);
      path = [from, ...extra, to];
    }
  } else if (kind === 'complex') {
    const anchor = pick(random, base);
    if (carbons >= 12 && settings.maxRings >= 2 && random() < 0.55) {
      const offset = build.bonds.length;
      const ring = build.ring(6);
      for (let i = 0; i < 6; i += 2) build.increase(offset + i, 2);
      build.connect(anchor, ring[0]);
    } else {
      const offset = build.bonds.length;
      build.extend(anchor, 2);
      build.increase(offset + 1, 2);
    }
  }
  appendBranches(build, build.atoms.map(({ id }) => id).filter(id => build.bondSum[id] === 3), carbons, random);
}

function bicyclicCore(build, carbons, random) {
  const kind = integer(random, 0, 3);
  if (kind === 0) {
    // Two rings meeting at one atom.
    const first = integer(random, 4, Math.min(8, carbons - 3));
    const ring = build.ring(first);
    build.ring(carbons - first + 1, ring[0]);
    return;
  }
  if (kind === 3 && carbons >= 8) {
    const size = integer(random, 4, Math.min(9, carbons - 4));
    const first = build.ring(size);
    const second = build.ring(carbons - size);
    build.connect(pick(random, first), pick(random, second));
    return;
  }
  // Three paths between two bridgeheads. A path of length one yields fused rings.
  const available = carbons - 2;
  const short = kind === 1 ? 0 : integer(random, 1, Math.min(3, available - 4));
  const middle = integer(random, 2, Math.floor((available - short) / 2));
  const start = build.atom();
  const end = build.atom();
  for (const length of [short, middle, available - short - middle]) {
    const path = build.extend(start, length);
    build.connect(path.at(-1) ?? start, end);
  }
}

function stereoisomer(kind, carbons, random) {
  if (kind === 'alkene' && carbons >= 4) {
    const left = integer(random, 1, carbons - 3);
    const right = carbons - 2 - left;
    return readSmiles('C'.repeat(left) + '/C=C' + pick(random, ['/', '\\']) + 'C'.repeat(right));
  }
  if (kind === 'alkane' && carbons >= 7) {
    const extra = carbons - 4;
    const left = integer(random, 2, extra);
    return readSmiles('C'.repeat(left) + pick(random, ['[C@H]', '[C@@H]']) + '(C)' + 'C'.repeat(carbons - 2 - left));
  }
  if (kind === 'cycloalkane' && carbons === 8) {
    return readSmiles(pick(random, ['C[C@H]1CCCC[C@H]1C', 'C[C@H]1CCCC[C@@H]1C', 'C[C@@H]1CCCC[C@H]1C']));
  }
  return null;
}

function polycycle(build, carbons, settings, random) {
  const extraRings = integer(random, 0, Math.min(Math.floor((carbons - 7) / 3), Math.max(0, settings.maxRings - 2)));
  bicyclicCore(build, carbons - 3 * extraRings, random);
  for (let i = 0; i < extraRings; i++) {
    const anchor = pick(random, build.atoms.filter(({ id }) => build.bondSum[id] < 4)).id;
    if (build.bondSum[anchor] <= 2 && random() < 0.5) {
      build.ring(4, anchor);
    } else {
      const ring = build.ring(3);
      build.connect(anchor, ring[0]);
    }
  }
}

export function candidateStructure(kind, settings, random) {
  const min = Math.max(settings.minCarbon, minimum[kind]);
  if (min > settings.maxCarbon) return null;
  let carbons = integer(random, min, settings.maxCarbon);
  if (settings.stereo && random() < 0.26) {
    const candidate = stereoisomer(kind, carbons, random);
    if (candidate && hasStereo(candidate)) return candidate;
  }
  const build = builder();
  if (acyclic.includes(kind)) {
    chain(build, kind, carbons, settings, random);
  } else if (aromatics.includes(kind)) {
    // Bias towards compact structures, with occasional substituted variants.
    if (kind === 'aromatic' && settings.minCarbon <= 6) {
      carbons = integer(random, min, Math.min(settings.maxCarbon, 6 + Math.min(settings.maxBranches, 4) * 2));
    }
    aromatic(build, kind, carbons, settings, random);
  } else if (kind === 'polycyclic') {
    polycycle(build, carbons, settings, random);
  } else {
    monocycle(build, kind, carbons, settings, random);
  }
  return build.atoms.length === carbons ? build.structure : null;
}

export function viable(structure, result = analyze(structure)) {
  if (!result) return false;
  for (const { from, to, order } of structure.bonds) {
    const ring = result.ringBonds.get(edge(from, to));
    if (order === 3 && ring && ring < 8) return false;
    if (order === 2 && ring === 3) return false;
  }
  // Adjacent double bonds in small rings and adjacent to a tiny bridgehead
  // are excluded from the normal learning pool.
  for (const { neighbors } of result.nodes.values()) {
    const strained = [...neighbors.values()].filter(({ from, to, order }) =>
      order === 2 && (result.ringBonds.get(edge(from, to)) ?? Infinity) < 8);
    if (strained.length > 1) return false;
  }
  return true;
}

export function inRange(structure, result, settings) {
  return structure.atoms.length >= settings.minCarbon && structure.atoms.length <= settings.maxCarbon &&
    result.branches <= settings.maxBranches && result.ringsCount <= settings.maxRings &&
    result.doubles.length <= settings.maxDouble && result.tripleBonds.length <= settings.maxTriple &&
    result.rings.every(({ ids }) => ids.length >= settings.minRing && ids.length <= settings.maxRing);
}

const constraints = {
  alkene: [1, 0, 0], alkyne: [0, 1, 0], diene: [2, 0, 0], polyene: [3, 0, 0],
  polyyne: [0, 2, 0], enyne: [1, 1, 0], cycloalkane: [0, 0, 1], cycloalkene: [1, 0, 1],
  cycloalkyne: [0, 1, 1], aromatic: [0, 0, 1], pah: [0, 0, 2], polycyclic: [0, 0, 2], complex: [0, 0, 1],
};

function eligible(settings) {
  return kinds.filter(kind => {
    const [double, triple, rings] = constraints[kind] ?? [0, 0, 0];
    return settings.weights[kind] && minimum[kind] <= settings.maxCarbon &&
      double <= settings.maxDouble && triple <= settings.maxTriple && rings <= settings.maxRings &&
      (rings === 0 || settings.minRing <= settings.maxRing) &&
      (!aromatics.includes(kind) || (settings.minRing <= 6 && settings.maxRing >= 6));
  });
}

function chooseKind(settings, pool, random) {
  const aromatic = pool.filter(kind => aromatics.includes(kind));
  const other = pool.filter(kind => !aromatics.includes(kind));
  const choices = !aromatic.length || !other.length ? pool : random() * 100 < settings.aromaticPercent ? aromatic : other;
  let index = random() * choices.reduce((sum, kind) => sum + settings.weights[kind], 0);
  return choices.find(kind => (index -= settings.weights[kind]) < 0) ?? choices.at(-1);
}

export const emptyStats = () => ({ attempts: 0, rejected: 0, duplicates: 0, named: 0, accepted: 0, elapsed: 0 });

export function createGenerator(settings, random = Math.random, history = {}, now = Date.now()) {
  const pool = eligible(settings);
  const active = new Set();
  const stats = emptyStats();
  const recent = Object.values(history).sort((a, b) => b.at - a.at);
  const previousKey = recent[0]?.key;

  function question(mode, keyFor) {
    const start = performance.now();
    let fallback = null;
    const expires = now - settings.avoidDays * 86_400_000;
    for (let i = 0; pool.length && i < settings.attempts; i++) {
      stats.attempts++;
      const kind = chooseKind(settings, pool, random);
      const structure = candidateStructure(kind, settings, random);
      const data = structure && analyze(structure);
      if (!data || !viable(structure, data) || !data.classification.has(kind) || !inRange(structure, data, settings)) {
        stats.rejected++;
        continue;
      }
      const id = structureId(structure, settings.stereo);
      const key = keyFor(data, id);
      if (active.has(key) || key === previousKey) {
        stats.duplicates++;
        continue;
      }
      const names = nameMolecule(structure);
      if ((mode === 'build' || mode === 'naming') && !names) {
        stats.rejected++;
        continue;
      }
      const value = { structure, id, key, kind, names, formula: data.formula, dbe: data.dbe,
        categories: [...data.classification] };
      if (history[key]?.at > expires && settings.avoidDays) {
        stats.duplicates++;
        if (!fallback || history[key].at < history[fallback.key].at) fallback = value;
        continue;
      }
      return accept(value, start);
    }
    if (fallback) return accept(fallback, start);
    stats.elapsed += performance.now() - start;
    return null;
  }

  function accept(value, start) {
    active.add(value.key);
    if (value.names) stats.named++;
    stats.accepted++;
    stats.elapsed += performance.now() - start;
    return value;
  }

  // Recent failed structures can be reviewed ahead of the random pool when
  // their original mode and current limits still apply.
  const reviews = recent.filter(item => item.missed && item.structure).slice(0, 60);
  function review(mode, keyFor) {
    for (const item of reviews) {
      if (item.mode !== mode || !graph(item.structure) || !item.id || !item.categories?.some(kind => pool.includes(kind))) continue;
      const data = analyze(item.structure);
      if (!data || !inRange(item.structure, data, settings) || (!settings.stereo && hasStereo(item.structure))) continue;
      const id = structureId(item.structure, settings.stereo);
      const key = keyFor(data, id);
      if (active.has(key) || key === previousKey) continue;
      const names = nameMolecule(item.structure);
      if ((mode === 'build' || mode === 'naming') && !names) continue;
      return accept({ ...item, id, key, names, formula: data.formula, dbe: data.dbe, categories: [...data.classification] }, performance.now());
    }
    return null;
  }

  return {
    stats,
    next(mode, keyFor = (_, id) => mode + ':' + id) {
      return (random() < 0.2 && review(mode, keyFor)) || question(mode, keyFor);
    },
  };
}
