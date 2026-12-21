import { Canonizer, CanonizerUtil, Molecule } from './vendor/openchemlib.js';

export const MAX_CARBONS = 24;
export const categories = {
  alkane: 'アルカン', alkene: 'アルケン', alkyne: 'アルキン', diene: 'ジエン',
  polyene: 'ポリエン', polyyne: 'ポリイン', enyne: 'エンイン',
  cycloalkane: 'シクロアルカン', cycloalkene: 'シクロアルケン', cycloalkyne: 'シクロアルキン',
  aromatic: '芳香族炭化水素', pah: '多環芳香族炭化水素',
  polycyclic: '多環式炭化水素', complex: '複合構造',
};

const types = [0, Molecule.cBondTypeSingle, Molecule.cBondTypeDouble, Molecule.cBondTypeTriple];
const atomStereo = ['R', 'S'];
const bondStereo = ['E', 'Z'];
const cache = new WeakMap();
export const edge = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;

export function graph(structure) {
  const { atoms, bonds } = structure ?? {};
  if (!Array.isArray(atoms) || atoms.length < 1 || atoms.length > MAX_CARBONS ||
      !Array.isArray(bonds) || bonds.length > atoms.length * 2) return null;
  const nodes = new Map();
  for (const atom of atoms) {
    const { id, element, charge, stereo } = atom ?? {};
    if (!Number.isSafeInteger(id) || nodes.has(id) || element !== 'C' ||
        (charge !== undefined && charge !== 0) || (stereo && !atomStereo.includes(stereo))) return null;
    nodes.set(id, { neighbors: new Map(), valence: 0 });
  }
  for (const bond of bonds) {
    const { from, to, order, stereo } = bond ?? {};
    const a = nodes.get(from);
    const b = nodes.get(to);
    if (!a || !b || a === b || a.neighbors.has(to) || ![1, 2, 3].includes(order) ||
        (stereo && (order !== 2 || !bondStereo.includes(stereo)))) return null;
    a.valence += order;
    b.valence += order;
    if (a.valence > 4 || b.valence > 4) return null;
    a.neighbors.set(to, bond);
    b.neighbors.set(from, bond);
  }
  const visited = new Set([atoms[0].id]);
  for (const id of visited) for (const neighbor of nodes.get(id).neighbors.keys()) visited.add(neighbor);
  return visited.size === atoms.length ? nodes : null;
}

export function readSmiles(smiles) {
  const mol = Molecule.fromSmiles(smiles);
  mol.ensureHelperArrays(Molecule.cHelperCIP);
  return {
    atoms: Array.from({ length: mol.getAtoms() }, (_, id) => ({
      id, element: mol.getAtomicNo(id) === 6 ? 'C' : mol.getAtomLabel(id),
      charge: mol.getAtomCharge(id), stereo: atomStereo[mol.getAtomCIPParity(id) - 1],
    })),
    bonds: Array.from({ length: mol.getBonds() }, (_, i) => ({
      from: mol.getBondAtom(0, i), to: mol.getBondAtom(1, i), order: mol.getBondOrder(i),
      stereo: bondStereo[mol.getBondCIPParity(i) - 1],
    })),
  };
}

function asMolecule({ atoms, bonds }) {
  const mol = new Molecule(atoms.length, bonds.length);
  const indexes = new Map(atoms.map(({ id }) => [id, mol.addAtom(6)]));
  for (const { from, to, order } of bonds) mol.addOrChangeBond(indexes.get(from), indexes.get(to), types[order]);
  return mol;
}

function shortestRing(nodes, from, to) {
  const queue = [from];
  const prior = new Map([[from, null]]);
  for (const id of queue) {
    for (const next of nodes.get(id).neighbors.keys()) {
      if ((id === from && next === to) || prior.has(next)) continue;
      prior.set(next, id);
      if (next === to) {
        const ring = [];
        for (let point = to; point !== null; point = prior.get(point)) ring.unshift(point);
        return ring;
      }
      queue.push(next);
    }
  }
  return null;
}

export function analyze(structure) {
  if (structure && cache.has(structure)) return cache.get(structure);
  const nodes = graph(structure);
  if (!nodes) return null;
  const { atoms, bonds } = structure;
  const mol = asMolecule(structure);
  mol.ensureHelperArrays(Molecule.cHelperRings);
  const collection = mol.getRingSet();
  const rings = [];
  const ringKeys = new Set();
  const addRing = (ids, aromatic) => {
    const key = ids.slice().sort((a, b) => a - b).join(',');
    if (!ringKeys.has(key)) rings.push({ ids, aromatic });
    ringKeys.add(key);
  };
  for (let i = 0; i < collection.getSize(); i++) {
    addRing(collection.getRingAtoms(i).map(index => atoms[index].id), collection.isAromatic(i));
  }
  const ringBonds = new Map();
  const aromatic = new Set();
  bonds.forEach(({ from, to }, i) => {
    const bond = edge(from, to);
    const size = mol.getBondRingSize(i);
    if (size) {
      ringBonds.set(bond, size);
      if (!rings.some(({ ids }) => ids.some((id, j) =>
        edge(id, ids[(j + 1) % ids.length]) === bond && ids.length === size))) {
        const ring = shortestRing(nodes, from, to);
        if (ring) addRing(ring, false);
      }
    }
    if (mol.isAromaticBond(i)) aromatic.add(bond);
  });
  const doubleBonds = bonds.filter(bond => bond.order === 2);
  const tripleBonds = bonds.filter(bond => bond.order === 3);
  const doubles = doubleBonds.filter(({ from, to }) => !aromatic.has(edge(from, to)));
  const ringsCount = bonds.length - atoms.length + 1;
  const hydrogen = [...nodes.values()].reduce((sum, node) => sum + 4 - node.valence, 0);
  const dbe = (2 * atoms.length + 2 - hydrogen) / 2;
  if (dbe !== ringsCount + doubleBonds.length + 2 * tripleBonds.length) return null;
  const formula = `C${atoms.length === 1 ? '' : atoms.length}${hydrogen ? 'H' : ''}${hydrogen > 1 ? hydrogen : ''}`;
  const classification = new Set();
  const aromaticRings = rings.filter(ring => ring.aromatic);
  const topology = new Set();
  for (const [i, ring] of rings.entries()) {
    for (const other of rings.slice(i + 1)) {
      const shared = ring.ids.filter(id => other.ids.includes(id));
      if (!shared.length) topology.add('independent');
      else if (shared.length === 1) topology.add('spiro');
      else if (shared.length === 2 && nodes.get(shared[0]).neighbors.has(shared[1])) topology.add('fused');
      else topology.add('bridged');
      if (ring.aromatic && other.aromatic && shared.length >= 2) classification.add('pah');
    }
  }
  if (aromatic.size) classification.add('aromatic');
  if (ringsCount >= 2) classification.add('polycyclic');
  if (ringsCount && !aromatic.size) {
    if (!doubles.length && !tripleBonds.length) classification.add('cycloalkane');
    if (doubles.some(({ from, to }) => ringBonds.has(edge(from, to)))) classification.add('cycloalkene');
    if (tripleBonds.some(({ from, to }) => ringBonds.has(edge(from, to)))) classification.add('cycloalkyne');
  }
  if (!ringsCount) {
    if (!doubles.length && !tripleBonds.length) classification.add('alkane');
    if (doubles.length === 1 && !tripleBonds.length) classification.add('alkene');
    if (doubles.length === 2) classification.add('diene');
    if (doubles.length > 2) classification.add('polyene');
    if (tripleBonds.length === 1 && !doubles.length) classification.add('alkyne');
    if (tripleBonds.length > 1) classification.add('polyyne');
    if (doubles.length && tripleBonds.length) classification.add('enyne');
  }
  if (ringsCount && (
    [...doubles, ...tripleBonds].some(({ from, to }) => !ringBonds.has(edge(from, to))) ||
    (aromatic.size && (doubles.length || tripleBonds.length || topology.has('independent'))) ||
    !classification.size
  )) classification.add('complex');
  const value = {
    nodes, mol, aromatic, aromaticRings, rings, ringBonds, ringsCount, topology, classification, dbe, formula,
    doubles, doubleBonds, tripleBonds,
    branches: [...nodes.values()].filter(({ neighbors }) => neighbors.size > 2).length,
    id: CanonizerUtil.getIDCode(mol, CanonizerUtil.NOSTEREO),
  };
  cache.set(structure, value);
  return value;
}

export function layout(structure) {
  const mol = asMolecule(structure);
  if (hasStereo(structure)) {
    const atoms = structure.atoms.map((atom, index) => ({ ...atom, index })).filter(atom => atom.stereo);
    const bonds = structure.bonds.map((bond, index) => ({ ...bond, index })).filter(bond => bond.stereo);
    const indexes = new Map(structure.atoms.map(({ id }, index) => [id, index + 1]));
    for (let i = 0; i < structure.atoms.length; i++) mol.setAtomMapNo(i, i + 1, false);
    mol.ensureHelperArrays(Molecule.cHelperRings);
    for (const atom of atoms) mol.setAtomParity(atom.index, Molecule.cAtomParity1, false);
    for (const bond of bonds) mol.setBondParity(bond.index, Molecule.cBondParityEor1, false);
    const roundTrip = () => {
      mol.setParitiesValid(0);
      const result = Molecule.fromSmiles(mol.toIsomericSmiles({ includeMapping: true }));
      result.ensureHelperArrays(Molecule.cHelperCIP);
      return result;
    };
    const first = roundTrip();
    const parsedAtoms = new Map(Array.from({ length: first.getAtoms() }, (_, i) => [first.getAtomMapNo(i), i]));
    for (const atom of atoms) {
      if (atomStereo[first.getAtomCIPParity(parsedAtoms.get(atom.index + 1)) - 1] !== atom.stereo) {
        mol.setAtomParity(atom.index, Molecule.cAtomParity2, false);
      }
    }
    for (const bond of bonds) {
      const i = first.getBond(parsedAtoms.get(indexes.get(bond.from)), parsedAtoms.get(indexes.get(bond.to)));
      if (bondStereo[first.getBondCIPParity(i) - 1] !== bond.stereo) {
        mol.setBondParity(bond.index, Molecule.cBondParityZor2, false);
      }
    }
    const result = roundTrip();
    const points = new Map(Array.from({ length: result.getAtoms() }, (_, i) => [
      structure.atoms[result.getAtomMapNo(i) - 1].id, { x: result.getAtomX(i), y: result.getAtomY(i) },
    ]));
    return points;
  }
  mol.inventCoordinates();
  return new Map(structure.atoms.map(({ id }, index) => [id, { x: mol.getAtomX(index), y: mol.getAtomY(index) }]));
}

export function normalizeFormula(input) {
  if (typeof input !== 'string' || input.length > 40) return '';
  const plain = input.normalize('NFKC').replace(/\s/g, '').toUpperCase();
  const tokens = [...plain.matchAll(/([CH])([1-9]\d{0,2})?/g)];
  if (!tokens.length || tokens.map(token => token[0]).join('') !== plain) return '';
  const counts = new Map(tokens.map(([, element, count]) => [element, Number(count || 1)]));
  if (counts.size !== tokens.length || !counts.has('C')) return '';
  return ['C', 'H'].filter(element => counts.has(element))
    .map(element => element + (counts.get(element) === 1 ? '' : counts.get(element))).join('');
}

export const hasStereo = ({ atoms, bonds }) => atoms.some(a => a.stereo) || bonds.some(b => b.stereo);

// Subdivide bonds to represent bond attributes with canonical vertex labels.
// Aromatic edges all receive one label so alternate Kekulé drawings match.
export function structureId(structure, stereo = false) {
  const result = analyze(structure);
  if (!result) return null;
  if (!stereo || !hasStereo(structure)) return result.id;
  const mol = new Molecule(structure.atoms.length + structure.bonds.length, structure.bonds.length * 2);
  const indexes = new Map(structure.atoms.map(({ id, stereo }) => {
    const atom = mol.addAtom(6);
    if (stereo) mol.setAtomCustomLabel(atom, stereo);
    return [id, atom];
  }));
  for (const { from, to, order, stereo } of structure.bonds) {
    const vertex = mol.addAtom(6);
    mol.setAtomCustomLabel(vertex, (result.aromatic.has(edge(from, to)) ? 'a' : order) + (stereo ?? ''));
    mol.addBond(indexes.get(from), vertex);
    mol.addBond(vertex, indexes.get(to));
  }
  return result.id + '/' + new Canonizer(mol, { encodeAtomCustomLabels: true, neglectAnyStereoInformation: true }).getIDCode();
}

export function equivalent(answer, target, stereo = hasStereo(target)) {
  const expected = structureId(target, stereo);
  return expected !== null && structureId(answer, stereo) === expected;
}

export function stereoSites(structure) {
  const mol = asMolecule(structure);
  mol.inventCoordinates();
  mol.ensureHelperArrays(Molecule.cHelperCIP);
  return {
    atoms: structure.atoms.filter((_, i) => mol.isAtomStereoCenter(i)),
    bonds: structure.bonds.filter(({ order }, i) => order === 2 && mol.getBondParity(i) !== Molecule.cBondParityNone),
  };
}
