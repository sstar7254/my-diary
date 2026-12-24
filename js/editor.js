// 페이지 화면. 글이 있는 페이지는 문단을 그 자리에서 고치고 옮기며, 아직 읽지 못한 사진 페이지는 상태와 다시 시도를 보여준다.

import { el } from './ui.js?v=7';
import { SIZES, pieces, splitBlock, mergeBlocks, inReadingOrder, snap } from './blocks.js?v=7';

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
  const changed = () => {
    // 아무것도 쓰지 않은 새 페이지는 남기지 않는다.
    if (isNew && !page.blocks.some(b => b.text.trim())) saver.discard();
    else saver.changed({ blocks: page.blocks, date: page.date, dateFrom: page.dateFrom });
  };

  let arranging = false, selected = null, asking = null; // asking: 'split' | 'merge'. 나눌 자리나 합칠 문단을 기다리는 중
  let drag = null, dragged = false;
  const past = []; // 되돌릴 이전 문단들. 페이지를 닫으면 없어진다
  const remember = () => { past.push(structuredClone(page.blocks)); if (past.length > 50) past.shift(); };
  const paper = el('div', { className: 'paper' }), bar = el('div', { className: 'arrange-bar' });
  const boxes = new Map(); // 문단 id → 화면의 문단
  const blockOf = id => page.blocks.find(b => b.id === id);

  // ---------- 그리기 ----------
  const fit = area => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px`; };
  const ruler = el('span', { className: 'ruler', ariaHidden: 'true' });
  function naturalWidth(block) {
    ruler.className = `ruler ${block.size}`;
    ruler.textContent = block.text;
    return Math.max(Math.ceil(ruler.getBoundingClientRect().width) + 10, 96); // 아이폰 입력칸의 안쪽 여백만큼 더한다
  }
  function position(block) {
    const box = boxes.get(block.id), area = box.querySelector('textarea'), W = paper.clientWidth, { place } = block;
    box.classList.toggle('placed', !!place);
    box.style.left = place ? `${place.x * W}px` : '';
    box.style.top = place ? `${place.y * W}px` : '';
    box.style.width = place ? `${Math.min(place.w ? place.w * W : naturalWidth(block), W - place.x * W)}px` : '';
    if (area) fit(area);
  }
  const bottomOf = box => box.offsetTop + box.offsetHeight;
  function stretch() {
    const placed = page.blocks.filter(b => b.place).map(b => bottomOf(boxes.get(b.id)));
    paper.style.minHeight = placed.length ? `${Math.max(...placed) + innerHeight * .4}px` : '';
  }
  const layout = () => { page.blocks.forEach(position); stretch(); };

  function textArea(block, i) {
    const area = el('textarea', { value: block.text, rows: 1, className: block.size, ariaLabel: `문단 ${i + 1}`, readOnly: arranging, tabIndex: arranging ? -1 : 0, placeholder: page.blocks.length === 1 ? '오늘 있었던 일을 적어 보세요' : '' });
    let fresh = true; // 한 번 눌러 고친 글은 한꺼번에 되돌린다
    area.onfocus = () => { fresh = true; };
    area.oninput = () => {
      if (fresh) { remember(); fresh = false; drawBar(); }
      block.text = area.value;
      position(block);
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
      words.append(block.text.slice(end, at), i ? el('span', { className: 'word', role: 'button', tabIndex: 0, onclick: () => split(block, at),
        onkeydown: e => { if (e.key === 'Enter') split(block, at); } }, text) : text);
      end = at + text.length;
    });
    return words;
  }
  function draw() {
    if (!blockOf(selected)) selected = asking = null;
    boxes.clear();
    paper.classList.toggle('arranging', arranging);
    paper.replaceChildren(...page.blocks.map((block, i) => {
      const mine = arranging && block.id === selected;
      const box = el('div', { className: 'block' }, mine && asking === 'split' ? wordPicker(block) : textArea(block, i));
      if (mine) {
        box.classList.add('selected');
        if (!asking) { box.classList.add('movable'); box.append(el('span', { className: 'grip', title: '폭 바꾸기' })); }
      }
      box.dataset.id = block.id;
      boxes.set(block.id, box);
      return box;
    }), ruler);
    layout();
    drawBar();
  }
  function drawBar() {
    const button = (text, onclick, disabled = false, more = {}) => el('button', { type: 'button', onclick, disabled, ...more }, text);
    const undoButton = button('↶', undo, !past.length, { ariaLabel: '되돌리기', title: '되돌리기' });
    bar.classList.toggle('open', arranging);
    if (!arranging) { bar.replaceChildren(undoButton, button('배치', () => { arranging = true; draw(); })); return; }
    const block = blockOf(selected), size = SIZES.indexOf(block?.size);
    const hint = asking === 'split' ? '뒤 문단이 시작될 곳을 누르세요' : asking === 'merge' ? '합칠 문단을 누르세요'
      : block ? '끌면 옮겨지고, 모서리를 끌면 폭이 바뀝니다' : '옮길 문단을 누르세요';
    const ask = what => () => { asking = what; draw(); };
    bar.replaceChildren(
      el('div', { className: 'row' }, el('span', { className: 'guide', role: 'status' }, hint),
        ...(asking ? [button('취소', ask(null))] : [undoButton, button('완료', () => { arranging = false; selected = null; draw(); }, false, { className: 'primary' })])),
      ...(asking ? [] : [el('div', { className: 'row' },
        button('나누기', ask('split'), !block || pieces(block.text).length < 2),
        button('합치기', ask('merge'), !block || page.blocks.length < 2),
        button('작게', () => resize(size - 1), !block || size <= 0, { ariaLabel: '글자 작게' }),
        button('크게', () => resize(size + 1), !block || size >= SIZES.length - 1, { ariaLabel: '글자 크게' }))]));
  }

  // ---------- 문단 편집 ----------
  function undo() {
    if (!past.length) return;
    page.blocks = past.pop();
    asking = null;
    draw();
    changed();
  }
  function resize(size) {
    remember();
    blockOf(selected).size = SIZES[size];
    draw();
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
      position(second);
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
    const W = paper.clientWidth, spots = page.blocks.map(b => boxes.get(b.id)).map(box => ({ x: box.offsetLeft / W, y: box.offsetTop / W }));
    page.blocks.forEach((b, i) => { b.place ||= { ...spots[i], w: null }; });
    layout();
  }
  function follow() {
    const W = paper.clientWidth, dx = drag.x - drag.fromX, dy = drag.y + scrollY - drag.fromY, { block, start } = drag;
    if (drag.widening) block.place.w = Math.min(Math.max(start.width + dx, 72), W - start.left) / W;
    else {
      block.place.x = Math.min(Math.max(start.left + dx, 0), Math.max(W - start.width, 0)) / W;
      block.place.y = Math.max(start.top + dy, 0) / W;
    }
    position(block);
    // 끄는 동안에는 종이를 늘리기만 한다. 줄이면 화면이 튄다.
    paper.style.minHeight = `${Math.max(paper.offsetHeight, bottomOf(boxes.get(block.id)) + 40)}px`;
  }
  // 화면 위아래 끝에 대고 있으면 화면이 따라 움직인다.
  function autoScroll() {
    if (!drag?.moving) return;
    const step = drag.widening ? 0 : drag.y < 100 ? -8 : drag.y > innerHeight - 150 ? 8 : 0;
    if (step) { scrollBy(0, step); follow(); }
    requestAnimationFrame(autoScroll);
  }
  paper.onpointerdown = event => {
    if (!event.isPrimary || drag) return;
    dragged = false;
    const box = event.target.closest('.movable');
    if (!box || event.button) return;
    drag = { pointer: event.pointerId, block: blockOf(selected), widening: !!event.target.closest('.grip'),
      x: event.clientX, y: event.clientY, fromX: event.clientX, fromY: event.clientY + scrollY };
    paper.setPointerCapture(event.pointerId);
  };
  paper.onpointermove = event => {
    if (event.pointerId !== drag?.pointer) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.moving) {
      if (Math.hypot(drag.x - drag.fromX, drag.y + scrollY - drag.fromY) < 6) return; // 누르다 흔들린 것은 끌기로 보지 않는다
      remember();
      pin();
      const box = boxes.get(drag.block.id);
      drag.start = { left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth };
      drag.moving = dragged = true;
      box.classList.add('moving');
      requestAnimationFrame(autoScroll);
    }
    follow();
  };
  paper.onpointerup = event => {
    if (event.pointerId !== drag?.pointer) return;
    const { moving, widening, block } = drag;
    drag = null;
    if (!moving) return;
    if (!widening) {
      const W = paper.clientWidth, others = page.blocks.filter(b => b !== block).map(b => b.place), room = 1 - boxes.get(block.id).offsetWidth / W;
      block.place.x = snap(block.place.x, [0, ...others.map(p => p.x).filter(x => x <= room)], 8 / W);
      block.place.y = snap(block.place.y, others.map(p => p.y), 8 / W);
      page.blocks = inReadingOrder(page.blocks);
    }
    draw();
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
      if (asking === 'merge') { if (id && id !== selected) merge(id); return; }
      if (asking) return;
      selected = id && id !== selected ? id : null;
      draw();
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
  const watcher = new ResizeObserver(() => { if (paper.clientWidth !== width) { width = paper.clientWidth; layout(); } });

  app.className = 'editor';
  app.replaceChildren(header(dateField(page, changed), status), paper, bar);
  draw();
  watcher.observe(paper);
  scrollTo(0, 0);
  if (isNew) paper.querySelector('textarea').focus();
  return { id: page.id, save: saver.save, hash: () => isNew ? '#/new' : `#/page/${page.id}`, close: () => watcher.disconnect() };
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
