import { analyze, edge, graph, layout, MAX_CARBONS, stereoSites } from './molecular-engine.js';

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

function svgElement(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function textAt(point, content, className) {
  const label = svgElement('text', { x: point.x, y: point.y, class: className });
  label.textContent = content;
  return label;
}

function bondGroup(from, to, { order, stereo }, aromatic) {
  const center = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const group = svgElement('g', { class: 'molecule-bond' });
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const dx = (to.y - from.y) / length;
  const dy = (from.x - to.x) / length;
  const offsets = aromatic ? [-3, 3] : [[], [0], [-3.5, 3.5], [-6.5, 0, 6.5]][order];
  for (const [i, offset] of offsets.entries()) {
    group.append(svgElement('line', {
      x1: from.x + dx * offset, x2: to.x + dx * offset,
      y1: from.y + dy * offset, y2: to.y + dy * offset,
      class: aromatic && i === 1 ? 'aromatic-dash' : '',
    }));
  }
  if (stereo) group.append(textAt({ x: center.x + dx * 15, y: center.y + dy * 15 }, stereo, 'stereo-label'));
  return group;
}

function atomGroup(point, atom) {
  const group = svgElement('g', { class: 'molecule-atom' });
  group.append(svgElement('circle', { cx: point.x, cy: point.y, r: 13 }), textAt(point, atom.element, 'atom-label'));
  if (atom.stereo) group.append(textAt({ x: point.x + 15, y: point.y - 13 }, atom.stereo, 'stereo-label'));
  return group;
}

function scaledLayout(structure, unit = 54) {
  const raw = layout(structure);
  const first = raw.values().next().value;
  return new Map([...raw].map(([id, { x, y }]) => [id, { x: (x - first.x) * unit, y: (y - first.y) * unit }]));
}

function bounds(points) {
  const list = [...points.values()];
  const xs = list.map(point => point.x);
  const ys = list.map(point => point.y);
  return { xmin: Math.min(...xs), ymin: Math.min(...ys), xmax: Math.max(...xs), ymax: Math.max(...ys) };
}

export function diagram(structure) {
  const points = scaledLayout(structure);
  const { xmin, ymin, xmax, ymax } = bounds(points);
  const result = analyze(structure);
  const padding = 28;
  const svg = svgElement('svg', {
    class: 'diagram', viewBox: `${xmin - padding} ${ymin - padding} ${xmax - xmin + 2 * padding} ${ymax - ymin + 2 * padding}`,
    role: 'img', 'aria-label': '炭素原子、結合次数、指定の立体配置を示した分子構造',
  });
  for (const bond of structure.bonds) {
    svg.append(bondGroup(points.get(bond.from), points.get(bond.to), bond, result.aromatic.has(edge(bond.from, bond.to))));
  }
  for (const atom of structure.atoms) svg.append(atomGroup(points.get(atom.id), atom));
  return svg;
}

const center = { x: 280, y: 175 };
const step = 51;

export function editor({ stereo = false } = {}) {
  const root = element('div', undefined, 'stack');
  const palette = element('div', undefined, 'palette');
  const board = svgElement('svg', { class: 'molecule-editor diagram', viewBox: '0 0 560 350',
    'aria-label': '分子を組み立てる盤面' });
  const instructions = element('p', '盤面をタップして炭素を置きます。炭素を続けてタップすると結合できます。盤面をなぞると炭素鎖を描けます。', 'muted');
  const hint = element('p', '', 'editor-hint muted');
  hint.setAttribute('role', 'status');
  const history = [];
  const future = [];
  const toolButtons = new Map();
  const stereoPanel = element('div', undefined, 'actions');
  let atoms = [];
  let bonds = [];
  let points = new Map();
  let selected = null;
  let tool = 'C';
  let order = 1;
  let zoom = 1;
  let pan = { x: 0, y: 0 };
  let pointer = null;
  let stereoOpen = false;
  let actionHint = '';

  const value = () => ({ atoms: atoms.map(atom => ({ ...atom })), bonds: bonds.map(bond => ({ ...bond })) });
  const snapshot = () => ({ ...value(), points: new Map(points), selected, zoom, pan: { ...pan } });
  const restore = state => {
    ({ atoms, bonds, points, selected, zoom, pan } = state);
    actionHint = '';
    render();
  };
  function push(state) {
    history.push(state);
    if (history.length > 100) history.shift();
    future.length = 0;
    if (!stereoOpen) return;
    stereoOpen = false;
    stereoToggle?.setAttribute('aria-expanded', 'false');
  }
  function change(action) {
    actionHint = '';
    const prior = snapshot();
    if (action() !== false) push(prior);
    render();
  }
  function chooseTool(next) {
    tool = next;
    selected = null;
    render();
  }
  for (const [key, label] of [['C', '炭素鎖'], ['bond', '結合'], ['erase', '消す'], ['move', '移動']]) {
    const control = button(label, () => chooseTool(key));
    toolButtons.set(key, control);
    palette.append(control);
  }
  const orderLabel = element('label', '結合次数', 'inline-control');
  const orderInput = element('select');
  for (const [i, label] of ['単結合', '二重結合', '三重結合'].entries()) {
    const option = element('option', label);
    option.value = i + 1;
    orderInput.append(option);
  }
  orderInput.addEventListener('change', () => { order = Number(orderInput.value); });
  orderLabel.append(orderInput);
  const add = button('炭素を追加', () => change(() => {
    const anchor = points.get(selected) ?? center;
    const vacancies = [{ x: anchor.x + step, y: anchor.y }, { x: anchor.x, y: anchor.y + step },
      { x: anchor.x - step, y: anchor.y }, { x: anchor.x, y: anchor.y - step }];
    const position = atoms.length ? vacancies.find(point => nearest(point) === null) : center;
    if (!position) return false;
    place(position, null, 'C');
  }));

  const ringLabel = element('label', '環の種類', 'inline-control');
  const ringInput = element('select');
  for (const size of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 'aromatic']) {
    const option = element('option', size === 'aromatic' ? '芳香族六員環' : `${size}員環`);
    option.value = size;
    ringInput.append(option);
  }
  ringInput.value = 6;
  ringLabel.append(ringInput);
  const insert = button('環を配置', () => change(() => {
    const aromatic = ringInput.value === 'aromatic';
    const size = aromatic ? 6 : Number(ringInput.value);
    const anchor = points.get(selected);
    if (atoms.length + size - (anchor ? 1 : 0) > MAX_CARBONS) {
      actionHint = '盤面に配置できる炭素は24個までです。';
      return false;
    }
    const radius = step / (2 * Math.sin(Math.PI / size));
    const origin = anchor ? { x: anchor.x + radius, y: anchor.y } : center;
    const ids = [];
    for (let i = 0; i < size; i++) {
      const angle = Math.PI + i * 2 * Math.PI / size;
      ids.push(i === 0 && anchor ? selected : addAtom({ x: origin.x + radius * Math.cos(angle), y: origin.y + radius * Math.sin(angle) }));
    }
    for (const [i, id] of ids.entries()) setBond(id, ids[(i + 1) % size], aromatic && i % 2 === 0 ? 2 : 1);
    selected = null;
    fit();
  }));

  const undo = button('元に戻す', () => {
    future.push(snapshot());
    restore(history.pop());
  });
  const redo = button('やり直す', () => {
    history.push(snapshot());
    restore(future.pop());
  });
  const clear = button('全消去', () => change(() => {
    atoms = []; bonds = []; points = new Map(); selected = null; zoom = 1; pan = { x: 0, y: 0 };
  }));
  const rotate = button('回転', () => change(() => {
    const { xmin, xmax, ymin, ymax } = bounds(points);
    const x = (xmin + xmax) / 2;
    const y = (ymin + ymax) / 2;
    points = new Map([...points].map(([id, point]) => [id, {
      x: x - (point.y - y), y: y + (point.x - x),
    }]));
    fit();
  }));
  const align = button('自動整列', () => change(() => {
    if (!graph(value())) {
      actionHint = '自動整列するには、すべての炭素をつなぎ、原子価を4以内にしてください。';
      return false;
    }
    points = scaledLayout(value());
    fit();
  }));
  const zoomIn = button('拡大', () => { zoom = Math.min(2.5, zoom * 1.2); render(); });
  const zoomOut = button('縮小', () => { zoom = Math.max(0.25, zoom / 1.2); render(); });
  const stereoToggle = stereo ? button('立体配置', () => {
    stereoOpen = !stereoOpen;
    stereoToggle.setAttribute('aria-expanded', String(stereoOpen));
    render();
  }) : null;
  stereoToggle?.setAttribute('aria-expanded', 'false');

  function drawPoint(point) {
    return { x: center.x + (point.x - center.x) * zoom + pan.x, y: center.y + (point.y - center.y) * zoom + pan.y };
  }
  function fit() {
    if (!points.size) return;
    const { xmin, xmax, ymin, ymax } = bounds(points);
    zoom = Math.min(1.55, 470 / Math.max(1, xmax - xmin), 264 / Math.max(1, ymax - ymin));
    pan = { x: (center.x - (xmin + xmax) / 2) * zoom, y: (center.y - (ymin + ymax) / 2) * zoom };
  }

  function nearest(point) {
    let distance = 20 / zoom;
    let best = null;
    for (const [id, position] of points) {
      const gap = Math.hypot(position.x - point.x, position.y - point.y);
      if (gap < distance) {
        distance = gap;
        best = id;
      }
    }
    return best;
  }

  function addAtom(point) {
    if (atoms.length >= MAX_CARBONS) return null;
    const id = atoms.length ? Math.max(...atoms.map(atom => atom.id)) + 1 : 0;
    clearStereo();
    atoms.push({ id, element: 'C' });
    points.set(id, point);
    return id;
  }
  function eraseAtom(id) {
    clearStereo();
    atoms = atoms.filter(atom => atom.id !== id);
    bonds = bonds.filter(bond => bond.from !== id && bond.to !== id);
    points.delete(id);
    if (selected === id) selected = null;
  }
  function setBond(from, to, kind) {
    const match = bonds.find(bond => edge(bond.from, bond.to) === edge(from, to));
    if (match?.order === kind) return;
    clearStereo();
    if (!match) bonds.push({ from, to, order: kind });
    else match.order = kind;
  }
  function clearStereo() {
    for (const atom of atoms) delete atom.stereo;
    for (const bond of bonds) delete bond.stereo;
  }

  function place(point, target, currentTool = tool) {
    if (currentTool === 'erase') {
      if (target !== null) eraseAtom(target);
      return;
    }
    let id = target;
    if (id === null && currentTool === 'C') id = addAtom(point);
    if (id === null) return;
    if (selected !== null && selected !== id && currentTool !== 'move') {
      setBond(selected, id, order);
    }
    selected = selected === id ? null : id;
  }

  function positions() {
    return new Map([...points].map(([id, point]) => [id, drawPoint(point)]));
  }

  function render() {
    const focus = document.activeElement?.dataset.focus;
    const display = positions();
    board.replaceChildren();
    const structure = value();
    const analysis = analyze(structure);
    const invalid = new Set();
    const occupancy = new Map(atoms.map(atom => [atom.id, 0]));
    for (const bond of bonds) {
      occupancy.set(bond.from, occupancy.get(bond.from) + bond.order);
      occupancy.set(bond.to, occupancy.get(bond.to) + bond.order);
      const key = edge(bond.from, bond.to);
      const group = bondGroup(display.get(bond.from), display.get(bond.to), bond, analysis?.aromatic.has(key));
      const hit = svgElement('line', {
        x1: display.get(bond.from).x, y1: display.get(bond.from).y,
        x2: display.get(bond.to).x, y2: display.get(bond.to).y, class: 'bond-hit',
      });
      group.append(hit);
      group.dataset.bond = key;
      group.dataset.focus = 'bond-' + key;
      group.setAttribute('tabindex', tool === 'erase' || tool === 'bond' ? '0' : '-1');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', `炭素${bond.from + 1}と${bond.to + 1}の結合、次数${bond.order}`);
      group.addEventListener('keydown', event => keyAction(event, () => editBond(key)));
      board.append(group);
    }
    for (const [id, total] of occupancy) if (total > 4) invalid.add(id);
    for (const atom of atoms) {
      const position = display.get(atom.id);
      const group = atomGroup(position, atom);
      group.prepend(svgElement('circle', { cx: position.x, cy: position.y, r: 20, class: 'atom-hit' }));
      if (stereoOpen) group.append(textAt({ x: position.x + 15, y: position.y + 13 }, atom.id + 1, 'stereo-label'));
      group.dataset.atom = atom.id;
      group.dataset.focus = 'atom-' + atom.id;
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', `炭素${atom.id + 1}`);
      group.setAttribute('aria-pressed', String(selected === atom.id));
      group.classList.toggle('invalid-atom', invalid.has(atom.id));
      group.addEventListener('keydown', event => keyAction(event, () => place(points.get(atom.id), atom.id)));
      board.append(group);
    }
    if (focus) [...board.querySelectorAll('[data-focus]')].find(node => node.dataset.focus === focus)?.focus();
    for (const [key, control] of toolButtons) control.setAttribute('aria-pressed', String(tool === key));
    undo.disabled = !history.length;
    redo.disabled = !future.length;
    clear.disabled = align.disabled = rotate.disabled = !atoms.length;
    add.disabled = atoms.length >= MAX_CARBONS;
    hint.classList.toggle('error', invalid.size > 0);
    hint.textContent = actionHint || (invalid.size ? '赤い炭素の結合次数の合計を4以下にしてください。'
      : atoms.length && !analysis ? 'すべての炭素をひとつの分子につないでください。'
      : atoms.length ? `炭素 ${atoms.length} 個` : '');
    renderStereo(structure, analysis);
  }

  function keyAction(event, action) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    change(action);
  }
  function editBond(key) {
    const bond = bonds.find(({ from, to }) => edge(from, to) === key);
    if (!bond) return false;
    if (tool === 'erase') {
      clearStereo();
      bonds = bonds.filter(item => item !== bond);
    }
    else if (tool === 'bond') setBond(bond.from, bond.to, order);
    else return false;
  }
  function renderStereo(structure, analysis) {
    stereoPanel.hidden = !stereoOpen;
    if (!stereoOpen) return;
    stereoPanel.replaceChildren();
    if (!analysis) {
      stereoPanel.append(element('p', 'つながった分子を作ってから立体配置を指定できます。', 'muted'));
      return;
    }
    const sites = stereoSites(structure);
    const setStereo = (label, update) => {
      const prior = snapshot();
      update();
      history.push(prior);
      future.length = 0;
      render();
      [...stereoPanel.querySelectorAll('label')].find(node => node.firstChild.textContent === label)?.querySelector('select').focus();
    };
    const configure = (label, values, target) => {
      const wrapper = element('label', label);
      const input = element('select');
      for (const value of ['', ...values]) {
        const option = element('option', value || '未指定');
        option.value = value;
        input.append(option);
      }
      input.value = target.stereo ?? '';
      input.addEventListener('change', () => setStereo(label, () => {
        if (input.value) target.stereo = input.value;
        else delete target.stereo;
      }));
      wrapper.append(input);
      stereoPanel.append(wrapper);
    };
    for (const { id } of sites.atoms) configure(`炭素${id + 1}`, ['R', 'S'], atoms.find(atom => atom.id === id));
    for (const { from, to } of sites.bonds) configure(`炭素${from + 1}–${to + 1}`, ['E', 'Z'],
      bonds.find(bond => edge(bond.from, bond.to) === edge(from, to)));
    const [first, second] = sites.atoms;
    if (sites.atoms.length === 2 && analysis.formula === 'C8H16' && analysis.ringsCount === 1 &&
        analysis.rings[0].ids.length === 6 && analysis.nodes.get(first.id).neighbors.has(second.id)) {
      const label = '環の相対配置';
      const wrapper = element('label', label);
      const input = element('select');
      const pair = [first, second].map(({ id }) => atoms.find(atom => atom.id === id));
      const labels = { '': '未指定', cis: 'cis', RR: 'trans（R,R）', SS: 'trans（S,S）' };
      for (const [key, text] of Object.entries(labels)) {
        const option = element('option', text);
        option.value = key;
        input.append(option);
      }
      const current = pair.map(atom => atom.stereo).join('');
      input.value = current === 'RS' || current === 'SR' ? 'cis' : current;
      input.addEventListener('change', () => setStereo(label, () => {
        const selection = input.value === 'cis' ? 'RS' : input.value;
        for (const [index, atom] of pair.entries()) {
          if (selection[index]) atom.stereo = selection[index];
          else delete atom.stereo;
        }
      }));
      wrapper.append(input);
      stereoPanel.append(wrapper);
    }
    if (!sites.atoms.length && !sites.bonds.length) stereoPanel.append(element('p', 'この分子に指定できる立体配置はありません。', 'muted'));
  }

  function pointerPosition(event) {
    const screen = board.getScreenCTM();
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(screen.inverse());
    return {
      display: { x: point.x, y: point.y },
      position: { x: center.x + (point.x - center.x - pan.x) / zoom, y: center.y + (point.y - center.y - pan.y) / zoom },
    };
  }
  board.addEventListener('pointerdown', event => {
    if (pointer || event.button !== 0) return;
    actionHint = '';
    const { position, display } = pointerPosition(event);
    const hit = event.target.closest('[data-atom], [data-bond]');
    const id = hit?.dataset.atom !== undefined ? Number(hit.dataset.atom) : hit?.dataset.bond ? null : nearest(position);
    pointer = { pointerId: event.pointerId, before: snapshot(), position, display, id, bond: hit?.dataset.bond, dragged: false };
    board.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  board.addEventListener('pointermove', event => {
    if (pointer?.pointerId !== event.pointerId) return;
    const { position, display } = pointerPosition(event);
    if (tool === 'move' && Math.hypot(display.x - pointer.display.x, display.y - pointer.display.y) > 2) {
      if (pointer.id !== null) points.set(pointer.id, position);
      else pan = { x: pointer.before.pan.x + display.x - pointer.display.x, y: pointer.before.pan.y + display.y - pointer.display.y };
      pointer.dragged = true;
      render();
    }
    if (tool !== 'C' || Math.hypot(position.x - pointer.position.x, position.y - pointer.position.y) < step * 0.85) return;
    if (!pointer.dragged) {
      selected = null;
      place(pointer.position, pointer.id);
      pointer.dragged = true;
    }
    const id = nearest(position);
    if (id === null || selected !== id) place(position, id);
    pointer.position = position;
    render();
  });
  board.addEventListener('pointerup', event => {
    if (pointer?.pointerId !== event.pointerId) return;
    const drag = pointer;
    pointer = null;
    if (!drag.dragged) {
      if (drag.bond && (tool === 'erase' || tool === 'bond') && drag.id === null) editBond(drag.bond);
      else place(drag.position, drag.id);
    }
    push(drag.before);
    render();
  });
  const cancel = () => {
    if (!pointer) return;
    const before = pointer.before;
    pointer = null;
    restore(before);
  };
  board.addEventListener('lostpointercapture', cancel);
  board.addEventListener('pointercancel', cancel);

  const tools = element('div', undefined, 'actions');
  tools.append(orderLabel, add, ringLabel, insert);
  const commands = element('div', undefined, 'actions');
  commands.append(undo, redo, clear, align, rotate, zoomIn, zoomOut);
  if (stereoToggle) commands.append(stereoToggle);
  root.append(instructions, palette, tools, board, commands, stereoPanel, hint);
  render();
  return { root, value };
}
