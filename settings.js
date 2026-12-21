import { categories } from './molecular-engine.js';
import { defaults, levels, settingFields, settingsFor } from './generator.js';
import { button, element } from './molecular-board.js';

const settingsKey = 'kagakupazuru.generator.v1';
const historyKey = 'kagakupazuru.history.v1';
const levelKey = 'kagakupazuru.level';

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, data) {
  try { localStorage.setItem(key, JSON.stringify(data)); } catch {}
}

export function levelHistory(level) {
  return read(historyKey, {})[level] ?? {};
}

export function record(level, question, misses) {
  const all = read(historyKey, {});
  const history = all[level] ?? {};
  const { key, id, type: mode, structure, categories } = question;
  const prior = history[key];
  history[key] = {
    key, id, mode, structure, categories, at: Date.now(),
    presented: (prior?.presented ?? 0) + 1, missed: misses > 0,
    misses: (prior?.misses ?? 0) + misses,
  };
  all[level] = Object.fromEntries(Object.entries(history).sort((a, b) => b[1].at - a[1].at).slice(0, 200));
  save(historyKey, all);
}

export function runWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./generator-worker.js', import.meta.url), { type: 'module' });
    const finish = () => worker.terminate();
    worker.addEventListener('message', ({ data: response }) => {
      finish();
      if (response.error) reject(new Error(response.error));
      else resolve(response.result);
    }, { once: true });
    worker.addEventListener('error', error => {
      finish();
      reject(Error(error.message || '出題エンジンを起動できませんでした。'));
    }, { once: true });
    worker.postMessage(data);
  });
}

function labeled(label, control) {
  const wrapper = element('label', label);
  wrapper.append(control);
  return wrapper;
}
function numeric(label, current, min, max) {
  const control = element('input');
  control.type = 'number';
  control.value = current;
  control.min = min;
  control.max = max;
  control.required = true;
  return labeled(label, control);
}
function checkbox(label, current) {
  const control = element('input');
  control.type = 'checkbox';
  control.checked = current;
  const wrapper = element('label', undefined, 'check-label');
  wrapper.append(control, element('span', label));
  return wrapper;
}

export function setupSettings(levelInput, panel) {
  let saved = read(settingsKey, {});
  for (const [key, label] of Object.entries(levels)) {
    const option = element('option', key === 'extension' ? label + '（大学・発展）' : label + '（高校化学）');
    option.value = key;
    levelInput.append(option);
  }
  const previous = read(levelKey, 'basic');
  levelInput.value = Object.hasOwn(levels, previous) ? previous : 'basic';
  let settings = settingsFor(levelInput.value, saved[levelInput.value]);
  const fields = new Map();
  const weights = new Map();
  let stereo;
  let aliases;
  const report = element('div', undefined, 'inventory');
  report.setAttribute('role', 'status');
  let calculating = false;

  function update() {
    report.replaceChildren();
    const changes = { weights: Object.fromEntries([...weights].map(([key, input]) => [key, input.valueAsNumber])) };
    for (const [key, input] of fields) changes[key] = input.valueAsNumber;
    changes.stereo = stereo.checked;
    changes.aliases = aliases.checked;
    settings = settingsFor(levelInput.value, changes);
    if ([...fields.values(), ...weights.values()].every(input => input.validity.valid) && valid()) {
      saved[levelInput.value] = settings;
      save(settingsKey, saved);
    }
  }

  function valid() {
    const invalid = [...fields.values(), ...weights.values()].some(input => !input.validity.valid);
    const swapped = settings.minCarbon > settings.maxCarbon || settings.minRing > settings.maxRing;
    const empty = Object.values(settings.weights).every(weight => !weight);
    if (invalid) report.textContent = '各数値を設定欄の範囲内で入力してください。';
    else if (swapped) report.textContent = '下限は上限以下にしてください。';
    else if (empty) report.textContent = '出題する分類の重みを1以上にしてください。';
    return !invalid && !swapped && !empty;
  }

  function render() {
    fields.clear();
    weights.clear();
    report.replaceChildren();
    const grid = element('div', undefined, 'settings admin-grid');
    for (const [key, [label, min, max]] of Object.entries(settingFields)) {
      const wrapper = numeric(label, settings[key], min, max);
      fields.set(key, wrapper.querySelector('input'));
      grid.append(wrapper);
    }
    const group = element('fieldset', undefined, 'weight-card');
    group.append(element('legend', '分類ごとの出題の重み（0で除外）'));
    const choices = element('div', undefined, 'settings admin-grid');
    for (const [key, label] of Object.entries(categories)) {
      const wrapper = numeric(label, settings.weights[key], 0, 100);
      weights.set(key, wrapper.querySelector('input'));
      choices.append(wrapper);
    }
    group.append(choices);
    const stereoBox = checkbox('立体異性体を含める', settings.stereo);
    stereo = stereoBox.querySelector('input');
    const aliasesBox = checkbox('命名で慣用名も受理する', settings.aliases);
    aliases = aliasesBox.querySelector('input');
    const actions = element('div', undefined, 'actions');
    actions.append(button('この難易度の初期値に戻す', () => {
      settings = defaults(levelInput.value);
      saved[levelInput.value] = settings;
      save(settingsKey, saved);
      render();
    }), button('全数を集計（C₁〜C₅）', () => calculate('exact')),
    button('500問を試行して推定', () => calculate('sample')));
    panel.replaceChildren(grid, stereoBox, aliasesBox, group, actions, report);
  }

  async function calculate(mode) {
    if (calculating || !valid()) return;
    calculating = true;
    const level = levelInput.value;
    const current = settings;
    report.textContent = '集計中…';
    try {
      const data = await runWorker({ kind: 'inventory', mode, settings, count: 500, seed: 42 });
      if (levelInput.value !== level || current !== settings) return;
      const heading = mode === 'exact'
        ? `${levels[level]}：条件内のC₁〜C₅の固有構造 ${data.unique}件（立体配置を除く）`
        : `${levels[level]}：${data.trials}問の試行で確認した固有構造 ${data.unique}件`;
      report.replaceChildren(element('p', heading));
      if (mode === 'sample') {
        const { attempts, rejected, duplicates, named, accepted, elapsed } = data.totals;
        const percent = (amount, total) => (100 * amount / Math.max(total, 1)).toFixed(1) + '%';
        report.append(element('p', `推定下限 ${data.lowerEstimate}件（シード ${data.seed}、20問ごとに重複履歴をリセット。生成の偏りにより変動）`),
          element('p', `出題成功 ${percent(accepted, data.trials)}・棄却 ${percent(rejected, attempts)}・重複 ${percent(duplicates, attempts)}・命名成功 ${percent(named, accepted)}・${(elapsed / data.trials).toFixed(2)}ms/問`));
      } else {
        report.append(element('p', '原子価と連結性を満たす構造を列挙し、設定範囲と出題用の環の条件で絞りました。'));
      }
      const list = element('ul');
      for (const [carbon, count] of Object.entries(data.byCarbon)) list.append(element('li', `炭素${carbon}個 ${count}件`));
      for (const [kind, count] of Object.entries(data.byCategory)) list.append(element('li', `${categories[kind]} ${count}件`));
      report.append(list);
    } catch {
      report.textContent = '問題数を集計できませんでした。もう一度お試しください。';
    } finally {
      calculating = false;
    }
  }
  panel.addEventListener('change', update);
  levelInput.addEventListener('change', () => {
    save(levelKey, levelInput.value);
    settings = settingsFor(levelInput.value, saved[levelInput.value]);
    render();
  });
  render();
  return { value: () => settings, valid };
}
