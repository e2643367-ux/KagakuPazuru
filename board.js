import { atoms, adjacent, edge, WIDTH, HEIGHT } from './chemistry.js';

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

export function diagram(structure) {
  const make = (tag, attributes) => {
    const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
    return item;
  };
  const x = id => id % WIDTH * 45;
  const y = id => Math.floor(id / WIDTH) * 45;
  const xs = structure.nodes.map(([id]) => x(id));
  const ys = structure.nodes.map(([id]) => y(id));
  const xmin = Math.min(...xs) - 27;
  const ymin = Math.min(...ys) - 27;
  const width = Math.max(...xs) - xmin + 27;
  const height = Math.max(...ys) - ymin + 27;
  const svg = make('svg', {
    class: 'diagram', viewBox: `${xmin} ${ymin} ${width} ${height}`,
    role: 'img', 'aria-label': '原子と単結合で示した分子の構造',
  });
  for (const [a, b] of structure.links) svg.append(make('line', { x1: x(a), x2: x(b), y1: y(a), y2: y(b) }));
  for (const [id, atom] of structure.nodes) {
    svg.append(make('circle', { cx: x(id), cy: y(id), r: 16 }));
    const label = make('text', { x: x(id), y: y(id) + 1 });
    label.textContent = atom;
    svg.append(label);
  }
  svg.style.maxWidth = `min(100%, ${Math.max(width, 100) * 1.45}px)`;
  return svg;
}

export function editor() {
  const root = element('div', undefined, 'stack');
  const palette = element('div', undefined, 'palette');
  const board = element('div', undefined, 'board');
  board.setAttribute('aria-label', '分子を組み立てる盤面');
  const instructions = element('p', 'Cを選んでマスをなぞると炭素鎖を描けます。タップでも配置できます。原子を置いてから隣の原子をタップすると結合します。', 'muted');
  const history = [];
  let nodes = new Map();
  let links = new Set();
  let selected = 'C';
  let last = null;
  let stroke = null;
  const toolButtons = new Map();
  for (const tool of [...atoms, '消す']) {
    const control = button(tool, () => {
      selected = tool;
      last = null;
      for (const [name, btn] of toolButtons) btn.setAttribute('aria-pressed', name === tool);
    });
    control.setAttribute('aria-pressed', tool === selected);
    toolButtons.set(tool, control);
    palette.append(control);
  }

  const snapshot = () => ({ nodes: new Map(nodes), links: new Set(links), last });
  const restore = state => { ({ nodes, links, last } = state); render(); };
  const commands = element('div', undefined, 'actions');
  const undo = button('元に戻す', () => restore(history.pop()));
  const reset = button('全消去', () => {
    history.push(snapshot());
    nodes.clear();
    links.clear();
    last = null;
    render();
  });
  commands.append(undo, reset);

  const cells = Array.from({ length: WIDTH * HEIGHT }, (_, id) => {
    const cell = button('', event => {
      if (event.detail !== 0) return;
      history.push(snapshot());
      place(id);
      render();
    }, 'cell');
    cell.dataset.cell = id;
    board.append(cell);
    return cell;
  });

  function place(id) {
    if (selected === '消す') {
      nodes.delete(id);
      for (const link of links) if (link.split(':').map(Number).includes(id)) links.delete(link);
      last = null;
      return;
    }
    if (!nodes.has(id)) nodes.set(id, selected);
    if (last !== null && adjacent(last, id)) links.add(edge(last, id));
    last = id;
  }

  function render() {
    for (const [id, cell] of cells.entries()) {
      const atom = nodes.get(id);
      cell.replaceChildren();
      cell.setAttribute('aria-label', `${Math.floor(id / WIDTH) + 1}行${id % WIDTH + 1}列 ${atom || '空き'}`);
      if (!atom) continue;
      const badge = element('span', atom, 'atom');
      badge.dataset.atom = atom;
      cell.append(badge);
      for (const [delta, direction] of [[-1, 'left'], [1, 'right'], [-WIDTH, 'up'], [WIDTH, 'down']]) {
        if (links.has(edge(id, id + delta))) cell.append(element('span', undefined, `bond ${direction}`));
      }
    }
    undo.disabled = !history.length;
    reset.disabled = !nodes.size;
  }

  function getCell(x, y) {
    const cell = document.elementFromPoint(x, y)?.closest('[data-cell]');
    return cell && board.contains(cell) ? Number(cell.dataset.cell) : null;
  }

  board.addEventListener('pointerdown', event => {
    if (stroke || event.button !== 0) return;
    const id = getCell(event.clientX, event.clientY);
    if (id === null) return;
    event.preventDefault();
    stroke = { pointer: event.pointerId, id, before: snapshot(), drawn: false, x: event.clientX, y: event.clientY };
    board.setPointerCapture(event.pointerId);
  });

  board.addEventListener('pointermove', event => {
    if (stroke?.pointer !== event.pointerId || selected !== 'C') return;
    const end = getCell(event.clientX, event.clientY);
    if (end === stroke.id) {
      stroke.x = event.clientX;
      stroke.y = event.clientY;
      return;
    }
    const dx = event.clientX - stroke.x;
    const dy = event.clientY - stroke.y;
    const stride = board.getBoundingClientRect().width / WIDTH / 3;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / stride));
    for (let i = 1; i <= steps; i++) {
      const id = getCell(stroke.x + dx * i / steps, stroke.y + dy * i / steps);
      if (id === null || !adjacent(stroke.id, id)) continue;
      if (!stroke.drawn) {
        last = null;
        place(stroke.id);
        stroke.drawn = true;
      }
      place(id);
      stroke.id = id;
    }
    stroke.x = event.clientX;
    stroke.y = event.clientY;
    if (stroke.drawn) render();
  });

  board.addEventListener('pointerup', event => {
    if (stroke?.pointer !== event.pointerId) return;
    if (!stroke.drawn) place(stroke.id);
    history.push(stroke.before);
    stroke = null;
    render();
  });
  board.addEventListener('lostpointercapture', () => {
    if (!stroke) return;
    restore(stroke.before);
    stroke = null;
  });

  render();
  root.append(instructions, palette, board, commands);
  return {
    root,
    value: () => ({ nodes: [...nodes], links: [...links].map(link => link.split(':').map(Number)) }),
  };
}
