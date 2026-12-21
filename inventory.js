import { analyze, structureId } from './molecular-engine.js';
import { createGenerator, inRange, randomSource, viable } from './generator.js';

export const MAX_ENUMERATED_CARBONS = 5;
const pools = new Map([[1, [{ atoms: [{ id: 0, element: 'C' }], bonds: [] }]]]);

// Every connected graph admits a vertex whose removal leaves it connected.
// Grow from all smaller unique graphs, adding each allowed incident bond order.
export function enumerate(carbons) {
  if (!Number.isInteger(carbons) || carbons < 1 || carbons > MAX_ENUMERATED_CARBONS) return [];
  if (pools.has(carbons)) return pools.get(carbons);
  const next = new Map();
  for (const parent of enumerate(carbons - 1)) {
    const capacity = parent.atoms.map(({ id }) => 4 - analyze(parent).nodes.get(id).valence);
    const id = carbons - 1;
    const atoms = [...parent.atoms, { id, element: 'C' }];
    const extra = [];
    function add(index, remaining) {
      if (index === id || remaining === 0) {
        if (!extra.length) return;
        const structure = { atoms, bonds: [...parent.bonds, ...extra] };
        const key = structureId(structure);
        if (key && !next.has(key)) next.set(key, structure);
        return;
      }
      add(index + 1, remaining);
      for (let order = 1; order <= Math.min(capacity[index], remaining, 3); order++) {
        extra.push({ from: index, to: id, order });
        add(index + 1, remaining - order);
        extra.pop();
      }
    }
    add(0, 4);
  }
  const structures = [...next.values()];
  pools.set(carbons, structures);
  return structures;
}

export function poolFor(settings) {
  const groups = new Map();
  for (let n = settings.minCarbon; n <= Math.min(settings.maxCarbon, MAX_ENUMERATED_CARBONS); n++) {
    for (const structure of enumerate(n)) {
      const result = analyze(structure);
      if (!viable(structure, result) || !inRange(structure, result, settings) ||
          ![...result.classification].some(kind => settings.weights[kind])) continue;
      if (!groups.has(result.formula)) groups.set(result.formula, []);
      groups.get(result.formula).push(structure);
    }
  }
  return groups;
}

export function inventory(settings, mode, trials = 500, seed = 42) {
  const start = performance.now();
  const byCarbon = {};
  const byCategory = {};
  const seen = new Map();
  const totals = { attempts: 0, rejected: 0, duplicates: 0, named: 0, accepted: 0, elapsed: 0 };
  function found(structure) {
    const data = analyze(structure);
    const id = structureId(structure);
    if (seen.has(id)) {
      seen.set(id, seen.get(id) + 1);
      return;
    }
    seen.set(id, 1);
    byCarbon[structure.atoms.length] = (byCarbon[structure.atoms.length] ?? 0) + 1;
    for (const category of data.classification) byCategory[category] = (byCategory[category] ?? 0) + 1;
  }
  if (mode === 'exact') {
    for (const group of poolFor(settings).values()) for (const structure of group) found(structure);
  } else {
    const random = randomSource(seed);
    for (let trial = 0; trial < trials; trial += 20) {
      const generator = createGenerator(settings, random);
      for (let i = 0; i < Math.min(20, trials - trial); i++) {
        const question = generator.next('formula');
        if (question) found(question.structure);
      }
      for (const key of Object.keys(totals)) totals[key] += generator.stats[key];
    }
  }
  const frequencies = [...seen.values()];
  const singletons = frequencies.filter(count => count === 1).length;
  const doubletons = frequencies.filter(count => count === 2).length;
  const lowerEstimate = mode === 'exact' ? seen.size
    : Math.round(seen.size + singletons * (singletons - 1) / (2 * (doubletons + 1)));
  return { byCarbon, byCategory, unique: seen.size, lowerEstimate, trials, seed, totals, elapsed: performance.now() - start };
}
