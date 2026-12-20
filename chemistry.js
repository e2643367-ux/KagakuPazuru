export const WIDTH = 9;
export const HEIGHT = 6;
export const atoms = ['C', 'F', 'Cl', 'Br', 'I', 'OH'];
export const valence = { C: 4, F: 1, Cl: 1, Br: 1, I: 1, OH: 1 };
const elements = ['C', 'H', 'Br', 'Cl', 'F', 'I', 'O'];

export function edge(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

const cell = ([x, y]) => y * WIDTH + x;
const pair = key => key.split(':').map(Number);

// 座標は表示のためだけに使い、採点では原子と結合のつながりを比較する。
function molecule(name, paths, { multiple = [], substitutions = [], aromatic = [] } = {}) {
  const nodes = new Map();
  const links = new Map();
  for (const path of paths) {
    for (const point of path) nodes.set(cell(point), 'C');
    for (let i = 1; i < path.length; i++) links.set(edge(cell(path[i - 1]), cell(path[i])), 1);
  }
  for (const [from, to, atom] of substitutions) {
    nodes.set(cell(to), atom);
    links.set(edge(cell(from), cell(to)), 1);
  }
  for (const [from, to, order] of multiple) links.set(edge(cell(from), cell(to)), order);
  const result = { name, nodes: [...nodes], links: [...links].map(([key, order]) => [...pair(key), order]) };
  if (aromatic.length) result.aromatic = aromatic.map(([a, b]) => edge(cell(a), cell(b)));
  return result;
}

const chainNames = [
  'メタン', 'エタン', 'プロパン', 'ブタン', 'ペンタン', 'ヘキサン', 'ヘプタン', 'オクタン',
  'ノナン', 'デカン', 'ウンデカン', 'ドデカン', 'トリデカン', 'テトラデカン', 'ペンタデカン',
  'ヘキサデカン', 'ヘプタデカン', 'オクタデカン', 'ノナデカン', 'イコサン',
];
const line = length => Array.from({ length }, (_, index) => {
  const row = Math.floor(index / WIDTH);
  const column = index % WIDTH;
  return [row % 2 ? WIDTH - 1 - column : column, 3 - row];
});
const close = path => [...path, path[0]];
const bonds = path => path.slice(1).map((point, index) => [path[index], point]);
const chain = (name, length, orders) => {
  const path = line(length);
  return molecule(name, [path], { multiple: orders.map(([index, order]) => [path[index - 1], path[index], order]) });
};
const branched = (name, length, ...branches) => molecule(name, [line(length), ...branches]);
const cycle = length => {
  const top = Math.ceil(length / 2);
  return close([
    ...Array.from({ length: top }, (_, i) => [i + 2, 2]),
    ...Array.from({ length: length - top }, (_, i) => [top + 1 - i, 3]),
  ]);
};
const triangle = close([[2, 3], [3, 2], [4, 3]]);
const hexagon = cycle(6);
const octagon = cycle(8);
const aromaticCycle = close([[1, 2], [2, 1], [3, 1], [4, 2], [3, 3], [2, 3]]);
const aromaticBonds = bonds(aromaticCycle);
const doubleAlternating = pairs => pairs.filter((_, i) => i % 2 === 0).map(pair => [...pair, 2]);

function benzene(name, branches = [], multiple = []) {
  return molecule(name, [aromaticCycle, ...branches], {
    multiple: [...doubleAlternating(aromaticBonds), ...multiple], aromatic: aromaticBonds,
  });
}

function fusedRings(name, rings, aromatic) {
  const outer = close([
    ...Array.from({ length: rings * 2 + 1 }, (_, i) => [i + 1, 2]),
    ...Array.from({ length: rings * 2 + 1 }, (_, i) => [rings * 2 + 1 - i, 3]),
  ]);
  const fusions = Array.from({ length: rings - 1 }, (_, i) => [[i * 2 + 3, 2], [i * 2 + 3, 3]]);
  const perimeter = bonds(outer);
  return molecule(name, [outer, ...fusions], aromatic ? {
    multiple: doubleAlternating(perimeter), aromatic: [...perimeter, ...fusions],
  } : {});
}

export const hydrocarbons = [
  ...chainNames.map((name, i) => molecule(name, [line(i + 1)])),
  branched('2-メチルプロパン', 3, [[1, 3], [1, 2]]),
  branched('2-メチルブタン', 4, [[1, 3], [1, 2]]),
  branched('2,2-ジメチルプロパン', 3, [[1, 3], [1, 2]], [[1, 3], [1, 4]]),
  branched('2-メチルペンタン', 5, [[1, 3], [1, 2]]),
  branched('3-メチルペンタン', 5, [[2, 3], [2, 4]]),
  branched('2,3-ジメチルブタン', 4, [[1, 3], [1, 2]], [[2, 3], [2, 4]]),
  branched('3-エチルペンタン', 5, [[2, 3], [2, 2], [2, 1]]),
  branched('2,2,4-トリメチルペンタン', 5, [[1, 3], [1, 2]], [[1, 3], [1, 4]], [[3, 3], [3, 2]]),
  chain('エテン', 2, [[1, 2]]),
  chain('プロペン', 3, [[1, 2]]),
  chain('ブタ-1-エン', 4, [[1, 2]]),
  chain('ブタ-2-エン（立体配置の指定なし）', 4, [[2, 2]]),
  chain('ブタ-1,2-ジエン', 4, [[1, 2], [2, 2]]),
  chain('アレン（プロパジエン）', 3, [[1, 2], [2, 2]]),
  chain('ブタ-1,3-ジエン', 4, [[1, 2], [3, 2]]),
  chain('ヘキサ-1,3,5-トリエン（立体配置の指定なし）', 6, [[1, 2], [3, 2], [5, 2]]),
  molecule('2-メチルプロペン', [line(3), [[1, 3], [1, 2]]], { multiple: [[[0, 3], [1, 3], 2]] }),
  chain('アセチレン（エチン）', 2, [[1, 3]]),
  chain('プロピン', 3, [[1, 3]]),
  chain('ブタ-1-イン', 4, [[1, 3]]),
  chain('ブタ-2-イン', 4, [[2, 3]]),
  chain('ブタ-1,3-ジイン', 4, [[1, 3], [3, 3]]),
  chain('ブタ-1-エン-3-イン', 4, [[1, 2], [3, 3]]),
  molecule('シクロプロパン', [triangle]),
  ...chainNames.slice(3, 10).map((name, i) => molecule('シクロ' + name, [cycle(i + 4)])),
  molecule('メチルシクロヘキサン', [hexagon, [[3, 2], [3, 1]]]),
  molecule('シクロペンテン', [cycle(5)], { multiple: [[...cycle(5).slice(0, 2), 2]] }),
  molecule('シクロヘキセン', [hexagon], { multiple: [[...hexagon.slice(0, 2), 2]] }),
  molecule('シクロヘキサ-1,3-ジエン', [hexagon], {
    multiple: [[...hexagon.slice(0, 2), 2], [...hexagon.slice(2, 4), 2]],
  }),
  molecule('シクロオクチン', [octagon], { multiple: [[...octagon.slice(0, 2), 3]] }),
  molecule('シクロオクタ-1,3,5,7-テトラエン', [octagon], { multiple: doubleAlternating(bonds(octagon)) }),
  fusedRings('デカリン（立体配置の指定なし）', 2, false),
  molecule('スピロ[2.2]ペンタン', [
    close([[3, 2], [2, 1], [2, 3]]), close([[3, 2], [4, 1], [4, 3]]),
  ]),
  molecule('ノルボルナン（ビシクロ[2.2.1]ヘプタン）', [
    [[1, 2], [2, 1], [4, 1], [5, 2]], [[1, 2], [2, 3], [4, 3], [5, 2]], [[1, 2], [3, 2], [5, 2]],
  ]),
  molecule('キュバン', [
    close([[1, 0], [6, 0], [6, 5], [1, 5]]), close([[2, 1], [5, 1], [5, 4], [2, 4]]),
    [[1, 0], [2, 1]], [[6, 0], [5, 1]], [[6, 5], [5, 4]], [[1, 5], [2, 4]],
  ]),
  benzene('ベンゼン'),
  benzene('トルエン', [[[4, 2], [5, 2]]]),
  benzene('エチルベンゼン', [[[4, 2], [5, 2], [6, 2]]]),
  benzene('スチレン', [[[4, 2], [5, 2], [6, 2]]], [[[5, 2], [6, 2], 2]]),
  benzene('1,2-ジメチルベンゼン', [[[4, 2], [5, 2]], [[3, 1], [3, 0]]]),
  benzene('1,3-ジメチルベンゼン', [[[4, 2], [5, 2]], [[2, 1], [2, 0]]]),
  benzene('1,4-ジメチルベンゼン', [[[4, 2], [5, 2]], [[1, 2], [0, 2]]]),
  fusedRings('ナフタレン', 2, true),
  fusedRings('アントラセン', 3, true),
];

export const bank = [
  ...hydrocarbons,
  molecule('クロロメタン', [line(1)], { substitutions: [[[0, 3], [1, 3], 'Cl']] }),
  molecule('ブロモエタン', [line(2)], { substitutions: [[[1, 3], [2, 3], 'Br']] }),
  molecule('2-フルオロプロパン', [line(3)], { substitutions: [[[1, 3], [1, 2], 'F']] }),
  molecule('1,2-ジクロロエタン', [line(2)], { substitutions: [[[0, 3], [0, 2], 'Cl'], [[1, 3], [1, 4], 'Cl']] }),
  molecule('エタノール', [line(2)], { substitutions: [[[1, 3], [2, 3], 'OH']] }),
  molecule('プロパン-2-オール', [line(3)], { substitutions: [[[1, 3], [1, 2], 'OH']] }),
  molecule('プロパン-1,3-ジオール', [line(3)], { substitutions: [[[0, 3], [0, 2], 'OH'], [[2, 3], [2, 2], 'OH']] }),
];

export function graph(structure) {
  if (!Array.isArray(structure?.nodes) || !Array.isArray(structure?.links) ||
      !structure.nodes.length || structure.nodes.length > WIDTH * HEIGHT ||
      structure.links.length > structure.nodes.length * 2) return null;
  const nodes = new Map();
  for (const node of structure.nodes) {
    if (!Array.isArray(node) || node.length !== 2) return null;
    const [id, atom] = node;
    if (!Number.isInteger(id) || id < 0 || id >= WIDTH * HEIGHT || nodes.has(id) || !atoms.includes(atom)) return null;
    nodes.set(id, { atom, neighbors: new Map(), used: 0 });
  }
  for (const link of structure.links) {
    if (!Array.isArray(link) || (link.length !== 2 && link.length !== 3)) return null;
    const [a, b, order = 1] = link;
    const source = nodes.get(a);
    const target = nodes.get(b);
    if (!source || !target || a === b || ![1, 2, 3].includes(order) || source.neighbors.has(b) ||
        source.used + order > valence[source.atom] || target.used + order > valence[target.atom] ||
        (source.atom !== 'C' && target.atom !== 'C')) return null;
    source.neighbors.set(b, order);
    target.neighbors.set(a, order);
    source.used += order;
    target.used += order;
  }
  const [first] = nodes.keys();
  const visited = new Set([first]);
  for (const id of visited) for (const neighbor of nodes.get(id).neighbors.keys()) visited.add(neighbor);
  return visited.size === nodes.size && [...nodes.values()].some(node => node.atom === 'C') ? nodes : null;
}

export function formula(structure) {
  const structureGraph = graph(structure);
  if (!structureGraph) return '';
  const counts = Object.fromEntries(elements.map(symbol => [symbol, 0]));
  for (const { atom, used } of structureGraph.values()) {
    if (atom === 'OH') {
      counts.O++;
      counts.H++;
    } else {
      counts[atom]++;
      if (atom === 'C') counts.H += valence.C - used;
    }
  }
  return format(counts);
}

function format(counts) {
  return elements.filter(element => counts[element])
    .map(element => element + (counts[element] === 1 ? '' : counts[element])).join('');
}

export function normalizeFormula(input) {
  if (typeof input !== 'string' || input.length > 40) return '';
  const plain = input.normalize('NFKC').replace(/\s/g, '').toUpperCase();
  const tokens = [...plain.matchAll(/(BR|CL|C|H|F|I|O)([1-9][0-9]*)?/g)];
  if (tokens.map(token => token[0]).join('') !== plain) return '';
  const counts = {};
  for (const [, symbol, number] of tokens) {
    const element = symbol[0] + symbol.slice(1).toLowerCase();
    if (counts[element] || Number(number) > 999) return '';
    counts[element] = Number(number || 1);
  }
  return format(counts);
}

export function equivalent(answer, question) {
  if (answer?.nodes?.length !== question.nodes.length || answer?.links?.length !== question.links.length) return false;
  const from = graph(answer);
  const to = graph(question);
  if (!from || !to) return false;
  const aromatic = new Set(question.aromatic);
  const signature = ({ atom, used, neighbors }, nodes) =>
    `${atom}:${used}:${[...neighbors.keys()].map(id => nodes.get(id).atom).sort().join(',')}`;
  const targets = [...to].map(([id, node]) => [id, signature(node, to)]);
  const options = [...from].map(([id, node]) => {
    const label = signature(node, from);
    return [id, targets.filter(([, targetLabel]) => targetLabel === label).map(([target]) => target)];
  }).sort((a, b) => a[1].length - b[1].length);
  const assigned = new Map();
  const used = new Set();

  function matchingBond(a, b, x, y) {
    const expected = to.get(x).neighbors.get(y);
    const actual = from.get(a).neighbors.get(b);
    // 芳香環の別のケクレ式も、各原子の結合次数の合計が同じなら受け付ける。
    if (aromatic.has(edge(x, y))) return actual === 1 || actual === 2;
    return actual === expected;
  }

  function search() {
    if (assigned.size === options.length) return true;
    // 連結済みの原子の隣から比べ、同じ種類の原子が多いときも候補を絞る。
    const [id, choices] = options.find(([id]) =>
      !assigned.has(id) && [...from.get(id).neighbors.keys()].some(neighbor => assigned.has(neighbor))
    ) || options.find(([id]) => !assigned.has(id));
    for (const target of choices) {
      if (used.has(target) || [...assigned].some(([a, b]) => !matchingBond(id, a, target, b))) continue;
      assigned.set(id, target);
      used.add(target);
      if (search()) return true;
      assigned.delete(id);
      used.delete(target);
    }
    return false;
  }
  return search();
}
