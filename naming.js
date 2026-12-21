import { analyze, edge } from './molecular-engine.js';

const stems = [
  '', 'meth', 'eth', 'prop', 'but', 'pent', 'hex', 'hept', 'oct', 'non', 'dec',
  'undec', 'dodec', 'tridec', 'tetradec', 'pentadec', 'hexadec', 'heptadec', 'octadec',
  'nonadec', 'icos', 'henicos', 'docos', 'tricos', 'tetracos',
];
const roots = [
  '', 'メ', 'エ', 'プロプ', 'ブタ', 'ペンタ', 'ヘキサ', 'ヘプタ', 'オクタ', 'ノナ', 'デカ',
  'ウンデカ', 'ドデカ', 'トリデカ', 'テトラデカ', 'ペンタデカ', 'ヘキサデカ', 'ヘプタデカ',
  'オクタデカ', 'ノナデカ', 'イコサ', 'ヘンイコサ', 'ドコサ', 'トリコサ', 'テトラコサ',
];
const multiplier = ['', '', 'di', 'tri', 'tetra', 'penta', 'hexa', 'hepta', 'octa'];
const japanese = ['', '', 'ジ', 'トリ', 'テトラ', 'ペンタ', 'ヘキサ', 'ヘプタ', 'オクタ'];
const jaAlkyl = ['', 'メチル', 'エチル', 'プロピル', 'ブチル', 'ペンチル', 'ヘキシル', 'ヘプチル', 'オクチル'];
const jaAlkane = ['', 'メタン', 'エタン', 'プロパン', 'ブタン', 'ペンタン', 'ヘキサン', 'ヘプタン', 'オクタン'];
const jaAlkene = ['', '', 'エテン', 'プロペン', 'ブテン', 'ペンテン', 'ヘキセン', 'ヘプテン', 'オクテン'];
const jaAlkyne = ['', '', 'エチン', 'プロピン', 'ブチン', 'ペンチン', 'ヘキシン', 'ヘプチン', 'オクチン'];
const sequence = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return (a[i] ?? -1) - (b[i] ?? -1);
  }
  return 0;
};
const sortLocants = values => values.sort((a, b) => a - b);

function alkane(length) {
  return jaAlkane[length] ?? roots[length] + 'ン';
}

function chainPaths(nodes) {
  const leaves = [...nodes].filter(([, node]) => node.neighbors.size <= 1).map(([id]) => id);
  const paths = [];
  for (const leaf of leaves) {
    function visit(id, parent, path) {
      const next = [...path, id];
      if (id !== leaf && nodes.get(id).neighbors.size === 1) paths.push(next);
      for (const child of nodes.get(id).neighbors.keys()) if (child !== parent) visit(child, id, next);
    }
    visit(leaf, null, []);
  }
  return leaves.length === 1 ? [leaves] : paths;
}

function ringPaths(ids) {
  const reverse = ids.slice().reverse();
  return [ids, reverse].flatMap(order => order.map((_, i) => [...order.slice(i), ...order.slice(0, i)]));
}

function substituent(first, parent, nodes, main) {
  let count = 1;
  let unsaturation = 1;
  let current = first;
  for (;;) {
    const adjacent = [...nodes.get(current).neighbors].filter(([id]) => id !== parent);
    if (!adjacent.length) break;
    if (adjacent.length !== 1 || main.has(adjacent[0][0])) return null;
    const [next, bond] = adjacent[0];
    if (bond.order > 1) unsaturation = bond.order;
    parent = current;
    current = next;
    count++;
  }
  if (unsaturation !== 1) {
    if (count !== 2) return null;
    return unsaturation === 2 ? ['ethenyl', 'エテニル'] : ['ethynyl', 'エチニル'];
  }
  return count < jaAlkyl.length ? [stems[count] + 'yl', jaAlkyl[count]] : null;
}

function candidate(path, cyclic, aromatic, analysis) {
  const { nodes } = analysis;
  const main = new Set(path);
  const double = [];
  const triple = [];
  const groups = new Map();
  for (const [index, id] of path.entries()) {
    const next = path[index + 1] ?? (cyclic ? path[0] : undefined);
    const nextBond = nodes.get(id).neighbors.get(next);
    if (!aromatic && nextBond?.order === 2) double.push(index + 1);
    if (nextBond?.order === 3) triple.push(index + 1);
    for (const [child, bond] of nodes.get(id).neighbors) {
      if (main.has(child)) continue;
      if (bond.order !== 1) return null;
      const group = substituent(child, id, nodes, main);
      if (!group || (cyclic && !aromatic && group[0].endsWith('yl') &&
          stems.indexOf(group[0].slice(0, -2)) > path.length)) return null;
      if (!groups.has(group[0])) groups.set(group[0], { en: group[0], ja: group[1], locants: [] });
      groups.get(group[0]).locants.push(index + 1);
    }
  }
  if (!aromatic && (double.length !== analysis.doubles.length || triple.length !== analysis.tripleBonds.length)) return null;
  const sorted = [...groups.values()].sort((a, b) => a.en.localeCompare(b.en));
  if (sorted.some(group => group.locants.length >= multiplier.length)) return null;
  const locants = sorted.flatMap(group => group.locants);
  return { path, double, triple, groups: sorted, locants, cyclic, aromatic };
}

function parentName({ path, double, triple, cyclic, aromatic, locants }) {
  if (aromatic) return ['benzene', 'ベンゼン', 'ベンゼン', 'benzene'];
  const n = path.length;
  const enRing = cyclic ? 'cyclo' : '';
  const jaRing = cyclic ? 'シクロ' : '';
  if (!double.length && !triple.length) {
    return [enRing + stems[n] + 'ane', jaRing + alkane(n), jaRing + alkane(n), enRing + stems[n] + 'ane'];
  }
  const part = (values, kind, omit) => {
    if (!values.length) return '';
    return (omit ? '' : '-' + values.join(',') + '-') + multiplier[values.length] + kind;
  };
  const one = double.length + triple.length === 1;
  const omit = (cyclic ? !locants.length : n <= 3) && one;
  const stem = stems[n] + (double.length > 1 || (!double.length && triple.length > 1) ? 'a' : '');
  const en = enRing + stem + part(double, triple.length ? 'en' : 'ene', omit) + part(triple, 'yne', omit);
  const jaSuffix = (values, word) => values.length
    ? (omit ? '' : '-' + values.join(',') + '-') + japanese[values.length] + word : '';
  const ja = jaRing + roots[n] + jaSuffix(double, 'エン') + jaSuffix(triple, 'イン');
  const simple = jaRing + ((double.length ? jaAlkene[n] : jaAlkyne[n]) ?? (roots[n] + (double.length ? 'エン' : 'イン')));
  if (!one || omit) {
    return [en, one ? simple : ja, one ? simple : ja, en];
  }
  return [en, (double[0] || triple[0]) + '-' + simple, ja,
    (double[0] || triple[0]) + '-' + enRing + stems[n] + (double.length ? 'ene' : 'yne')];
}

function polycyclic(analysis) {
  const { nodes, rings, ringsCount, aromaticRings, topology, doubles, tripleBonds } = analysis;
  const n = nodes.size;
  if (aromaticRings.length === ringsCount && new Set(aromaticRings.flatMap(ring => ring.ids)).size === n) {
    if (n === 10 && ringsCount === 2) return ['naphthalene', 'ナフタレン'];
    if (n === 12 && ringsCount === 2 && topology.has('independent')) return ['biphenyl', 'ビフェニル'];
    if (n === 14 && ringsCount === 3) {
      const middle = aromaticRings.find(ring => aromaticRings.filter(other =>
        other !== ring && other.ids.filter(id => ring.ids.includes(id)).length === 2).length === 2);
      if (middle) {
        const crossings = aromaticRings.filter(ring => ring !== middle).map(ring =>
          middle.ids.findIndex((id, i) => ring.ids.includes(id) && ring.ids.includes(middle.ids[(i + 1) % 6])));
        if (crossings.every(i => i >= 0)) return Math.abs(crossings[0] - crossings[1]) === 3
          ? ['anthracene', 'アントラセン'] : ['phenanthrene', 'フェナントレン'];
      }
    }
    return null;
  }
  if (ringsCount !== 2 || aromaticRings.length || doubles.length || tripleBonds.length) return null;
  if (topology.has('spiro') && rings.length === 2 && rings[0].ids.length + rings[1].ids.length === n + 1) {
    const locants = sortLocants(rings.map(ring => ring.ids.length - 1)).join('.');
    return [`spiro[${locants}]${stems[n]}ane`, `スピロ[${locants}]${alkane(n)}`];
  }
  const bridgeheads = [...nodes].filter(([, node]) => node.neighbors.size === 3).map(([id]) => id);
  if (bridgeheads.length !== 2 || [...nodes.values()].some(node => node.neighbors.size < 2 || node.neighbors.size > 3)) return null;
  const [start, end] = bridgeheads;
  const lengths = [...nodes.get(start).neighbors.keys()].map(next => {
    let previous = start;
    let offset = 0;
    while (next !== end && next !== start && offset < n) {
      const forward = [...nodes.get(next).neighbors.keys()].find(id => id !== previous);
      previous = next;
      next = forward;
      offset++;
    }
    return next === end ? offset : -1;
  });
  if (lengths.some(length => length < 0)) return null;
  const locants = lengths.sort((a, b) => b - a).join('.');
  return [`bicyclo[${locants}]${stems[n]}ane`, `ビシクロ[${locants}]${alkane(n)}`];
}

function stereoPrefixes(structure, parent, analysis) {
  const { path, cyclic, groups } = parent;
  const marks = structure.atoms.filter(atom => atom.stereo).map(atom => [path.indexOf(atom.id) + 1, atom.stereo]);
  for (const { from, to, stereo } of structure.bonds) {
    if (!stereo) continue;
    const pair = edge(from, to);
    marks.push([path.findIndex((id, i) => edge(id, path[i + 1] ?? (cyclic ? path[0] : undefined)) === pair) + 1, stereo]);
  }
  if (!marks.length) return [''];
  if (marks.some(([locant]) => !locant)) return [];
  marks.sort((a, b) => a[0] - b[0]);
  const prefixes = ['(' + marks.map(([locant, label]) => locant + label).join(',') + ')-'];
  if (marks.length === 1) {
    const [, label] = marks[0];
    if (label === 'E' || label === 'Z') {
      prefixes.push(`(${label})-`);
      const bond = structure.bonds.find(b => b.stereo);
      if ([bond.from, bond.to].every(id => analysis.nodes.get(id).valence === 3)) {
        prefixes.push(label === 'E' ? 'trans-' : 'cis-');
      }
    }
  }
  if (cyclic && path.length === 6 && marks.length === 2 && groups.length === 1 &&
      groups[0].en === 'methyl' && groups[0].locants.join() === '1,2' &&
      marks.every(([, label]) => label === 'R' || label === 'S')) {
    if (marks[0][1] !== marks[1][1]) prefixes.unshift('cis-');
  }
  return prefixes;
}

export function nameMolecule(structure) {
  const analysis = analyze(structure);
  if (!analysis) return null;
  const { nodes, rings, ringsCount, aromaticRings } = analysis;
  if (ringsCount > 1) {
    if (structure.atoms.some(atom => atom.stereo) || structure.bonds.some(bond => bond.stereo)) return null;
    const result = polycyclic(analysis);
    if (!result) return null;
    const [en, ja] = result;
    const retained = { biphenyl: [], 'bicyclo[4.4.0]decane': ['decalin', 'デカリン'], 'bicyclo[2.2.1]heptane': ['norbornane', 'ノルボルナン'] };
    return { en, ja, systematic: [en, ja], aliases: retained[en] ?? [] };
  }
  let paths = ringsCount ? ringPaths(rings[0].ids) : chainPaths(nodes);
  if (!ringsCount) {
    paths = paths.filter(path => [...analysis.doubles, ...analysis.tripleBonds].every(({ from, to }) =>
      path.includes(from) && path.includes(to)));
    const longest = Math.max(...paths.map(path => path.length));
    paths = paths.filter(path => path.length === longest);
  }
  const parents = paths.map(path => candidate(path, !!ringsCount, !!aromaticRings.length, analysis)).filter(Boolean);
  parents.sort((a, b) => b.path.length - a.path.length ||
    sequence(sortLocants([...a.double, ...a.triple]), sortLocants([...b.double, ...b.triple])) ||
    sequence(a.double, b.double) || b.locants.length - a.locants.length ||
    sequence(sortLocants([...a.locants]), sortLocants([...b.locants])) || sequence(a.locants, b.locants));
  const parent = parents[0];
  if (!parent) return null;
  const [enBase, jaBase, jaAlt, enAlt] = parentName(parent);
  const prefix = (language, multiples) => parent.groups.map(group =>
    ((parent.cyclic && group.locants.length === 1 && parent.locants.length === 1 && !parent.double.length &&
       !parent.triple.length) ? '' : group.locants.join(',') + '-') + multiples[group.locants.length] + group[language],
  ).join('-');
  const enPrefix = prefix('en', multiplier);
  const jaPrefix = prefix('ja', japanese);
  const stereo = stereoPrefixes(structure, parent, analysis);
  if (!stereo.length) return null;
  const systematic = stereo.flatMap(mark => [
    mark + enPrefix + enBase, mark + jaPrefix + (jaPrefix ? jaAlt : jaBase),
    mark + (jaPrefix && /^\d/.test(jaBase) ? jaPrefix + '-' : jaPrefix) + jaBase,
    mark + (enPrefix && /^\d/.test(enAlt) ? enPrefix + '-' : enPrefix) + enAlt,
  ]);
  const aliases = [];
  if (enBase === 'benzene') {
    if (enPrefix === 'methyl') aliases.push('toluene', 'トルエン');
    if (enPrefix === 'ethenyl') aliases.push('styrene', 'スチレン', 'vinylbenzene', 'ビニルベンゼン');
    const xylenes = { '1,2-dimethyl': 'o', '1,3-dimethyl': 'm', '1,4-dimethyl': 'p' };
    if (xylenes[enPrefix]) aliases.push(xylenes[enPrefix] + '-xylene', xylenes[enPrefix] + '-キシレン');
  }
  if (enBase === 'ethene' || enBase === 'ethyne') aliases.push(...(enBase === 'ethene'
    ? ['ethylene', 'エチレン'] : ['acetylene', 'アセチレン']));
  if (enBase === 'propene' && !enPrefix) aliases.push('propylene', 'プロピレン');
  return { en: systematic[0], ja: systematic[1], systematic: [...new Set(systematic)], aliases };
}

export function normalizeName(value) {
  return typeof value === 'string' && value.length <= 200
    ? value.normalize('NFKC').toLowerCase().replace(/[\s‐‑‒–−]/g, char => char.trim() ? '-' : '') : '';
}
