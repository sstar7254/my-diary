// 페이지 화면. 타이핑한 페이지는 글 하나를 고치고, 사진 페이지는 원래 자리에 놓인 문단을 고친다.

import { el } from './ui.js';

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

export function showTextPage(app, store, page, isNew) {
  const block = page.blocks[0], status = statusField();
  const saver = autosave(status, async fields => {
    if (!isNew) return store.updatePage(page.id, saved => ({ ...saved, ...fields }));
    await store.addPage({ ...page, ...fields });
    isNew = false;
    if (location.hash === '#/new') history.replaceState(null, '', `#/page/${page.id}`);
    navigator.storage?.persist?.().catch(() => {});
  });
  const changed = () => {
    // 아무것도 쓰지 않은 새 페이지는 남기지 않는다.
    if (isNew && !block.text.trim()) saver.discard();
    else saver.changed({ blocks: page.blocks, date: page.date, dateFrom: page.dateFrom });
  };
  const text = el('textarea', { value: block.text, placeholder: '오늘 있었던 일을 적어 보세요', ariaLabel: '글' });
  text.oninput = () => { block.text = text.value; changed(); };

  app.className = 'editor';
  app.replaceChildren(header(dateField(page, changed), status), text);
  if (isNew) text.focus();
  return { id: page.id, save: saver.save, hash: () => isNew ? '#/new' : `#/page/${page.id}`, close() {} };
}

export function showPhotoPage(app, store, importer, page, photo) {
  const status = statusField(), url = URL.createObjectURL(photo.blob);
  const saver = autosave(status, fields => store.updatePage(page.id, saved => ({ ...saved, ...fields })));
  const date = dateField(page, () => saver.changed({ date: page.date, dateFrom: page.dateFrom }));

  // ---------- 페이지 ----------
  const sheet = el('div', { className: 'sheet' });
  sheet.style.aspectRatio = `${photo.w} / ${photo.h}`;
  const height = 1000 * photo.h / photo.w;
  const image = el('img', { src: url, alt: '원본 사진', hidden: true });
  const buttons = page.blocks.map((block, index) => {
    const { x, y, font, lineHeight } = block.place;
    const button = el('button', { type: 'button', onclick: event => { event.stopPropagation(); openPanel(index); } });
    Object.assign(button.style, { left: `${x / 10}%`, top: `${y / height * 100}%`, maxWidth: `${100 - x / 10}%`, fontSize: `${font / 10}cqw`, lineHeight });
    return button;
  });
  const draw = index => {
    const text = page.blocks[index].text;
    buttons[index].textContent = text.trim() ? text : '(빈 문단)';
    buttons[index].classList.toggle('blank', !text.trim());
  };
  buttons.forEach((_, i) => draw(i));
  sheet.append(...buttons, image);
  // 글이 작아 정확히 누르기 어려우므로 가장 가까운 문단을 연다.
  sheet.onclick = event => {
    let near = -1, least = 28;
    buttons.forEach((b, i) => {
      const r = b.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - event.clientX, 0, event.clientX - r.right), Math.max(r.top - event.clientY, 0, event.clientY - r.bottom));
      if (d < least) { near = i; least = d; }
    });
    if (near >= 0) openPanel(near);
  };
  const toggle = (label, run) => {
    const b = el('button', { type: 'button', ariaPressed: 'false' }, label);
    b.onclick = () => { const on = b.ariaPressed !== 'true'; b.ariaPressed = String(on); run(on); };
    return b;
  };
  const tools = el('div', { className: 'tools' },
    toggle('원본 사진', on => { image.hidden = !on; }),
    toggle('크게 보기', on => {
      sheet.classList.toggle('large', on);
      // 빈 여백 대신 글이 시작되는 자리를 보여준다
      const left = Math.min(...page.blocks.map(b => b.place.x));
      sheet.parentNode.scrollLeft = (left - 15) / 1000 * sheet.clientWidth;
    }));

  // ---------- 추출 상태 ----------
  const { state, message } = page.extraction, notice = el('div', { className: 'hint', role: 'status' });
  if (importer.isRunning(page.id)) notice.append('글자를 읽는 중입니다. 보통 20초쯤 걸립니다. 다 읽을 때까지 앱을 열어 두세요.');
  else if (state !== 'done') {
    notice.append(el('strong', {}, '글자를 읽지 못했습니다.'), el('p', {}, message || '읽는 도중에 앱이 닫혔습니다.'),
      el('p', {}, '사진은 저장되어 있습니다.'),
      el('div', { className: 'tools' },
        el('button', { type: 'button', onclick: () => { importer.start(page.id); location.hash = `#/page/${page.id}`; dispatchEvent(new Event('hashchange')); } }, '다시 시도'),
        el('a', { href: '#/settings', className: 'button' }, '설정')));
  } else if (!page.blocks.length) notice.append('이 사진에서 글을 찾지 못했습니다.');
  if (state !== 'done' || !page.blocks.length) { image.hidden = false; tools.hidden = true; }

  // ---------- 원본과 나란히 고치기 ----------
  const crop = el('div', { className: 'crop', tabIndex: 0, role: 'region', ariaLabel: '원본 사진에서 이 문단이 있는 곳' }, el('img', { src: url, alt: '원본 사진' }));
  const input = el('textarea', { ariaLabel: '이 문단의 글' });
  const count = el('span', {}), previous = el('button', { type: 'button' }, '이전'), next = el('button', { type: 'button' }, '다음');
  const close = el('button', { type: 'button', className: 'primary' }, '닫기');
  const panel = el('dialog', { className: 'panel', ariaLabel: '원본과 나란히 고치기' }, el('div', { className: 'tools' }, previous, next, count, close), crop, input);
  let current = 0;
  function show(index) {
    current = index;
    const block = page.blocks[index], { x, y, w, h } = block.source;
    input.value = block.text;
    count.textContent = `${index + 1} / ${page.blocks.length}`;
    previous.disabled = index === 0;
    next.disabled = index === page.blocks.length - 1;
    // 문단 너비에 맞추되 글씨가 11픽셀보다 작아지면 더 키우고 옆으로 밀어 보게 한다.
    const box = crop.clientWidth, scale = Math.min(Math.max(box / (w + 40), 11 / block.place.font), 3 * box / 1000);
    crop.firstChild.style.width = `${1000 * scale}px`;
    crop.firstChild.style.height = `${height * scale}px`;
    crop.style.height = `min(${(h + 40) * scale}px, 45%)`;
    crop.scrollLeft = (x - 20) * scale;
    crop.scrollTop = (y - 20) * scale;
    input.scrollTop = 0;
  }
  function openPanel(index) { panel.showModal(); fit(); show(index); close.focus(); }
  // 키보드가 올라오면 남은 화면 안에 사진과 글이 함께 들어오게 한다.
  function fit() {
    if (!panel.open || !window.visualViewport || visualViewport.scale > 1.01) return;
    panel.style.top = `${visualViewport.offsetTop}px`;
    panel.style.height = `${visualViewport.height}px`;
  }
  window.visualViewport?.addEventListener('resize', fit);
  window.visualViewport?.addEventListener('scroll', fit);
  previous.onclick = () => show(current - 1);
  next.onclick = () => show(current + 1);
  close.onclick = () => panel.close();
  input.oninput = () => {
    page.blocks[current].text = input.value;
    draw(current);
    saver.changed({ blocks: page.blocks });
  };

  app.className = 'photo-page';
  app.replaceChildren(header(date, status), ...(notice.childNodes.length ? [notice] : []), tools, el('div', { className: 'desk' }, sheet), panel);
  scrollTo(0, 0);
  return {
    id: page.id,
    save: saver.save,
    hash: () => `#/page/${page.id}`,
    close() {
      URL.revokeObjectURL(url);
      window.visualViewport?.removeEventListener('resize', fit);
      window.visualViewport?.removeEventListener('scroll', fit);
    },
  };
}
