import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bank, edge, equivalent, formula, graph, hydrocarbons } from '../chemistry.js';

const question = name => bank.find(item => item.name === name);

test('出題データは価数を満たし、代表的な構造の分子式が一致する', () => {
  for (const item of bank) {
    assert.ok(graph(item), item.name);
    assert.ok(equivalent(item, item), item.name);
  }
  for (const item of hydrocarbons) assert.ok(item.nodes.every(([, atom]) => atom === 'C'), item.name);
  const expected = new Map([
    ['アセチレン（エチン）', 'C2H2'],
    ['ブタ-1-エン-3-イン', 'C4H4'],
    ['シクロプロパン', 'C3H6'],
    ['シクロオクチン', 'C8H12'],
    ['デカリン（立体配置の指定なし）', 'C10H18'],
    ['スチレン', 'C8H8'],
    ['アントラセン', 'C14H10'],
    ['プロパン-1,3-ジオール', 'C3H8O2'],
  ]);
  for (const [name, molecularFormula] of expected) assert.equal(formula(question(name)), molecularFormula, name);
});

test('採点は配置に依存せず、旧形式の単結合も受け付ける', () => {
  const answer = { nodes: [[0, 'C'], [33, 'C']], links: [[33, 0]] };
  assert.equal(formula(answer), 'C2H6');
  assert.ok(equivalent(answer, question('エタン')));
  assert.ok(!equivalent(answer, question('エテン')));
  assert.equal(graph({ ...answer, links: [[0, 33, 3], [33, 0, 1]] }), null);
  assert.equal(graph({ nodes: [...answer.nodes, [8, 'C']], links: [[0, 33, 3], [33, 8, 2]] }), null);
  assert.equal(graph({ nodes: [[0, 'C'], [33, 'Cl']], links: [[0, 33, 2]] }), null);
});

test('芳香族の別のケクレ式は同じ構造として扱い、同じ分子式の異性体は区別する', () => {
  const ortho = question('1,2-ジメチルベンゼン');
  const aromatic = new Set(ortho.aromatic);
  const alternate = {
    nodes: ortho.nodes,
    links: ortho.links.map(([a, b, order]) => [a, b, aromatic.has(edge(a, b)) ? 3 - order : order]),
  };
  assert.ok(equivalent(alternate, ortho));
  assert.ok(!equivalent(alternate, question('1,3-ジメチルベンゼン')));
  assert.ok(!equivalent(alternate, question('1,4-ジメチルベンゼン')));
  assert.ok(!equivalent(question('ブタ-1-エン'), question('ブタ-2-エン（立体配置の指定なし）')));
});
