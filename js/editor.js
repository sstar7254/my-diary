// 페이지 화면. 글이 있는 페이지는 문단을 그 자리에서 고치고 옮기며, 아직 읽지 못한 사진 페이지는 상태와 다시 시도를 보여준다.

import { el } from './ui.js?v=8';
import { MIN_FONT, MAX_FONT, fontSizeOf, pieces, splitBlock, mergeBlocks, inReadingOrder, snap } from './blocks.js?v=8';

// 바뀐 항목을 모아 잠시 뒤 저장한다. 저장은 한 번에 하나씩, 부른 순서대로 한다.
function autosave(status, write) {
  let timer, dirty = {}, saving = Promise.resolve(true);
  const pending = () => Object.keys(dirty).length > 0;
  function save() {
    clearTimeout(timer);
    if (!pending()) return saving;
    const fields = structuredClone(dirty);
    dirty = {};
    return saving = saving.then(async () => {
      try {
        await write(fields);
        if (!pending()) status.textContent = '저장됨';
        status.classList.remove('error');
        return true;
      } catch (error) {
        console.error(error);
        dirty = { ...fields, ...dirty };
        status.textContent = '저장하지 못했습니다. 글을 복사해 두세요.';
        status.classList.add('error');
        return false;
      }
    });
  }
  return {
    save,
    changed(fields) {
      Object.assign(dirty, fields);
      status.textContent = '저장 중';
      clearTimeout(timer);
      timer = setTimeout(save, 300);
    },
    forget(name) { delete dirty[name]; },
    discard() { dirty = {}; clearTimeout(timer); status.textContent = ''; },
  };
}

function dateField(page, changed) {
  const input = el('input', { type: 'date', value: page.date, required: true, ariaLabel: '페이지 날짜' });
  input.onchange = () => {
    if (!input.value) { input.value = page.date; return; }
    page.date = input.value;
    page.dateFrom = 'user';
    changed();
  };
  return input;
}
const header = (...rest) => el('header', {}, el('a', { href: '#/', className: 'back' }, '목록'), ...rest);
const statusField = () => el('span', { className: 'status', role: 'status' });

// 글이 있는 페이지. 문단을 누르면 그 자리에서 고친다.
// '배치'를 누르면 글 대신 문단을 다룬다. 누른 문단만 끌리고 나머지를 밀면 화면이 넘어가므로 두 동작이 섞이지 않는다.
export function showTextPage(app, store, page, isNew) {
  const status = statusField();
  const saver = autosave(status, async fields => {
    if (!isNew) return store.updatePage(page.id, saved => ({ ...saved, ...fields }));
    await store.addPage({ ...page, ...fields });
    isNew = false;
    if (location.hash === '#/new') history.replaceState(null, '', `#/page/${page.id}`);
    navigator.storage?.persist?.().catch(() => {});
  });
  function keep(withBlocks) {
    // 아무것도 쓰지 않은 새 페이지는 남기지 않는다.
    if (isNew && !page.blocks.some(b => b.text.trim())) saver.discard();
    else saver.changed({ date: page.date, dateFrom: page.dateFrom, ...(withBlocks && { blocks: page.blocks }) });
  }
  // 글은 바로 저장하고, 배치 중에 바꾼 문단은 저장 버튼을 누를 때만 저장한다.
  const changed = () => { if (!arranging) keep(true); };
  let before = ''; // 배치를 시작할 때의 문단들
  const unsaved = () => arranging && JSON.stringify(page.blocks) !== before;

  let arranging = false, selected = null, asking = null; // asking: 'split' | 'merge'. 나눌 자리나 합칠 문단을 기다리는 중
  let drag = null, dragged = false;
  const past = []; // 되돌릴 이전 문단들. 페이지를 닫으면 없어진다
  const remember = () => { past.push(structuredClone(page.blocks)); if (past.length > 50) past.shift(); };
  const paper = el('div', { className: 'paper' }), bar = el('div', { className: 'arrange-bar' });
  const saveButton = el('button', { type: 'button', className: 'primary save', onclick: finish }, '저장');
  const grip = el('span', { className: 'grip', title: '폭 바꾸기' });
  const boxes = new Map(); // 문단 id → 화면의 문단
  const blockOf = id => page.blocks.find(b => b.id === id);

  // ---------- 그리기 ----------
  // 글의 폭은 캔버스로 잰다. 화면을 다시 계산하지 않아 끄는 도중에도 빠르다.
  const pen = document.createElement('canvas').getContext('2d');
  function naturalWidth(block) {
    const { fontWeight, fontFamily } = getComputedStyle(paper);
    pen.font = `${fontWeight} ${fontSizeOf(block)}px ${fontFamily}`;
    return Math.max(...block.text.split('\n').map(line => Math.ceil(pen.measureText(line).width) + 10), 96); // 아이폰 입력칸의 안쪽 여백만큼 더한다
  }
  // 오른쪽에 자리가 모자라면 그만큼 좁힌다. 왼쪽으로 되돌리면 원래 폭으로 돌아온다.
  const fullWidth = (block, W) => Math.min(block.place.w ? block.place.w * W : naturalWidth(block), W);
  // 쓰기와 재기를 번갈아 하면 문단 수만큼 화면을 다시 계산하므로 한꺼번에 쓰고 한꺼번에 잰다.
  function layout(blocks = page.blocks) {
    const W = paper.clientWidth, areas = [];
    for (const block of blocks) {
      const box = boxes.get(block.id), { place } = block, area = box.querySelector('textarea');
      box.classList.toggle('placed', !!place);
      box.style.fontSize = `${fontSizeOf(block)}px`;
      box.style.left = place ? `${place.x * W}px` : '';
      box.style.top = place ? `${place.y * W}px` : '';
      box.style.width = place ? `${Math.min(fullWidth(block, W), W - place.x * W)}px` : '';
      if (area) { area.style.height = 'auto'; areas.push(area); }
    }
    const heights = areas.map(area => area.scrollHeight);
    areas.forEach((area, i) => { area.style.height = `${heights[i]}px`; });
  }
  const bottomOf = box => box.offsetTop + box.offsetHeight;
  function stretch() {
    const placed = page.blocks.filter(b => b.place).map(b => bottomOf(boxes.get(b.id)));
    paper.style.minHeight = placed.length ? `${Math.max(...placed) + innerHeight * .4}px` : '';
  }

  function textArea(block, i) {
    const area = el('textarea', { value: block.text, rows: 1, className: block.size, ariaLabel: `문단 ${i + 1}`, readOnly: arranging, tabIndex: arranging ? -1 : 0, placeholder: page.blocks.length === 1 ? '오늘 있었던 일을 적어 보세요' : '' });
    let fresh = true; // 한 번 눌러 고친 글은 한꺼번에 되돌린다
    area.onfocus = () => { fresh = true; };
    area.oninput = () => {
      if (fresh) { remember(); fresh = false; drawBar(); }
      block.text = area.value;
      layout([block]);
      stretch();
      changed();
    };
    // 글을 모두 지운 문단은 나갈 때 없앤다. 마지막 한 문단은 남긴다.
    area.onblur = () => {
      if (block.text.trim() || page.blocks.length === 1 || !page.blocks.includes(block)) return;
      page.blocks = page.blocks.filter(b => b !== block);
      boxes.get(block.id).remove();
      boxes.delete(block.id);
      stretch();
      changed();
    };
    return area;
  }
  // 나눌 자리를 고르는 동안에는 글을 낱말로 보여준다.
  function wordPicker(block) {
    const words = el('div', { className: `words ${block.size}` });
    let end = 0;
    pieces(block.text).forEach(({ at, text }, i) => {
      const pick = event => { event.stopPropagation(); split(block, at); };
      words.append(block.text.slice(end, at), i ? el('span', { className: 'word', role: 'button', tabIndex: 0, onclick: pick,
        onkeydown: event => { if (event.key === 'Enter') pick(event); } }, text) : text);
      end = at + text.length;
    });
    return words;
  }
  // 고른 문단의 표시만 바꾼다.
  function mark() {
    paper.classList.toggle('arranging', arranging);
    paper.classList.toggle('merging', asking === 'merge');
    grip.remove();
    for (const [id, box] of boxes) {
      const mine = arranging && id === selected, movable = mine && !asking;
      box.classList.toggle('selected', mine);
      box.classList.toggle('movable', movable);
      if (movable) box.append(grip);
    }
  }
  function draw() {
    if (!blockOf(selected)) selected = asking = null;
    boxes.clear();
    paper.replaceChildren(...page.blocks.map((block, i) => {
      const box = el('div', { className: 'block' }, asking === 'split' && block.id === selected ? wordPicker(block) : textArea(block, i));
      box.dataset.id = block.id;
      boxes.set(block.id, box);
      return box;
    }));
    mark();
    layout();
    stretch();
    drawBar();
  }
  // 글자 크기: 누르면 1씩, 누르고 있으면 이어서 바뀐다.
  const shown = el('output', { className: 'font-size', ariaLabel: '글자 크기' });
  let sizing = null, repeat; // sizing: 크기를 바꾸는 중인 문단. 이어서 바꾼 크기는 한꺼번에 되돌린다
  function stepper(text, label, by) {
    let held = false;
    const stop = () => clearInterval(repeat);
    return el('button', { type: 'button', ariaLabel: label, title: label,
      onclick: () => { if (!held) resize(by); held = false; },
      onpointerdown: () => { held = false; stop(); repeat = setTimeout(() => { held = true; repeat = setInterval(resize, 70, by); }, 400); },
      onpointerup: stop, onpointerleave: stop, onpointercancel: stop }, text);
  }
  const smaller = stepper('−', '글자 작게', -1), larger = stepper('+', '글자 크게', 1);
  function showSize() {
    const block = blockOf(selected), size = block && fontSizeOf(block);
    shown.textContent = size ?? '–';
    smaller.disabled = !block || size <= MIN_FONT;
    larger.disabled = !block || size >= MAX_FONT;
    if (smaller.disabled && larger.disabled) clearInterval(repeat);
  }

  function drawBar() {
    sizing = null;
    const button = (text, onclick, disabled = false, more = {}) => el('button', { type: 'button', onclick, disabled, ...more }, text);
    const undoButton = button('↶', undo, !past.length, { className: 'undo', ariaLabel: '되돌리기', title: '되돌리기' });
    bar.classList.toggle('open', arranging);
    saveButton.hidden = !arranging;
    if (!arranging) { bar.replaceChildren(undoButton, button('배치', arrange)); return; }
    const block = blockOf(selected), group = (...items) => el('div', { className: 'group' }, ...items);
    // 누른 채로 있는 버튼을 다시 누르면 그만둔다.
    const ask = (what, text, possible) => button(text, () => { asking = asking === what ? null : what; draw(); }, !block || !possible, { ariaPressed: String(asking === what) });
    bar.replaceChildren(group(undoButton),
      group(smaller, shown, larger),
      group(ask('split', '나누기', block && pieces(block.text).length > 1), ask('merge', '합치기', page.blocks.length > 1)));
    showSize();
  }
  // 쓰던 글을 먼저 저장한다. 배치를 버려도 글은 남는다.
  async function arrange() {
    if (!await saver.save() || arranging) return;
    before = JSON.stringify(page.blocks);
    arranging = true;
    draw();
  }
  // 배치를 확정한다. 저장하지 못했으면 배치 화면에 남아 다시 누를 수 있다.
  async function finish() {
    if (unsaved()) keep(true);
    if (!await saver.save()) return;
    arranging = false;
    selected = asking = null;
    draw();
  }

  // ---------- 문단 편집 ----------
  function undo() {
    if (!past.length) return;
    page.blocks = past.pop();
    asking = null;
    draw();
    changed();
  }
  function resize(by) {
    const block = blockOf(selected), size = block && Math.min(Math.max(fontSizeOf(block) + by, MIN_FONT), MAX_FONT);
    if (!block || size === fontSizeOf(block)) { clearInterval(repeat); return; }
    if (asking) { asking = null; draw(); }
    if (sizing !== block.id) { remember(); sizing = block.id; bar.querySelector('.undo').disabled = false; }
    block.fontSize = size;
    layout([block]);
    stretch();
    showSize();
    changed();
  }
  function split(block, at) {
    remember();
    const i = page.blocks.indexOf(block), oldBottom = bottomOf(boxes.get(block.id)), W = paper.clientWidth;
    page.blocks = splitBlock(page.blocks, block.id, at);
    asking = null;
    draw();
    if (block.place) {
      // 뒤 문단을 앞 문단 바로 아래에 놓고, 늘어난 만큼 아래 문단들을 내린다.
      const second = page.blocks[i + 1];
      second.place.y = (bottomOf(boxes.get(block.id)) + 12) / W;
      layout([second]);
      const grown = Math.max(bottomOf(boxes.get(second.id)) - oldBottom, 0) / W;
      for (const b of page.blocks) if (b !== second && b.place.y * W >= oldBottom - 1) b.place.y += grown;
      page.blocks = inReadingOrder(page.blocks);
      draw();
    }
    changed();
  }
  function merge(otherId) {
    remember();
    const at = Math.min(...[selected, otherId].map(id => page.blocks.findIndex(b => b.id === id)));
    page.blocks = mergeBlocks(page.blocks, selected, otherId);
    selected = page.blocks[at].id;
    asking = null;
    draw();
    changed();
  }

  // ---------- 끌기 ----------
  // 처음 끌 때 모든 문단의 지금 자리를 굳힌다. 하나를 옮겨도 나머지가 당겨 올라오지 않는다.
  function pin() {
    if (page.blocks.every(b => b.place)) return;
    const W = paper.clientWidth, spots = page.blocks.map(b => boxes.get(b.id)).map(box => ({ x: box.offsetLeft / W, y: box.offsetTop / W }));
    page.blocks.forEach((b, i) => { b.place ||= { ...spots[i], w: null }; });
    layout();
  }
  // 손가락을 따라 문단 하나만 움직인다. 폭이 달라질 때만 글을 다시 흘린다.
  function follow() {
    const { box, W, start, widening } = drag, dx = drag.x - drag.fromX;
    let { width } = start;
    if (widening) width = Math.min(Math.max(start.width + dx, 72), W - start.left);
    else {
      // 위아래로 옮길 때 조금 흔들린 것은 좌우 이동으로 보지 않는다.
      drag.sideways ||= Math.abs(dx) > 14;
      drag.left = Math.min(Math.max(start.left + (drag.sideways ? dx : 0), 0), W - Math.min(drag.full, 120));
      drag.top = Math.max(start.top + drag.y + scrollY - drag.fromY, 0);
      box.style.transform = `translate3d(${drag.left - start.left}px, ${drag.top - start.top}px, 0)`;
      width = Math.min(drag.full, W - drag.left);
    }
    if (width !== drag.width) {
      const area = box.querySelector('textarea');
      drag.width = width;
      box.style.width = `${width}px`;
      area.style.height = 'auto';
      drag.height = area.scrollHeight;
      area.style.height = `${drag.height}px`;
    }
    // 끄는 동안에는 종이를 늘리기만 한다. 줄이면 화면이 튄다.
    const need = drag.top + drag.height + 40;
    if (need > drag.paper) { drag.paper = need + 300; paper.style.minHeight = `${drag.paper}px`; }
  }
  // 화면을 그릴 때마다 한 번만 움직인다. 화면 위아래 끝에 대고 있으면 화면이 따라 움직인다.
  function frame() {
    if (!drag?.moving) return;
    const step = drag.widening ? 0 : drag.y < 100 ? -8 : drag.y > innerHeight - 130 ? 8 : 0;
    if (step) scrollBy(0, step);
    follow();
    requestAnimationFrame(frame);
  }
  paper.onpointerdown = event => {
    if (!event.isPrimary || drag) return;
    dragged = false;
    const box = event.target.closest('.movable');
    if (!box || event.button) return;
    drag = { pointer: event.pointerId, block: blockOf(selected), box, widening: !!event.target.closest('.grip'),
      x: event.clientX, y: event.clientY, fromX: event.clientX, fromY: event.clientY + scrollY };
    paper.setPointerCapture(event.pointerId);
  };
  paper.onpointermove = event => {
    if (event.pointerId !== drag?.pointer) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.moving || Math.hypot(drag.x - drag.fromX, drag.y + scrollY - drag.fromY) < 6) return; // 누르다 흔들린 것은 끌기로 보지 않는다
    remember();
    pin();
    const { box, block } = drag, W = paper.clientWidth;
    const start = { left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth };
    Object.assign(drag, { W, start, ...start, height: box.offsetHeight, full: fullWidth(block, W), paper: paper.offsetHeight, moving: true });
    dragged = true;
    box.classList.add('moving');
    requestAnimationFrame(frame);
  };
  paper.onpointerup = event => {
    if (event.pointerId !== drag?.pointer) return;
    if (!drag.moving) { drag = null; return; }
    follow();
    const { widening, block, box, W, left, top, width } = drag;
    drag = null;
    box.classList.remove('moving');
    box.style.transform = '';
    if (widening) block.place.w = width / W;
    else {
      const others = page.blocks.filter(b => b !== block).map(b => b.place);
      block.place.x = snap(left / W, [0, ...others.map(p => p.x)], 8 / W);
      block.place.y = snap(top / W, others.map(p => p.y), 8 / W);
      page.blocks = inReadingOrder(page.blocks);
    }
    layout([block]);
    stretch();
    drawBar();
    changed();
  };
  // 전화가 오는 등 끌기가 끊기면 끌기 전으로 돌아간다.
  paper.onpointercancel = event => {
    if (event.pointerId !== drag?.pointer) return;
    const { moving } = drag;
    drag = null;
    if (moving) { page.blocks = past.pop(); draw(); }
  };

  paper.onclick = event => {
    if (arranging) {
      if (dragged) { dragged = false; return; } // 끌고 난 뒤 따라오는 누르기
      const id = event.target.closest('.block')?.dataset.id;
      if (asking === 'merge' && id && id !== selected) { merge(id); return; }
      if (asking) { if (id !== selected) { asking = null; draw(); } return; }
      selected = id && id !== selected ? id : null;
      mark();
      drawBar();
      return;
    }
    // 글 아래 빈 곳을 누르면 맨 아래 문단에 이어 쓴다.
    if (event.target !== paper) return;
    const last = [...boxes.values()].reduce((a, b) => bottomOf(b) > bottomOf(a) ? b : a);
    if (event.clientY <= last.getBoundingClientRect().bottom) return;
    const area = last.querySelector('textarea');
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  };

  // 폭이 바뀌면 자리와 높이를 다시 맞춘다.
  let width = 0;
  const watcher = new ResizeObserver(() => { if (paper.clientWidth !== width) { width = paper.clientWidth; layout(); stretch(); } });

  app.className = 'editor';
  app.replaceChildren(header(dateField(page, () => keep(!arranging)), status, saveButton), paper, bar);
  draw();
  watcher.observe(paper);
  scrollTo(0, 0);
  if (isNew) paper.querySelector('textarea').focus();
  return { id: page.id, save: saver.save, unsaved, forget: () => saver.forget('blocks'), hash: () => isNew ? '#/new' : `#/page/${page.id}`, close: () => { watcher.disconnect(); clearInterval(repeat); } };
}

// 아직 글자를 읽지 못한 사진 페이지. 날짜는 바꿀 수 있고, 다 읽으면 글 페이지로 바뀐다.
export function showPhotoPage(app, store, importer, page, photo) {
  const status = statusField(), url = URL.createObjectURL(photo.blob);
  const saver = autosave(status, fields => store.updatePage(page.id, saved => ({ ...saved, ...fields })));
  const date = dateField(page, () => saver.changed({ date: page.date, dateFrom: page.dateFrom }));
  const notice = el('div', { className: 'hint', role: 'status' });
  if (importer.isRunning(page.id)) {
    notice.append(el('strong', {}, '글자를 읽는 중입니다.'),
      el('p', {}, '보통 20초쯤 걸립니다. 다 읽을 때까지 앱을 열어 두세요.'),
      el('p', {}, '다 읽으면 이 사진은 앱에서 지워집니다. 앨범에 있는 사진은 그대로입니다.'));
  } else {
    const retry = el('button', { type: 'button', onclick: () => { importer.start(page.id); dispatchEvent(new Event('hashchange')); } }, '다시 시도');
    notice.append(el('strong', {}, '글자를 읽지 못했습니다.'), el('p', {}, page.extraction.message || '읽는 도중에 앱이 닫혔습니다.'),
      el('p', {}, '사진은 저장되어 있습니다.'),
      el('div', { className: 'tools' }, retry, el('a', { href: '#/settings', className: 'button' }, '설정')));
  }
  app.className = 'photo-page';
  app.replaceChildren(header(date, status), notice, el('img', { src: url, alt: '올린 사진' }));
  scrollTo(0, 0);
  return { id: page.id, save: saver.save, hash: () => `#/page/${page.id}`, close: () => URL.revokeObjectURL(url) };
}
