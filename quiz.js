import { analyze, categories, equivalent, hasStereo, normalizeFormula, structureId } from './molecular-engine.js';
import { createGenerator, viable } from './generator.js';
import { poolFor } from './inventory.js';
import { normalizeName } from './naming.js';

export const typeLabels = {
  mixed: '分子式と構造を交互に', formula: '分子式を当てる', build: '名前から構造を作る',
  naming: '化合物の名前を当てる', formulaBuild: '分子式から構造を作る',
  isomers: '構造異性体を列挙する', classify: '炭化水素を分類する', dbe: '不飽和度を求める',
};

export const drawingModes = ['build', 'formulaBuild', 'isomers'];
export const formulaPrompt = (type, index) => ['formulaBuild', 'isomers'].includes(type) || (type === 'dbe' && index % 2 === 1);

function isomerQuestions(settings, count, history, random) {
  const expires = Date.now() - settings.avoidDays * 86_400_000;
  const latest = Object.values(history).sort((a, b) => b.at - a.at)[0]?.key;
  const keys = [...poolFor(settings)].filter(([, structures]) => structures.length > 1)
    .map(([formula, structures]) => ({
      key: 'isomers:' + formula, id: formula, formula, kind: 'isomers', names: null, structure: structures[0],
      allowed: structures.map(structure => structureId(structure)), total: structures.length, sort: random(),
    })).filter(item => item.key !== latest);
  keys.sort((a, b) => Number(history[a.key]?.at > expires) - Number(history[b.key]?.at > expires) || a.sort - b.sort);
  return keys.slice(0, count).map(({ sort, ...question }) => ({ ...question, type: 'isomers' }));
}

export function prepareQuestions(settings, mode, count, history = {}, random = Math.random) {
  if (mode === 'isomers') return isomerQuestions(settings, count, history, random);
  const generator = createGenerator(settings, random, history);
  const questions = [];
  for (let index = 0; index < count; index++) {
    const type = mode === 'mixed' ? (index % 2 ? 'build' : 'formula') : mode;
    const keyFor = formulaPrompt(type, index) ? data => type + ':formula:' + data.formula : undefined;
    const question = generator.next(type, keyFor);
    if (!question) break;
    questions.push({ ...question, type });
  }
  return questions;
}

export function judge(question, answer, seen = new Set(), aliases = true) {
  const { type, structure, names, formula, dbe } = question;
  let correct = false;
  if (type === 'formula') correct = normalizeFormula(answer) === formula;
  if (type === 'naming') {
    const accepted = aliases ? [...names.systematic, ...names.aliases] : names.systematic;
    correct = accepted.some(name => normalizeName(name) === normalizeName(answer));
  }
  if (type === 'classify') {
    // Each listed classification is a valid answer where the categories overlap.
    correct = Array.isArray(answer) && answer.length > 0 && answer.length <= Object.keys(categories).length &&
      answer.every(kind => question.categories.includes(kind));
  }
  if (type === 'dbe') correct = typeof answer === 'string' && /^\d{1,2}$/.test(answer) && Number(answer) === dbe;
  if (drawingModes.includes(type)) {
    const data = analyze(answer);
    if (!data) return { hint: '原子価が4以内で、すべての炭素がつながっているか確認してください。' };
    if (data.formula !== formula) return { hint: '結合次数と暗黙の水素数を確認してください。' };
    if (type === 'build') {
      correct = equivalent(answer, structure);
      if (!correct && hasStereo(structure) && equivalent(answer, structure, false)) {
        return { hint: '炭素のつながりは合っています。指定された立体配置を確認してください。' };
      }
      if (!correct) return { hint: '主鎖や環の形、多重結合・置換基の位置を確認してください。' };
    }
    if (type === 'formulaBuild') correct = viable(answer, data);
    if (type === 'isomers') {
      if (!question.allowed.includes(data.id)) return { hint: 'この難易度の集計範囲に含まれる構造を入力してください。' };
      if (seen.has(data.id)) return { hint: '同じ構造をすでに回答しています。' };
      return { correct: true, id: data.id, complete: seen.size + 1 === question.total };
    }
  }
  return correct ? { correct, complete: true } : { hint: 'もう一度考えてみましょう。時間内は再回答できます。' };
}
