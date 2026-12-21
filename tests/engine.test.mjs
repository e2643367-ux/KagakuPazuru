import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze, categories, equivalent, graph, layout, normalizeFormula, readSmiles, structureId } from '../molecular-engine.js';
import { createGenerator, defaults, inRange, levels, randomSource, viable } from '../generator.js';
import { enumerate, inventory } from '../inventory.js';
import { nameMolecule } from '../naming.js';
import { judge, prepareQuestions } from '../quiz.js';

test('identifies molecules independently of position, orientation and atom IDs', () => {
  const original = readSmiles('CC(C)CC=C');
  const map = id => 51 - 3 * id;
  const changed = {
    atoms: original.atoms.map(atom => ({ ...atom, id: map(atom.id) })).reverse(),
    bonds: original.bonds.map(bond => ({ ...bond, from: map(bond.to), to: map(bond.from) })).reverse(),
    coordinates: [...layout(original)].map(([id, { x, y }]) => [map(id), { x: -y + 12, y: x + 31 }]),
  };
  assert.ok(equivalent(original, changed));
  assert.equal(analyze(original).formula, analyze(changed).formula);
  for (const [a, b] of [['CCCC', 'CC(C)C'], ['C=CCC', 'CC=CC'], ['CC', 'C=C'], ['C1CCC1', 'C=CCC']]) {
    assert.equal(equivalent(readSmiles(a), readSmiles(b)), false);
  }
});

test('normalizes Kekulé alternatives and separates optional stereo configurations', () => {
  assert.ok(equivalent(readSmiles('C1=CC=CC=C1'), readSmiles('C1C=CC=CC=1')));
  assert.ok(equivalent(readSmiles('c1ccc2ccccc2c1'), readSmiles('C1=CC=C2C=CC=CC2=C1')));
  for (const [a, b] of [
    ['C/C=C/C', 'C/C=C\\C'],
    ['C[C@H](CC)CCC', 'C[C@@H](CC)CCC'],
    ['C[C@H]1CCCC[C@H]1C', 'C[C@H]1CCCC[C@@H]1C'],
    ['C[C@H]1CCCC[C@@H]1C', 'C[C@@H]1CCCC[C@H]1C'],
  ]) {
    const left = readSmiles(a);
    const right = readSmiles(b);
    assert.ok(!equivalent(left, right));
    assert.ok(equivalent(left, right, false));
    assert.equal(layout(left).size, left.atoms.length);
    const relabeled = {
      atoms: left.atoms.map(atom => ({ ...atom, id: atom.id + 50 })).reverse(),
      bonds: left.bonds.map(bond => ({ ...bond, from: bond.to + 50, to: bond.from + 50 })).reverse(),
    };
    assert.equal(structureId(left, true), structureId(relabeled, true));
  }
});

test('validates connectivity and valence, calculates DBE and recognizes ring topology', () => {
  const ethene = readSmiles('C=C');
  const disconnected = { ...ethene, bonds: [] };
  const pentavalent = readSmiles('C#CC');
  pentavalent.bonds[1].order = 2;
  assert.equal(graph(disconnected), null);
  assert.equal(graph(pentavalent), null);
  assert.equal(graph(readSmiles('CO')), null);
  assert.equal(analyze(readSmiles('C1CCCC1')).rings[0].ids.length, 5);
  assert.equal(analyze(readSmiles('C1CCCCCCC#1')).rings[0].ids.length, 8);
  assert.equal(analyze(readSmiles('C1CCCCCCC#1')).dbe, 3);
  assert.equal(viable(readSmiles('C1CCC#1')), false);
  for (const [smiles, kind] of [['C1CC2CCC1C2', 'bridged'], ['C1CCC2CCCCC2C1', 'fused'],
    ['C1CC2(CC1)CCCC2', 'spiro'], ['c1ccccc1-c2ccccc2', 'independent']]) {
    assert.ok(analyze(readSmiles(smiles)).topology.has(kind));
  }
  assert.equal(normalizeFormula('Ｈ₈Ｃ₄'), 'C4H8');
  assert.equal(normalizeFormula('C4H8O'), '');
});

test('names the supported parent and leaves unsupported names empty', () => {
  for (const [s, name] of [
    ['C', 'methane'], ['CC(C)C', '2-methylpropane'], ['CC(=C)CC', '2-methylbut-1-ene'],
    ['C=CC#C', 'but-1-en-3-yne'], ['CC=CC', 'but-2-ene'], ['C1CCCCCCC#1', 'cyclooctyne'],
    ['C1CC2CCC1C2', 'bicyclo[2.2.1]heptane'], ['C1CCC2CCCCC2C1', 'bicyclo[4.4.0]decane'],
    ['c1ccc2ccccc2c1', 'naphthalene'], ['c1ccc2cc3ccccc3cc2c1', 'anthracene'],
    ['c1ccc2c(c1)ccc1ccccc12', 'phenanthrene'], ['Cc1cc(C)ccc1', '1,3-dimethylbenzene'],
  ]) assert.equal(nameMolecule(readSmiles(s))?.en, name, s);
  assert.equal(nameMolecule(readSmiles('Cc1ccc2ccccc2c1')), null);
  assert.equal(nameMolecule(readSmiles('CC=CC')).ja, '2-ブテン');
});

test('fixed-seed generators reach all categories, validate and suppress repeats', () => {
  for (const level of Object.keys(levels)) {
    const options = defaults(level);
    const play = seed => {
      const generator = createGenerator(options, randomSource(seed));
      return Array.from({ length: 20 }, () => generator.next('formula'));
    };
    const questions = play(42);
    assert.equal(questions.filter(Boolean).length, questions.length, level);
    assert.deepEqual(questions.map(q => q.key), play(42).map(q => q.key));
    assert.equal(new Set(questions.map(q => q.key)).size, questions.length);
    assert.ok(questions.every(q => inRange(q.structure, analyze(q.structure), options)));
  }
  for (const [i, kind] of Object.keys(categories).entries()) {
    const options = defaults('extension');
    for (const key of Object.keys(options.weights)) options.weights[key] = Number(key === kind);
    const generator = createGenerator(options, randomSource(100 + i));
    const generated = Array.from({ length: 7 }, () => generator.next('formula')).filter(Boolean);
    assert.ok(generated.length >= 4, kind);
    assert.ok(generated.every(q => q.categories.includes(kind)), kind);
  }
});

test('supports all answer modes and isomer duplicate detection', () => {
  const opts = defaults('intermediate');
  for (const mode of ['mixed', 'formula', 'build', 'naming', 'formulaBuild', 'isomers', 'classify', 'dbe']) {
    const questions = prepareQuestions(opts, mode, 4, {}, randomSource(2));
    assert.equal(questions.length, 4, mode);
    for (const q of questions) {
      const answers = {
        formula: q.formula, build: q.structure, naming: q.names?.en, formulaBuild: q.structure,
        isomers: q.structure, classify: q.categories?.slice(0, 1), dbe: String(q.dbe),
      };
      const answer = judge(q, answers[q.type]);
      assert.equal(answer.correct, true, q.type);
      if (q.type === 'isomers') assert.match(judge(q, q.structure, new Set([answer.id])).hint, /すでに/);
    }
  }
  const benzene = readSmiles('Cc1ccccc1');
  const question = { type: 'naming', structure: benzene, names: nameMolecule(benzene) };
  assert.ok(judge(question, 'トルエン').correct);
  assert.equal(judge(question, 'トルエン', new Set(), false).correct, undefined);
});

test('enumerates small connected carbon graphs without duplicate IDs', () => {
  const structures = enumerate(5);
  assert.equal(new Set(structures.map(structure => structureId(structure))).size, structures.length);
  assert.equal(structures.filter(structure => analyze(structure).formula === 'C5H12').length, 3);
  assert.equal(enumerate(6).length, 0);
  assert.equal(inventory(defaults(), 'exact').unique, 31);
});

test('limits structurally different questions with the same displayed formula', () => {
  const opts = defaults('basic');
  opts.minCarbon = opts.maxCarbon = 4;
  opts.weights = { alkane: 1 };
  const first = prepareQuestions(opts, 'formulaBuild', 20, {}, randomSource(7));
  assert.equal(first.length, 1);
  assert.equal(first[0].formula, 'C4H10');
  const history = { [first[0].key]: { ...first[0], at: Date.now() } };
  assert.equal(prepareQuestions(opts, 'formulaBuild', 1, history, randomSource(7)).length, 0);
});
