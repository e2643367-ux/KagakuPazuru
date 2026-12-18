export const WIDTH = 9;
export const HEIGHT = 6;
export const atoms = ['C', 'F', 'Cl', 'Br', 'I', 'OH'];
const valence = { C: 4, F: 1, Cl: 1, Br: 1, I: 1, OH: 1 };
const order = ['C', 'H', 'Br', 'Cl', 'F', 'I', 'O'];

function molecule(name, paths, branches = [], substitutions = []) {
  const nodes = new Map();
  const links = new Set();
  const cell = ([x, y]) => y * WIDTH + x;
  for (const path of [...paths, ...branches]) {
    for (const point of path) nodes.set(cell(point), 'C');
    for (let i = 1; i < path.length; i++) links.add(edge(cell(path[i - 1]), cell(path[i])));
  }
  for (const [from, to, atom] of substitutions) {
    nodes.set(cell(to), atom);
    links.add(edge(cell(from), cell(to)));
  }
  return { name, nodes: [...nodes], links: [...links].map(link => link.split(':').map(Number)) };
}

const chainNames = ['メタン', 'エタン', 'プロパン', 'ブタン', 'ペンタン', 'ヘキサン', 'ヘプタン', 'オクタン'];
const line = (length, y = 3) => Array.from({ length }, (_, i) => [i, y]);
const square = [[2,2],[3,2],[3,3],[2,3],[2,2]];
const ring = [[2,2],[3,2],[4,2],[4,3],[3,3],[2,3],[2,2]];
export const bank = [
  ...chainNames.map((name, i) => molecule(name, [line(i + 1)])),
  molecule('2-メチルプロパン', [line(3)], [[[1,3],[1,2]]]),
  molecule('2-メチルブタン', [line(4)], [[[1,3],[1,2]]]),
  molecule('2,2-ジメチルプロパン', [line(3)], [[[1,3],[1,2]],[[1,3],[1,4]]]),
  molecule('2-メチルペンタン', [line(5)], [[[1,3],[1,2]]]),
  molecule('3-メチルペンタン', [line(5)], [[[2,3],[2,4]]]),
  molecule('2,3-ジメチルブタン', [line(4)], [[[1,3],[1,2]],[[2,3],[2,4]]]),
  molecule('3-エチルペンタン', [line(5)], [[[2,3],[2,2],[2,1]]]),
  molecule('シクロブタン', [square]),
  molecule('シクロヘキサン', [ring]),
  molecule('メチルシクロヘキサン', [ring], [[[3,2],[3,1]]]),
  molecule('クロロメタン', [line(1)], [], [[[0,3],[1,3],'Cl']]),
  molecule('ブロモエタン', [line(2)], [], [[[1,3],[2,3],'Br']]),
  molecule('2-フルオロプロパン', [line(3)], [], [[[1,3],[1,2],'F']]),
  molecule('1,2-ジクロロエタン', [line(2)], [], [[[0,3],[0,2],'Cl'],[[1,3],[1,4],'Cl']]),
  molecule('エタノール', [line(2)], [], [[[1,3],[2,3],'OH']]),
  molecule('プロパン-2-オール', [line(3)], [], [[[1,3],[1,2],'OH']]),
  molecule('プロパン-1,3-ジオール', [line(3)], [], [[[0,3],[0,2],'OH'],[[2,3],[2,2],'OH']]),
];

export function edge(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}
export function adjacent(a, b) {
  return Math.abs(a % WIDTH - b % WIDTH) + Math.abs(Math.floor(a / WIDTH) - Math.floor(b / WIDTH)) === 1;
}

export function graph(structure) {
  if (!Array.isArray(structure?.nodes) || !Array.isArray(structure?.links) ||
      !structure.nodes.length || structure.nodes.length > WIDTH * HEIGHT ||
      structure.links.length > WIDTH * HEIGHT * 2) return null;
  const nodes = new Map();
  for (const node of structure.nodes) {
    if (!Array.isArray(node) || node.length !== 2) return null;
    const [id, atom] = node;
    if (!Number.isInteger(id) || id < 0 || id >= WIDTH * HEIGHT || nodes.has(id) || !atoms.includes(atom)) return null;
    nodes.set(id, { atom, neighbors: new Set() });
  }
  for (const link of structure.links) {
    if (!Array.isArray(link) || link.length !== 2) return null;
    const [a, b] = link;
    if (!nodes.has(a) || !nodes.has(b) || !adjacent(a, b)) return null;
    const source = nodes.get(a);
    const target = nodes.get(b);
    if (source.neighbors.has(b) || source.neighbors.size >= valence[source.atom] ||
        target.neighbors.size >= valence[target.atom] || (source.atom !== 'C' && target.atom !== 'C')) return null;
    source.neighbors.add(b);
    target.neighbors.add(a);
  }
  const [first] = nodes.keys();
  const visited = new Set([first]);
  for (const id of visited) for (const neighbor of nodes.get(id).neighbors) visited.add(neighbor);
  return visited.size === nodes.size && [...nodes.values()].some(node => node.atom === 'C') ? nodes : null;
}

export function formula(structure) {
  const counts = Object.fromEntries(order.map(symbol => [symbol, 0]));
  for (const { atom, neighbors } of graph(structure).values()) {
    if (atom === 'OH') {
      counts.O++;
      counts.H++;
    } else {
      counts[atom]++;
      if (atom === 'C') counts.H += valence.C - neighbors.size;
    }
  }
  return format(counts);
}

function format(counts) {
  return order.filter(element => counts[element])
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
  if (!from) return false;
  const to = graph(question);
  const signature = ({ atom, neighbors }, nodes) =>
    atom + ':' + [...neighbors].map(id => nodes.get(id).atom).sort().join(',');
  const options = [...from].map(([id, node]) => [
    id, [...to].filter(([, other]) => signature(node, from) === signature(other, to)).map(([target]) => target),
  ]).sort((a, b) => a[1].length - b[1].length);
  const assigned = new Map();
  const used = new Set();
  function search(index) {
    if (index === options.length) return true;
    const [id, choices] = options[index];
    for (const target of choices) {
      if (used.has(target) || [...assigned].some(([a, b]) =>
        from.get(id).neighbors.has(a) !== to.get(target).neighbors.has(b))) continue;
      assigned.set(id, target);
      used.add(target);
      if (search(index + 1)) return true;
      assigned.delete(id);
      used.delete(target);
    }
    return false;
  }
  return search(0);
}
