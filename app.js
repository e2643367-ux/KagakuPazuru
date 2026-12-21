import { categories, hasStereo } from './molecular-engine.js';
import { drawingModes, formulaPrompt, judge, typeLabels } from './quiz.js';
import { levelHistory, record, runWorker, setupSettings } from './settings.js';
import { diagram, editor } from './molecular-board.js';

import { bank, equivalent, formula, graph, normalizeFormula } from './chemistry.js';
import { button, diagram as gridDiagram, editor as gridEditor, element } from './board.js';
import { createRoom, firebaseConfigured, isRoomCode, requestJoin, roomLifetime } from './firebase-signaling.js';
import { decode, encode, inviteCode, newPeer, receive, send, signal } from './lan.js';

const byId = id => document.getElementById(id);
const home = byId('home');
const lobby = byId('lobby');
const match = byId('match');
const parts = [home, lobby, match];
const settingsUI = setupSettings(byId('level'), byId('generation-settings'));
for (const [key, label] of Object.entries(typeLabels)) {
  const option = element('option', label);
  option.value = key;
  byId('mode').append(option);
}
const scope = byId('scope');
const modeInput = byId('mode');
const classicModes = ['mixed', 'formula', 'build'];
function updateScope() {
  const classic = classicModes.includes(modeInput.value);
  if (!classic) scope.value = 'hydrocarbons';
  scope.querySelector('[value="all"]').disabled = !classic;
  byId('level').closest('label').hidden = scope.value === 'all';
  byId('generation-settings').closest('details').hidden = scope.value === 'all';
}
scope.addEventListener('change', updateScope);
modeInput.addEventListener('change', updateScope);
updateScope();
const back = () => { location.href = location.pathname; };
const homeLink = () => button('ホームに戻る', back);
function show(section, ...children) {
  if (children.length) section.replaceChildren(...children);
  for (const part of parts) part.hidden = part !== section;
}
function title(heading, detail, ...controls) {
  const header = element('div', undefined, 'section-head');
  const copy = element('div');
  copy.append(element('h1', heading), element('p', detail));
  header.append(copy, ...controls);
  return header;
}
function card(heading) {
  const block = element('section', undefined, 'card');
  block.append(element('h2', heading));
  return block;
}
function codeField(label, text, editable = false) {
  const wrapper = element('label', label);
  const field = element('textarea');
  field.rows = 2;
  field.readOnly = !editable;
  field.value = text;
  wrapper.append(field);
  return { wrapper, field };
}
function copyAction(field, text) {
  return button(text, async event => {
    const control = event.currentTarget;
    try {
      await navigator.clipboard.writeText(field.value);
      control.textContent = 'コピーしました';
    } catch {
      field.focus();
      field.select();
      control.textContent = '選択済み・手動でコピー';
    }
  });
}
function status(text, className = 'muted') {
  const note = element('p', text, className);
  note.setAttribute('role', 'status');
  return note;
}

byId('guide').onclick = () => document.querySelector('dialog').showModal();

const rounds = byId('rounds');
const [minus, plus] = document.querySelectorAll('.stepper button');
function updateLimits() {
  minus.disabled = rounds.valueAsNumber <= Number(rounds.min);
  plus.disabled = rounds.valueAsNumber >= Number(rounds.max);
}
minus.onclick = () => { rounds.stepDown(); updateLimits(); };
plus.onclick = () => { rounds.stepUp(); updateLimits(); };
rounds.addEventListener('input', updateLimits);
updateLimits();

const roles = document.querySelectorAll('.roles button');
function chooseRole(id) {
  for (const role of roles) {
    const target = role.getAttribute('aria-controls');
    role.setAttribute('aria-pressed', target === id);
    byId(target).classList.toggle('inactive', target !== id);
  }
}
for (const role of roles) role.onclick = () => chooseRole(role.getAttribute('aria-controls'));

function rankTable(rows, ownId) {
  if (!rows.length) return element('p', '参加者が接続するとここに表示されます。', 'muted');
  const table = element('table', undefined, 'rank');
  const header = table.createTHead().insertRow();
  for (const label of ['順位', 'プレイヤー', '正解', '得点']) {
    const cell = element('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  let rank = 1;
  rows.forEach((entry, index) => {
    const prior = rows[index - 1];
    if (prior && (prior.score !== entry.score || prior.correct !== entry.correct)) rank = index + 1;
    const row = body.insertRow();
    row.insertCell().textContent = rank;
    row.insertCell().textContent = entry.name + (entry.id === ownId ? '（自分）' : '') + (entry.online ? '' : '（切断）');
    row.insertCell().textContent = entry.correct + '問';
    row.insertCell().textContent = entry.score + '点';
  });
  return table;
}

let clock = null;
function stopClock() {
  clearInterval(clock);
  clock = null;
}

function startClock(label, progress, getRemaining) {
  stopClock();
  function refresh() {
    const remaining = getRemaining();
    label.textContent = `残り ${Math.ceil(remaining / 1000)}秒`;
    label.classList.toggle('urgent', remaining <= 10000);
    progress.value = remaining;
  }
  refresh();
  clock = setInterval(refresh, 150);
}

function hostGame(questions, seconds, level, settings, solo, requestedCount) {
  const roundCount = questions.length;
  const players = new Map();
  const invites = new Map();
  const self = solo ? { id: 'solo', name: 'あなた', online: true, correct: 0, score: 0 } : null;
  if (self) players.set(self.id, self);
  let soloEntry;
  let phase = 'lobby';
  let round = -1;
  let endAt = 0;
  let deadline = null;
  let nextTimer = null;
  let slots;
  let dashboard;
  let start;
  let add;
  let stopFirebaseLobby;
  const duration = seconds * 1000;
  const online = () => [...players.values()].filter(player => player.online);
  const standings = () => [...players.values()]
    .map(({ id, name, score, correct, online }) => ({ id, name, score, correct, online }))
    .sort((a, b) => b.score - a.score || b.correct - a.correct || a.name.localeCompare(b.name, 'ja'));
  const remaining = () => Math.max(0, endAt - Date.now());
  const current = () => questions[round];
  const roundType = () => current()?.type;
  const solution = () => {
    const { structure, names, formula, categories, dbe, type, total, legacy } = current();
    const reveal = { structure, names, formula, categories, dbe, type, total, legacy };
    return legacy ? { ...structure, ...reveal } : reveal;
  };

  function snapshot(player) {
    return {
      kind: 'state', phase, round, roundCount, mode: roundType(), duration, remaining: remaining(), rows: standings(),
      solved: player.solved, reveal: phase === 'review' || phase === 'final' ? solution() : null,
      stereo: roundType() === 'build' && !current().legacy && hasStereo(current().structure),
      legacy: current()?.legacy,
      found: player.found?.size, total: current()?.total,
    };
  }
  function broadcast() {
    for (const player of online()) send(player.channel, snapshot(player));
  }

  function updateLobby() {
    if (phase !== 'lobby') return;
    dashboard.replaceChildren(element('h2', `接続済み ${online().length}人`), rankTable(standings()));
    start.disabled = !online().length;
    add.disabled = invites.size >= 20;
  }

  function updateMatch() {
    if (phase !== 'play') return;
    const rankings = byId('host-ranks');
    const tally = byId('host-tally');
    rankings.replaceChildren(rankTable(standings()));
    tally.textContent = `正解 ${online().filter(player => player.solved).length} / ${online().length}人`;
  }

  function finishIfSolved() {
    if (phase !== 'play') return;
    if (online().length && online().every(player => player.solved)) {
      clearTimeout(nextTimer);
      nextTimer = setTimeout(closeRound, 450);
    }
  }

  function addPlayer(invite, name) {
    if (phase !== 'lobby' || players.has(invite.id)) return;
    const player = { id: invite.id, name, channel: invite.channel, online: true, correct: 0, score: 0, solved: false, lastAttempt: 0 };
    players.set(invite.id, player);
    invite.onConnected?.();
    invite.block.replaceChildren(element('h3', name), element('span', '接続済み', 'chip'));
    updateLobby();
    broadcast();
  }

  function handleAnswer(player, message) {
    if (phase !== 'play' || message.round !== round || remaining() === 0 || player.solved) return;
    function reply(text) {
      if (player === self) soloEntry.feedback.textContent = text;
      else send(player.channel, { kind: 'feedback', round, text });
    }
    const now = Date.now();
    if (now - player.lastAttempt < 220) {
      reply('少し待ってからもう一度送信してください。');
      return;
    }
    player.lastAttempt = now;
    const question = current();
    const result = question.legacy ? judgeGrid(question, message.answer) : judge(question, message.answer, player.found, settings.aliases);
    if (!result.correct) {
      player.misses++;
      reply(result.hint);
      return;
    }
    const points = 100 + Math.floor(50 * remaining() / duration);
    if (result.id) player.found.add(result.id);
    player.score += points;
    player.solved = result.complete;
    if (result.complete) player.correct++;
    const progress = result.id ? `（${player.found.size} / ${current().total}構造）` : '';
    reply(`正解！ +${points}点${progress}`);
    if (player === self) soloEntry.update(snapshot(player));
    updateMatch();
    broadcast();
    finishIfSolved();
  }

  function bindInvite(id, block, name, onConnected) {
    const peer = newPeer();
    const channel = peer.createDataChannel('arena');
    const invite = { id, peer, channel, block, onConnected };
    invites.set(id, invite);
    receive(channel, message => {
      if (message.kind === 'hello' && typeof message.name === 'string' && message.name.trim()) {
        addPlayer(invite, name || message.name.trim().slice(0, 20));
      }
      const player = players.get(id);
      if (player?.online && message.kind === 'answer') handleAnswer(player, message);
    });
    channel.addEventListener('close', () => {
      const player = players.get(id);
      if (player) {
        player.online = false;
        if (phase === 'lobby') {
          players.delete(id);
          invites.delete(id);
          block.remove();
        }
        updateLobby();
        updateMatch();
        if (phase === 'review' || phase === 'final') paintResults();
        broadcast();
        finishIfSolved();
      }
    });
    updateLobby();
    return invite;
  }

  async function addInvite() {
    if (phase !== 'lobby' || invites.size >= 20) return;
    const block = element('div', undefined, 'slot');
    const note = status('参加リンクを作成中…');
    block.append(note);
    slots.append(block);
    let peer;
    const id = crypto.randomUUID();
    try {
      const invite = bindInvite(id, block);
      const { channel } = invite;
      peer = invite.peer;
      const remove = button('招待を取り消す', () => {
        invites.delete(id);
        peer.close();
        block.remove();
        updateLobby();
      });
      block.append(remove);
      const description = await signal(peer, 'offer');
      if (!invites.has(id) || phase !== 'lobby') return;
      const url = new URL(location.pathname, location.origin);
      url.hash = new URLSearchParams({ join: await encode({ id, description }) }).toString();
      const link = codeField('参加リンク', url.href);
      const response = codeField('参加者から届いた返信コード', '', true);
      const apply = button('返信コードで接続', async () => {
        apply.disabled = true;
        note.textContent = '接続中…';
        try {
          const data = await decode(response.field.value.trim(), 'answer');
          if (data.id !== id) throw new Error('この参加リンクに対応する返信コードを貼り付けてください。');
          await peer.setRemoteDescription(data.description);
          setTimeout(() => {
            if (channel.readyState !== 'open' && block.isConnected && phase === 'lobby') {
              note.textContent = '接続できませんでした。同じWi-Fiを確認し、新しい参加リンクでもう一度お試しください。';
            }
          }, 12000);
        } catch (error) {
          note.textContent = error.message;
          apply.disabled = false;
        }
      }, 'primary dark');
      note.textContent = 'リンクを参加者1人に送り、届いた返信コードを入力してください。';
      block.replaceChildren(note, link.wrapper, copyAction(link.field, '参加リンクをコピー'), response.wrapper, apply, remove);
    } catch (error) {
      if (!block.isConnected) return;
      peer?.close();
      invites.delete(id);
      block.replaceChildren(status(error.message, 'error'), button('閉じる', () => block.remove()));
      updateLobby();
    }
  }

  async function showFirebaseLobby(contacts) {
    const section = element('section', undefined, 'room-invite');
    const note = status('参加コードを準備しています…');
    section.append(note);
    contacts.querySelector('h2').after(section);
    let room;
    try {
      room = await createRoom();
    } catch (error) {
      note.textContent = error.message || '参加コードを作成できませんでした。';
      return;
    }
    if (phase !== 'lobby') {
      await room.close().catch(() => {});
      return;
    }
    const code = element('input', undefined, 'room-code');
    code.readOnly = true;
    code.value = room.code;
    code.setAttribute('aria-label', '参加コード');
    note.textContent = '参加者にこのコードを伝えてください。有効期限は15分です。';
    const requests = element('div');
    section.append(code, copyAction(code, '参加コードをコピー'), requests);
    const pending = new Map();
    function discard(id) {
      const entry = pending.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(id);
      if (players.has(id)) return;
      invites.get(id)?.peer.close();
      invites.delete(id);
      entry.block.remove();
      updateLobby();
    }
    function failed(id) {
      note.textContent = '接続できなかった参加者がいます。同じWi-Fiを確認し、もう一度参加してください。';
      discard(id);
      room.remove(id).catch(() => {});
    }
    const unwatch = room.watchMembers(members => {
      if (phase !== 'lobby') return;
      for (const id of pending.keys()) {
        if (!members[id]) discard(id);
      }
      for (const [id, member] of Object.entries(members)) {
        if (member.rejected || players.has(id)) continue;
        const previous = pending.get(id);
        if (previous) {
          const invite = invites.get(id);
          if (invite && member.answer && !previous.applying) {
            previous.applying = true;
            invite.peer.setRemoteDescription({ type: 'answer', sdp: member.answer }).catch(() => failed(id));
          }
          continue;
        }
        const name = member.name;
        const block = element('div', undefined, 'slot');
        const request = element('h3', name);
        const actions = element('div', undefined, 'actions');
        const approve = button('承認', async () => {
          if (phase !== 'lobby') return;
          if (invites.size >= 20) {
            note.textContent = '接続できる参加者は最大20人です。';
            return;
          }
          actions.replaceChildren(status('接続中…'));
          try {
            const invite = bindInvite(id, block, name, () => {
              discard(id);
              room.remove(id).catch(() => {});
            });
            const offer = await signal(invite.peer, 'offer');
            if (!pending.has(id) || phase !== 'lobby') return;
            await room.offer(id, offer.sdp);
            if (pending.get(id) === entry) entry.timer = setTimeout(() => failed(id), 20000);
          } catch {
            failed(id);
          }
        }, 'primary');
        const reject = button('拒否', async () => {
          reject.disabled = true;
          approve.disabled = true;
          try {
            await room.reject(id);
            discard(id);
          } catch {
            failed(id);
          }
        });
        actions.append(approve, reject);
        block.append(request, actions);
        const entry = { block };
        pending.set(id, entry);
        requests.append(block);
      }
    }, () => {
      note.textContent = '参加受付サービスとの接続が切れました。';
    });
    const expiration = setTimeout(() => {
      stopFirebaseLobby();
      note.textContent = '参加コードの有効期限が切れました。';
      code.value = '';
    }, roomLifetime);
    stopFirebaseLobby = () => {
      clearTimeout(expiration);
      unwatch();
      for (const id of pending.keys()) discard(id);
      room.close().catch(() => {});
      stopFirebaseLobby = null;
    };
  }

  function showLobby() {
    const layout = element('div', undefined, 'match-grid');
    const contacts = card('参加者を招待');
    if (!firebaseConfigured) contacts.append(element('p', '参加者ごとに新しいリンクを発行します。'));
    add = button('参加リンクを発行', addInvite, 'primary');
    slots = element('div');
    if (firebaseConfigured) {
      const manual = element('details', undefined, 'manual-invite');
      manual.append(element('summary', '参加リンクで招待する'), add, slots);
      contacts.append(manual);
    } else {
      contacts.append(add, slots);
    }
    dashboard = card('接続済み');
    start = button('第1ラウンドを始める', () => {
      if (!online().length) return;
      stopFirebaseLobby?.();
      for (const [id, invite] of invites) if (!players.has(id)) invite.peer.close();
      beginRound();
    }, 'primary dark');
    layout.append(contacts, dashboard);
    const notice = roundCount < requestedCount ? status(`設定範囲で生成できた${roundCount}問で対戦します。`) : '';
    show(lobby, title('対戦ロビー', `ホスト画面 / 全${roundCount}ラウンド / 1問${seconds}秒`, start), notice, layout);
    updateLobby();
    if (firebaseConfigured) showFirebaseLobby(contacts);
  }

  function beginRound() {
    round++;
    phase = 'play';
    endAt = Date.now() + duration;
    for (const player of players.values()) {
      player.solved = false;
      player.lastAttempt = 0;
      player.found = new Set();
      player.misses = 0;
    }
    paintRound();
    broadcast();
    deadline = setTimeout(closeRound, duration);
  }

  function paintRound() {
    const timer = element('span', '', 'timer');
    const block = card(typeLabels[roundType()]);
    const progress = element('progress', undefined, 'progress');
    progress.max = duration;
    block.append(progress);
    const prompt = element('div', undefined, 'prompt');
    const question = current();
    if (roundType() === 'build') {
      prompt.append(element('div', question.names.ja, 'prompt-name'));
    } else if (formulaPrompt(roundType(), round)) {
      prompt.append(element('div', chemicalText(question.formula), 'prompt-name'));
    } else {
      prompt.append((question.legacy ? gridDiagram : diagram)(question.structure));
      if (roundType() === 'formula') {
        block.append(element('p', question.legacy ? '二重結合は2本、三重結合は3本です。炭素の残りの結合と、OHの水素を数えます。' : '炭素の残りの結合は水素で埋まります。', 'muted'));
      }
    }
    block.append(prompt);
    if (solo) {
      soloEntry = answerEntry(snapshot(self), answer => handleAnswer(self, { round, answer }));
      block.append(soloEntry.form);
      if (round === 0 && roundCount < requestedCount) {
        block.append(status(`設定範囲で生成できた${roundCount}問で練習します。`));
      }
    }
    block.append(button('このラウンドを締め切る', closeRound));
    const ranking = card('途中経過');
    const tally = element('p');
    tally.id = 'host-tally';
    const rankings = element('div');
    rankings.id = 'host-ranks';
    ranking.append(tally, rankings);
    const layout = element('div', undefined, 'match-grid');
    layout.append(block, ranking);
    show(match, title(`ラウンド ${round + 1} / ${roundCount}`, solo ? 'ひとりで練習' : 'ホスト画面', timer), layout);
    startClock(timer, progress, remaining);
    updateMatch();
  }

  function closeRound() {
    if (phase !== 'play') return;
    clearTimeout(deadline);
    clearTimeout(nextTimer);
    stopClock();
    phase = round + 1 === roundCount ? 'final' : 'review';
    if (!current().legacy) record(level, current(), [...players.values()].reduce((sum, player) => sum + player.misses + Number(!player.solved), 0));
    paintResults();
    broadcast();
  }

  function paintResults() {
    const next = phase === 'final' ? homeLink() : button('次のラウンドへ', beginRound, 'primary');
    showResults(snapshot({ solved: false }), null, next);
  }
  if (solo) beginRound();
  else showLobby();
}

function showResults(state, ownId, action) {
  stopClock();
  const final = state.phase === 'final';
  const ranking = card(final ? '総合ランキング' : '累計ランキング');
  ranking.append(rankTable(state.rows, ownId));
  const answer = card('正解');
  const solution = state.reveal;
  if (solution.names) {
    answer.append(element('p', [solution.names.ja, solution.names.en].filter(Boolean).join(' / ')));
    if (solution.names.aliases.length) answer.append(element('p', solution.names.aliases.join('・'), 'muted'));
  } else if (solution.name) {
    answer.append(element('p', solution.name));
  }
  answer.append(element('h3', chemicalText(solution.formula), 'result-title'));
  if (solution.type === 'classify') answer.append(element('p', solution.categories.map(kind => categories[kind]).join('・')));
  if (solution.type === 'dbe') answer.append(element('p', `不飽和度 ${solution.dbe}`));
  if (solution.type === 'isomers') answer.append(element('p', `設定範囲の構造異性体 ${solution.total}種（下図は一例）`));
  if (solution.type === 'formulaBuild') answer.append(element('p', '正解の一例'));
  const picture = element('div', undefined, 'prompt');
  if (solution.legacy || !solution.structure) picture.append(gridDiagram(solution.structure ?? solution));
  else picture.append(diagram(solution.structure));
  answer.append(picture);
  const layout = element('div', undefined, 'match-grid');
  layout.append(ranking, answer);
  const detail = final ? `全${state.roundCount}ラウンド終了` : `ラウンド ${state.round + 1} / ${state.roundCount}`;
  show(match, title(final ? '総合結果' : 'ラウンド結果', detail, action), layout);
}

function chemicalText(text) {
  return text.replace(/\d/g, number => '₀₁₂₃₄₅₆₇₈₉'[Number(number)]);
}

function answerEntry(state, submit) {
  const form = element('form', undefined, 'answer-form');
  const feedback = status('');
  const progress = state.mode === 'isomers' ? status('') : null;
  let value;
  let freezeBoard;
  if (drawingModes.includes(state.mode)) {
    const grid = state.legacy || !Object.hasOwn(state, 'stereo');
    const board = grid ? gridEditor() : editor({ stereo: state.stereo });
    freezeBoard = () => {
      board.lock?.();
      board.root.inert = true;
    };
    form.append(board.root);
    value = board.value;
  } else if (state.mode === 'classify') {
    const group = element('fieldset', undefined, 'weight-card');
    group.append(element('legend', '当てはまる分類を選ぶ'));
    const list = element('div', undefined, 'settings');
    for (const [key, category] of Object.entries(categories)) {
      const label = element('label', undefined, 'check-label');
      const input = element('input');
      input.type = 'checkbox';
      input.value = key;
      label.append(input, element('span', category));
      list.append(label);
    }
    group.append(list);
    form.append(group);
    value = () => [...group.querySelectorAll(':checked')].map(input => input.value);
  } else {
    const definition = {
      formula: ['分子式', '例：C4H10', 40],
      naming: ['化合物名（日本語・英語）', '例：2-メチルプロパン', 200],
      dbe: ['不飽和度', '例：1', 2],
    }[state.mode];
    const label = element('label', definition[0]);
    const input = element('input');
    input.placeholder = definition[1];
    input.maxLength = definition[2];
    if (state.mode === 'dbe') {
      input.inputMode = 'numeric';
      input.pattern = '[0-9]{1,2}';
    }
    input.required = true;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    label.append(input);
    form.append(label);
    value = () => input.value;
  }
  const sendAnswer = element('button', '答えを送信', 'primary');
  sendAnswer.type = 'submit';
  if (progress) form.append(progress);
  form.append(sendAnswer, feedback);
  form.addEventListener('submit', event => {
    event.preventDefault();
    submit(value());
  });
  const controls = [...form.querySelectorAll('button[type=submit],input')];
  function disable() {
    for (const control of controls) control.disabled = true;
    freezeBoard?.();
  }
  function update(next) {
    if (next.solved) disable();
    if (progress) progress.textContent = `発見 ${next.found ?? 0} / ${next.total}構造（設定範囲内）`;
  }
  update(state);
  return { form, feedback, update, disable };
}

function waitForOffer(join) {
  return new Promise((resolve, reject) => {
    let unwatch;
    let settled = false;
    const timeout = setTimeout(() => finish(null, new Error('参加受付の期限が切れました。')), roomLifetime);
    unwatch = join.watch(member => {
      if (!member || member.rejected) {
        finish(null, new Error('参加が承認されなかったか、参加受付が終了しました。'));
      } else if (member.offer) {
        finish({ type: 'offer', sdp: member.offer });
      }
    }, () => finish(null, new Error('参加受付が終了しました。')));
    if (settled) unwatch();
    function finish(offer, error) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      unwatch?.();
      if (error) reject(error);
      else resolve(offer);
    }
  });
}

async function clientGame(name, code, useFirebase = false) {
  const data = useFirebase ? null : await decode(code, 'offer');
  const peer = newPeer();
  let join;
  try {
    if (useFirebase) join = await requestJoin(code, name);
  } catch (error) {
    peer.close();
    throw error;
  }
  const playerId = join?.id || data.id;
  let channel;
  let state;
  let ranking;
  let responseEntry;
  let clientEndAt;
  let disconnected = false;
  let connectionTimer;
  const connectionNote = status(join ? 'ホストの承認を待っています…' : '返信コードを準備しています…');
  const connection = card(join ? '参加申請を送信しました' : '返信コードをホストに渡す');
  connection.append(connectionNote);
  show(lobby, title('部屋に接続', name, homeLink()), connection);

  function stopConnection() {
    if (disconnected) return;
    disconnected = true;
    clearTimeout(connectionTimer);
    stopClock();
    responseEntry?.disable();
    const note = status('ホストとの接続が切れました。', 'error');
    if (state?.phase === 'final' || state?.phase === 'review' || state?.phase === 'play') match.prepend(note);
    else if (state?.phase === 'lobby') lobby.prepend(note);
    else connectionNote.textContent = note.textContent;
  }

  peer.addEventListener('datachannel', event => {
    channel = event.channel;
    channel.addEventListener('open', () => {
      clearTimeout(connectionTimer);
      send(channel, { kind: 'hello', name });
    });
    channel.addEventListener('close', stopConnection);
    receive(channel, message => {
      if (message.kind === 'feedback' && message.round === state?.round && responseEntry) {
        responseEntry.feedback.textContent = message.text;
        return;
      }
      if (message.kind !== 'state' || !Array.isArray(message.rows)) return;
      const changed = state?.phase !== message.phase || state?.round !== message.round;
      state = message;
      if (state.phase === 'lobby') {
        show(lobby, title('対戦ロビー', `${name} / 接続済み`, homeLink()), playerLobby(state, playerId));
        return;
      }
      if (state.phase === 'review' || state.phase === 'final') {
        showResults(state, playerId, state.phase === 'final' ? homeLink() : element('span', '次のラウンドを待っています', 'chip'));
        responseEntry = null;
        return;
      }
      if (state.phase === 'play') {
        if (changed) paintRound();
        ranking.replaceChildren(rankTable(state.rows, playerId));
        responseEntry.update(state);
      }
    });
  });

  function paintRound() {
    clientEndAt = Date.now() + state.remaining;
    const timer = element('span', '', 'timer');
    const entry = card(typeLabels[state.mode]);
    entry.append(element('p', 'お題はホストの画面に表示されています。'));
    const progress = element('progress', undefined, 'progress');
    progress.max = state.duration;
    responseEntry = answerEntry(state, answer => {
      if (state.phase !== 'play' || state.solved || disconnected) return;
      if (Date.now() >= clientEndAt) {
        responseEntry.feedback.textContent = '回答時間が終了しました。';
        return;
      }
      if (!send(channel, { kind: 'answer', round: state.round, answer })) stopConnection();
    });
    entry.append(progress, responseEntry.form);
    const scores = card('途中経過');
    ranking = element('div');
    scores.append(ranking);
    const layout = element('div', undefined, 'match-grid');
    layout.append(entry, scores);
    show(match, title(`ラウンド ${state.round + 1} / ${state.roundCount}`, name, timer), layout);
    startClock(timer, progress, () => Math.max(0, clientEndAt - Date.now()));
  }

  try {
    const offer = join ? await waitForOffer(join) : data.description;
    await peer.setRemoteDescription(offer);
    const description = await signal(peer, 'answer');
    if (join) {
      connectionNote.textContent = 'ホストと接続しています…';
      connectionTimer = setTimeout(() => {
        peer.close();
        join.close().catch(() => {});
        connectionNote.textContent = '接続できませんでした。同じWi-Fiを確認してから再参加してください。';
        connectionNote.classList.add('error');
      }, 16000);
      await join.answer(description.sdp);
      return;
    }
    const field = codeField('返信コード', await encode({ id: data.id, description }));
    connectionNote.textContent = 'ホストが返信コードを入力すると、自動で対戦ロビーに切り替わります。';
    connection.append(field.wrapper, copyAction(field.field, '返信コードをコピー'), homeLink());
  } catch (error) {
    clearTimeout(connectionTimer);
    peer.close();
    join?.close().catch(() => {});
    connectionNote.textContent = error.message;
    connectionNote.classList.add('error');
  }
}

function playerLobby(state, id) {
  const players = card('参加者');
  players.append(element('p', `全${state.roundCount}ラウンド。ホストが始めると問題が表示されます。`), rankTable(state.rows, id));
  return players;
}

byId('open-practice').addEventListener('click', () => {
  const emptyHint = '炭素を置くと分子式が表示されます。';
  const result = status(emptyHint, 'practice-result');
  const byFormula = new Map();
  for (const question of bank) {
    const key = formula(question);
    if (!byFormula.has(key)) byFormula.set(key, []);
    byFormula.get(key).push(question);
  }
  const board = gridEditor({
    onChange(structure) {
      const molecularFormula = formula(structure);
      const known = byFormula.get(molecularFormula)?.find(question => equivalent(structure, question));
      const text = molecularFormula
        ? [known?.name, chemicalText(molecularFormula)].filter(Boolean).join('　')
        : structure.nodes.length ? '原子をすべてつなぐと分子式が表示されます。' : emptyHint;
      if (result.textContent !== text) result.textContent = text;
    },
  });
  const workspace = element('div', undefined, 'card practice-board');
  workspace.append(result, board.root);
  show(match, title('練習', '自由に分子を組み立てる', homeLink()), workspace);
});

function gridQuestions(count, mode) {
  const pool = [...bank];
  for (let index = pool.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [pool[index], pool[other]] = [pool[other], pool[index]];
  }
  return pool.slice(0, count).map((structure, index) => ({
    type: mode === 'mixed' ? (index % 2 ? 'build' : 'formula') : mode,
    structure, legacy: true, formula: formula(structure), names: { ja: structure.name, aliases: [] },
  }));
}

function judgeGrid(question, answer) {
  const build = question.type === 'build';
  if (build && !graph(answer)) {
    return { hint: 'すべての原子をつなぎ、結合の本数を確認してください。二重結合は2本、三重結合は3本として数えます。' };
  }
  if (build ? equivalent(answer, question.structure) : normalizeFormula(answer) === question.formula) {
    return { correct: true, complete: true };
  }
  return { hint: 'もう一度考えてみましょう。時間内は再回答できます。' };
}

byId('host-form').addEventListener('submit', async event => {
  event.preventDefault();
  const report = byId('host-status');
  report.hidden = false;
  const useGrid = scope.value === 'all';
  if (!useGrid && !settingsUI.valid()) {
    report.textContent = '出題範囲の設定を確認してください。';
    report.classList.add('error');
    return;
  }
  const buttons = [...event.currentTarget.querySelectorAll('[type=submit]')];
  const solo = event.submitter?.value === 'solo';
  const count = Number(byId('rounds').value);
  const seconds = Number(byId('seconds').value);
  const mode = byId('mode').value;
  const level = byId('level').value;
  const settings = settingsUI.value();
  for (const button of buttons) button.disabled = true;
  report.classList.remove('error');
  report.textContent = '問題を生成しています…';
  try {
    const questions = useGrid ? gridQuestions(count, mode)
      : await runWorker({ kind: 'questions', mode, settings, count, history: levelHistory(level) });
    if (!questions.length) {
      report.textContent = 'この条件の問題を生成できませんでした。難易度や出題範囲を変更してください。';
      report.classList.add('error');
      return;
    }
    hostGame(questions, seconds, level, settings, solo, count);
  } catch (error) {
    console.error(error);
    report.textContent = '問題生成に失敗しました。時間を置いてもう一度お試しください。';
    report.classList.add('error');
  } finally {
    for (const button of buttons) button.disabled = false;
  }
});

const incoming = new URLSearchParams(location.hash.slice(1)).get('join');
const manualJoin = byId('manual-join');
const shortJoin = byId('short-join');
const useManual = !firebaseConfigured || Boolean(incoming);
manualJoin.open = useManual;
byId('room-code-input').disabled = !firebaseConfigured;
shortJoin.hidden = !firebaseConfigured;
byId('join-instructions').textContent = firebaseConfigured
  ? 'ホストの画面にある5文字のコードを入力します。'
  : 'ホストから届いた参加リンクで接続します。';
if (firebaseConfigured) {
  byId('join-help').textContent = '参加者は5文字のコードを入力し、ホストが参加申請を承認します。';
}
chooseRole(incoming ? 'join-form' : 'host-form');
if (incoming) {
  byId('join-instructions').textContent = 'ニックネームを入力して参加してください。';
  byId('invite-input').value = location.href;
  byId('nickname').focus();
}

byId('join-form').addEventListener('submit', async event => {
  event.preventDefault();
  const report = byId('join-error');
  const submit = event.target.querySelector('[type=submit]');
  const name = byId('nickname').value.trim();
  report.hidden = true;
  if (!name) {
    report.textContent = 'ニックネームを入力してください。';
    report.hidden = false;
    return;
  }
  submit.disabled = true;
  try {
    const quickCode = byId('room-code-input').value.trim().toUpperCase();
    if (quickCode && firebaseConfigured) {
      if (!isRoomCode(quickCode)) throw new Error('参加コードを英数字5文字で入力してください。');
      await clientGame(name, quickCode, true);
    } else {
      const code = inviteCode(byId('invite-input').value);
      if (!code) throw new Error(firebaseConfigured ? '5文字の参加コードを入力してください。' : '参加リンクを入力してください。');
      await clientGame(name, code);
    }
  } catch (error) {
    report.textContent = error.message;
    report.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
