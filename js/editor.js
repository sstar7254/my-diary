// 페이지 화면. 글이 있는 페이지는 문단을 그 자리에서 고치고, 아직 읽지 못한 사진 페이지는 상태와 다시 시도를 보여준다.

import { el } from './ui.js?v=6';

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

  const fit = area => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px`; };
  const fields = page.blocks.map((block, i) => {
    const area = el('textarea', { value: block.text, rows: 1, className: block.size, ariaLabel: `문단 ${i + 1}`, placeholder: page.blocks.length === 1 ? '오늘 있었던 일을 적어 보세요' : '' });
    area.oninput = () => { block.text = area.value; fit(area); changed(); };
    // 글을 모두 지운 문단은 나갈 때 없앤다. 마지막 한 문단은 남긴다.
    area.onblur = () => {
      if (block.text.trim() || page.blocks.length === 1) return;
      page.blocks = page.blocks.filter(b => b !== block);
      area.remove();
      changed();
    };
    return area;
  });
  const paper = el('div', { className: 'paper' }, ...fields);
  // 글 아래 빈 곳을 누르면 마지막 문단에 이어 쓴다.
  paper.onclick = event => {
    if (event.target !== paper) return;
    const last = paper.lastElementChild;
    if (event.clientY > last.getBoundingClientRect().bottom) { last.focus(); last.setSelectionRange(last.value.length, last.value.length); }
  };
  // 폭이 바뀌거나 글꼴이 늦게 열리면 높이를 다시 맞춘다.
  let width = 0;
  const watcher = new ResizeObserver(() => { if (paper.clientWidth !== width) { width = paper.clientWidth; paper.querySelectorAll('textarea').forEach(fit); } });

  app.className = 'editor';
  app.replaceChildren(header(dateField(page, changed), status), paper);
  watcher.observe(paper);
  fields.forEach(fit);
  scrollTo(0, 0);
  if (isNew) fields[0].focus();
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
