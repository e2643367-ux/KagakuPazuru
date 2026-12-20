import { atoms, edge, HEIGHT, valence, WIDTH } from './chemistry.js';

export function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

export function button(text, onClick, className) {
  const btn = element('button', text, className);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

const CELL = 50;
const MAX_HISTORY = 150;
const TAP_DELAY = 260;
const HOLD_DELAY = 450;
const column = id => id % WIDTH;
const row = id => Math.floor(id / WIDTH);
const x = id => column(id) * CELL + CELL / 2;
const y = id => row(id) * CELL + CELL / 2;

function svgElement(tag, attributes) {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
  return item;
}

function bondLines(a, b, order) {
  const dx = x(b) - x(a);
  const dy = y(b) - y(a);
  const length = Math.hypot(dx, dy);
  return Array.from({ length: order }, (_, index) => {
    const offset = (index - (order - 1) / 2) * 5;
    const ox = -dy / length * offset;
    const oy = dx / length * offset;
    return svgElement('line', { x1: x(a) + ox, x2: x(b) + ox, y1: y(a) + oy, y2: y(b) + oy });
  });
}

export function diagram(structure) {
  const xs = structure.nodes.map(([id]) => x(id));
  const ys = structure.nodes.map(([id]) => y(id));
  const xmin = Math.min(...xs) - 26;
  const ymin = Math.min(...ys) - 26;
  const width = Math.max(...xs) - xmin + 26;
  const height = Math.max(...ys) - ymin + 26;
  const svg = svgElement('svg', {
    class: 'diagram', viewBox: `${xmin} ${ymin} ${width} ${height}`,
    role: 'img', 'aria-label': '原子と結合で示した分子の構造',
  });
  for (const [a, b, order = 1] of structure.links) {
    const bond = svgElement('g', { 'data-order': order });
    bond.append(...bondLines(a, b, order));
    svg.append(bond);
  }
  for (const [id, atom] of structure.nodes) {
    svg.append(svgElement('circle', { cx: x(id), cy: y(id), r: 15 }));
    const label = svgElement('text', { x: x(id), y: y(id) + 1 });
    label.textContent = atom;
    svg.append(label);
  }
  svg.style.maxWidth = `min(100%, ${Math.max(width, 100) * 1.35}px)`;
  return svg;
}

const directions = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const cards = [
  { label: '末端の炭素', atom: 'C', arms: [2] },
  { label: '直線の炭素', atom: 'C', arms: [2, 6] },
  { label: '角の炭素', atom: 'C', arms: [0, 2] },
  { label: '分岐の炭素', atom: 'C', arms: [0, 2, 6] },
  { label: '四方向の炭素', atom: 'C', arms: [0, 2, 4, 6] },
  ...atoms.slice(1).map(atom => ({ label: atom, atom, arms: [] })),
];
const tools = [
  { label: '単結合', symbol: '−', order: 1 },
  { label: '二重結合', symbol: '═', order: 2 },
  { label: '三重結合', symbol: '≡', order: 3 },
  { label: '消しゴム', symbol: '消す' },
];

function neighbor(id, direction) {
  const [dx, dy] = directions[direction];
  const col = column(id) + dx;
  const r = row(id) + dy;
  return col >= 0 && col < WIDTH && r >= 0 && r < HEIGHT ? r * WIDTH + col : null;
}

function adjacent(a, b) {
  return a !== b && Math.abs(column(a) - column(b)) <= 1 && Math.abs(row(a) - row(b)) <= 1;
}

function atomIcon(atom, arms, preview = false) {
  const icon = svgElement('svg', {
    class: 'atom-icon', 'data-atom': atom, viewBox: '0 0 50 50', 'aria-hidden': 'true',
  });
  for (const direction of arms) {
    const [dx, dy] = directions[direction];
    icon.append(svgElement('line', {
      x1: 25 + dx * 12, y1: 25 + dy * 12, x2: 25 + dx * 23, y2: 25 + dy * 23,
    }));
  }
  icon.classList.toggle('card-icon', preview);
  icon.append(svgElement('circle', { cx: 25, cy: 25, r: 12 }));
  const label = svgElement('text', { x: 25, y: 26 });
  label.textContent = atom;
  icon.append(label);
  return icon;
}

export function editor({ onChange } = {}) {
  const root = element('div', undefined, 'stack');
  const board = element('div', undefined, 'board');
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', '分子を組み立てる盤面');
  const layer = svgElement('svg', {
    class: 'board-bonds', viewBox: `0 0 ${WIDTH * CELL} ${HEIGHT * CELL}`, 'aria-hidden': 'true',
  });
  const deck = element('div', undefined, 'editor-deck');
  const cardRow = element('div', undefined, 'palette atom-palette');
  const toolRow = element('div', undefined, 'palette');
  cardRow.setAttribute('aria-label', '原子カード');
  toolRow.setAttribute('aria-label', '結合と編集');
  cardRow.setAttribute('role', 'group');
  toolRow.setAttribute('role', 'group');
  const instructions = element('p', '盤面をなぞると炭素鎖を描けます。原子カードはタップやドラッグで置けます。', 'muted');
  const guide = element('details', undefined, 'editor-guide');
  const guideList = element('ul');
  for (const line of [
    'なぞりながら一つ手前のマスに戻ると、直前の線を取り消します。始点までつなぐと環になります。',
    'カード選択中はタップで配置、同じマスを素早く2回タップで選択解除です。カードを直接ドラッグすると1枚置けます。',
    'カード選択を解除すると、置いた原子を1回タップで順回転、2回で逆回転、3回で削除できます。長押ししてドラッグすると移動し、盤面外で離すと削除します。',
    '結合のボタンを選び、原子を2つ順にタップするか、原子間をなぞります。結合は離れた原子にも引けます。',
    '点線はカードの向きです。分子式は実線の結合を使って求めます。キーボードでは Enter で配置または回転、Delete で削除できます。',
  ]) guideList.append(element('li', line));
  guide.append(element('summary', '盤面の操作'), guideList);
  const note = element('p', '', 'editor-note muted');
  note.setAttribute('role', 'status');
  const ghost = element('div', undefined, 'atom-ghost');
  ghost.hidden = true;
  ghost.setAttribute('aria-hidden', 'true');

  let nodes = new Map();
  let links = new Map();
  let selected = null;
  let bondStart = null;
  let pendingTap = null;
  let gesture = null;
  let locked = false;
  const history = [];
  const toolButtons = new Map();

  const snapshot = () => ({ nodes: new Map(nodes), links: new Map(links) });
  const restore = state => { nodes = state.nodes; links = state.links; };
  const value = () => ({
    nodes: [...nodes].map(([id, { atom }]) => [id, atom]),
    links: [...links].map(([key, order]) => {
      const ends = key.split(':').map(Number);
      return order === 1 ? ends : [...ends, order];
    }),
  });

  function changedSince(before) {
    return before.nodes.size !== nodes.size || before.links.size !== links.size ||
      [...nodes].some(([id, node]) => before.nodes.get(id) !== node) ||
      [...links].some(([key, order]) => before.links.get(key) !== order);
  }

  function commit(before) {
    if (changedSince(before)) {
      history.push(before);
      if (history.length > MAX_HISTORY) history.shift();
    }
    render();
  }

  function remove(id) {
    nodes.delete(id);
    for (const key of links.keys()) if (key.split(':').map(Number).includes(id)) links.delete(key);
  }

  function select(tool) {
    selected = tool;
    bondStart = null;
    note.textContent = tool?.order ? `${tool.label}でつなぐ原子を2つ選んでください。` : '';
    render();
  }

  function usedValence(id) {
    let used = 0;
    for (const [key, order] of links) if (key.split(':').map(Number).includes(id)) used += order;
    return used;
  }

  function connect(a, b, order) {
    const first = nodes.get(a)?.atom;
    const second = nodes.get(b)?.atom;
    const key = edge(a, b);
    const old = links.get(key) || 0;
    if (a === b || !first || !second || (first !== 'C' && second !== 'C') ||
        usedValence(a) - old + order > valence[first] || usedValence(b) - old + order > valence[second]) return false;
    links.set(key, order);
    for (const [id, other] of [[a, b], [b, a]]) {
      const node = nodes.get(id);
      if (node.atom !== 'C' || !adjacent(id, other)) continue;
      const direction = directions.findIndex((_, dir) => neighbor(id, dir) === other);
      if (!node.arms.includes(direction)) nodes.set(id, { ...node, arms: [...node.arms, direction] });
    }
    return true;
  }

  function autoConnect(id) {
    const { atom, arms } = nodes.get(id);
    for (const [dir] of directions.entries()) {
      const other = neighbor(id, dir);
      const next = nodes.get(other);
      if (!next || links.has(edge(id, other))) continue;
      const facesOut = atom !== 'C' || arms.includes(dir);
      const facesIn = next.atom !== 'C' || next.arms.includes((dir + 4) % directions.length);
      if (facesOut && facesIn) connect(id, other, 1);
    }
  }

  function place(id, card) {
    const current = nodes.get(id);
    if (current?.atom === card.atom && String(current.arms) === String(card.arms)) return;
    remove(id);
    nodes.set(id, { atom: card.atom, arms: card.arms });
    autoConnect(id);
  }

  function rotate(id, turn) {
    const node = nodes.get(id);
    if (node?.atom !== 'C' || !node.arms.length) return;
    const arms = node.arms.map(dir => (dir + turn + directions.length) % directions.length);
    const keeps = node.arms.every(dir => arms.includes(dir));
    if (keeps) return;
    for (const dir of node.arms) if (!arms.includes(dir)) links.delete(edge(id, neighbor(id, dir)));
    nodes.set(id, { ...node, arms });
    autoConnect(id);
  }

  function applyBond(a, b) {
    const before = snapshot();
    const ok = connect(a, b, selected.order);
    bondStart = !ok && nodes.has(a) ? a : null;
    note.textContent = ok ? '' : '結合先の原子と、結合できる本数を確認してください。';
    commit(before);
  }

  function tapBond(id) {
    if (!nodes.has(id)) {
      note.textContent = '結合する原子をタップしてください。';
    } else if (bondStart === null || bondStart === id) {
      bondStart = bondStart === id ? null : id;
      note.textContent = bondStart === null ? '結合する原子を選んでください。' : 'もう一方の原子を選んでください。';
      render();
    } else {
      applyBond(bondStart, id);
    }
  }

  function tap(id, count = 1) {
    if (selected?.order) {
      tapBond(id);
      return;
    }
    if (selected?.atom && count > 1) {
      select(null);
      return;
    }
    const before = snapshot();
    note.textContent = '';
    if ((selected && !selected.atom) || count >= 3) remove(id);
    else if (selected?.atom) place(id, selected);
    else if (nodes.has(id)) rotate(id, count === 2 ? -2 : 2);
    else nodes.set(id, { atom: 'C', arms: [] });
    commit(before);
  }

  function flushTap() {
    if (!pendingTap) return;
    const { id, count, timer } = pendingTap;
    clearTimeout(timer);
    pendingTap = null;
    if (!locked && root.isConnected) tap(id, count);
  }

  function queueTap(id) {
    if (pendingTap?.id !== id) flushTap();
    if (selected?.order || (!selected && !nodes.has(id))) {
      tap(id);
      return;
    }
    const count = (pendingTap?.count || 0) + 1;
    clearTimeout(pendingTap?.timer);
    pendingTap = { id, count, timer: setTimeout(flushTap, TAP_DELAY) };
    if (count >= 3) flushTap();
  }

  function undoAction() {
    flushTap();
    if (!history.length) return;
    restore(history.pop());
    bondStart = null;
    note.textContent = '';
    render();
  }

  function clearAction() {
    flushTap();
    const before = snapshot();
    nodes.clear();
    links.clear();
    select(null);
    commit(before);
  }

  const undo = button('↶ 戻す', undoAction);
  undo.setAttribute('aria-label', '元に戻す');
  const clear = button('クリア', clearAction);
  for (const tool of [...cards, ...tools]) {
    const control = button(tool.symbol || '', event => {
      if (tool.atom && event.detail !== 0) return;
      flushTap();
      select(tool === selected ? null : tool);
    });
    control.setAttribute('aria-label', tool.label);
    control.title = tool.label;
    if (tool.atom) {
      control.classList.add('atom-card');
      control.append(atomIcon(tool.atom, tool.arms, true));
      cardRow.append(control);
    } else {
      control.classList.add('bond-tool');
      toolRow.append(control);
    }
    toolButtons.set(tool, control);
  }
  toolRow.append(undo, clear);

  const cells = Array.from({ length: WIDTH * HEIGHT }, (_, id) => {
    const cell = button('', event => {
      if (event.detail !== 0) return;
      flushTap();
      tap(id);
    }, 'cell');
    cell.dataset.cell = id;
    cell.addEventListener('keydown', event => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      event.preventDefault();
      flushTap();
      const before = snapshot();
      remove(id);
      bondStart = null;
      commit(before);
    });
    board.append(cell);
    return cell;
  });

  function render() {
    layer.replaceChildren();
    for (const [key, order] of links) {
      const [a, b] = key.split(':').map(Number);
      const group = svgElement('g', { 'data-order': order, 'data-edge': key });
      group.append(...bondLines(a, b, order));
      layer.append(group);
    }
    if (selected?.order && gesture?.bondEnd !== undefined && gesture.bondEnd !== gesture.start) {
      const preview = svgElement('g', { class: 'preview-bond' });
      preview.append(...bondLines(gesture.start, gesture.bondEnd, selected.order));
      layer.append(preview);
    }
    for (const [id, cell] of cells.entries()) {
      const node = nodes.get(id);
      cell.replaceChildren();
      cell.classList.toggle('bond-start', bondStart === id);
      cell.classList.toggle('picked', Boolean(gesture?.moving && gesture.start === id));
      cell.setAttribute('aria-label', `${row(id) + 1}行${column(id) + 1}列 ${node?.atom || '空き'}`);
      if (node) {
        const open = node.arms.filter(dir => !links.has(edge(id, neighbor(id, dir))));
        cell.append(atomIcon(node.atom, open));
      }
      cell.disabled = locked;
    }
    for (const [tool, control] of toolButtons) {
      control.setAttribute('aria-pressed', tool === selected);
      control.disabled = locked;
    }
    undo.disabled = locked || !history.length;
    clear.disabled = locked || !nodes.size;
    onChange?.(value());
  }

  function cellAt(px, py) {
    const cell = document.elementFromPoint(px, py)?.closest('[data-cell]');
    return cell && board.contains(cell) ? Number(cell.dataset.cell) : null;
  }

  function traceCellAt(px, py, bounds) {
    const col = (px - bounds.left) * WIDTH / bounds.width;
    const r = (py - bounds.top) * HEIGHT / bounds.height;
    if (col < 0 || col >= WIDTH || r < 0 || r >= HEIGHT) return null;
    // Skip cell borders so a diagonal stroke does not pick up a neighbor at the corner.
    if (Math.abs(col % 1 - 0.5) > 0.38 || Math.abs(r % 1 - 0.5) > 0.38) return null;
    return Math.floor(r) * WIDTH + Math.floor(col);
  }

  function updateGhost(px, py) {
    ghost.style.left = `${px}px`;
    ghost.style.top = `${py}px`;
  }

  function showGhost(card, px, py) {
    ghost.replaceChildren(atomIcon(card.atom, card.arms, true));
    updateGhost(px, py);
    ghost.hidden = false;
  }

  function traceTo(id) {
    const path = gesture.path;
    const prior = path.at(-1);
    if (id === null || !adjacent(prior.id, id)) return;
    if (path.at(-2)?.id === id) {
      restore(path.pop().before);
      note.textContent = '';
      return;
    }
    const before = snapshot();
    for (const cell of [prior.id, id]) {
      if (nodes.get(cell)?.atom === 'C') continue;
      remove(cell);
      nodes.set(cell, { atom: 'C', arms: [] });
    }
    if (!connect(prior.id, id, links.get(edge(prior.id, id)) || 1)) {
      restore(before);
      note.textContent = '炭素の結合は合計4本までです。';
      return;
    }
    note.textContent = '';
    path.push({ id, before });
  }

  function startPointer(event, start, card = null) {
    if (locked || gesture || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    if (pendingTap?.id !== start) flushTap();
    gesture = {
      pointer: event.pointerId, card, start, before: snapshot(), startTool: selected,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      path: [{ id: start }], dragged: false, moving: false,
    };
    root.setPointerCapture(event.pointerId);
    if (start !== null && nodes.has(start) && !selected) {
      gesture.timer = setTimeout(() => {
        if (!root.isConnected) return;
        flushTap();
        const node = nodes.get(start);
        if (!node) return;
        gesture.before = snapshot();
        gesture.moving = true;
        showGhost(node, gesture.x, gesture.y);
        render();
      }, HOLD_DELAY);
    }
  }

  for (const card of cards) toolButtons.get(card).addEventListener('pointerdown', event => startPointer(event, null, card));
  board.addEventListener('pointerdown', event => {
    const id = cellAt(event.clientX, event.clientY);
    if (id !== null) startPointer(event, id);
  });

  function trackPointer(event) {
    if (gesture?.pointer !== event.pointerId) return;
    const px = event.clientX;
    const py = event.clientY;
    if (!gesture.dragged) {
      if (Math.hypot(px - gesture.startX, py - gesture.startY) < 6) return;
      if (!gesture.card && !gesture.moving && cellAt(px, py) === gesture.start) return;
    }
    if (!gesture.dragged) {
      clearTimeout(gesture.timer);
      flushTap();
      gesture.before = snapshot();
      gesture.dragged = true;
    }
    if (gesture.card) showGhost(gesture.card, px, py);
    else if (gesture.moving) updateGhost(px, py);
    else if (selected?.order) {
      const end = cellAt(px, py);
      gesture.bondEnd = nodes.has(gesture.start) && nodes.has(end) ? end : undefined;
      render();
    } else {
      if (!selected || selected.atom) {
        if (selected) select(null);
        // Interpolate between pointer events so a quick stroke still visits intervening cells.
        const bounds = board.getBoundingClientRect();
        const stride = bounds.width / WIDTH / 4;
        if (!stride) return;
        const dx = px - gesture.x;
        const dy = py - gesture.y;
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / stride));
        for (let i = 1; i <= steps; i++) {
          traceTo(traceCellAt(gesture.x + dx * i / steps, gesture.y + dy * i / steps, bounds));
        }
        render();
      }
    }
    gesture.x = px;
    gesture.y = py;
  }

  root.addEventListener('pointermove', trackPointer);
  root.addEventListener('pointerup', event => {
    if (gesture?.pointer !== event.pointerId) return;
    trackPointer(event);
    const end = cellAt(event.clientX, event.clientY);
    const finished = gesture;
    gesture = null;
    clearTimeout(finished.timer);
    ghost.hidden = true;
    if (finished.card) {
      if (!finished.dragged) select(selected === finished.card ? null : finished.card);
      else if (end !== null) {
        place(end, finished.card);
        select(null);
        commit(finished.before);
      }
    } else if (finished.moving) {
      if (finished.dragged && end !== finished.start) {
        if (nodes.has(end)) note.textContent = '原子は空きマスに移動してください。';
        else {
          const card = nodes.get(finished.start);
          remove(finished.start);
          if (end !== null) place(end, card);
        }
      }
      commit(finished.before);
    } else if (finished.dragged) {
      if (selected?.order && end !== null && end !== finished.start) applyBond(finished.start, end);
      else commit(finished.before);
    } else queueTap(finished.start);
  });

  function cancelPointer() {
    if (!gesture) return;
    clearTimeout(gesture.timer);
    restore(gesture.before);
    const startTool = gesture.startTool;
    gesture = null;
    ghost.hidden = true;
    if (selected !== startTool) select(startTool);
    else render();
  }

  root.addEventListener('lostpointercapture', cancelPointer);
  root.addEventListener('pointercancel', cancelPointer);
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    cancelPointer();
    flushTap();
    select(null);
  });

  board.prepend(layer);
  deck.append(cardRow, toolRow);
  root.append(instructions, board, deck, note, guide, ghost);
  render();
  return {
    root,
    value: () => { flushTap(); return value(); },
    lock: () => { locked = true; flushTap(); cancelPointer(); render(); },
  };
}
