import { openStore, newPage } from './store.js';

const app = document.getElementById('app');
let store;
let editor = null; // 지금 열린 편집 화면. leave()로 남은 글을 저장하고 닫는다.
let turn = 0;      // 화면을 빠르게 오갈 때 늦게 끝난 이전 화면을 버린다.

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const pad = n => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const readable = date => {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('ko', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(y, m - 1, d));
};
const pageText = page => page.blocks.map(b => b.text).join('\n\n');

// ---------- 목록 ----------
function installHint() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '';
  return el('aside', { className: 'hint' },
    el('strong', {}, '홈 화면에 추가한 뒤 그 앱에서 쓰세요.'),
    el('p', {}, 'Safari의 공유 버튼에서 ‘홈 화면에 추가’를 누르면 됩니다. 브라우저에서 쓴 글은 홈 화면 앱에 보이지 않을 수 있고, 오래 열지 않으면 지워질 수 있습니다.'));
}

async function showList(mine) {
  const pages = await store.listPages();
  if (mine !== turn) return;
  const byDate = Map.groupBy ? Map.groupBy(pages, p => p.date)
    : pages.reduce((m, p) => m.set(p.date, [...(m.get(p.date) || []), p]), new Map());

  const days = [...byDate].map(([date, group]) => el('section', { className: 'day' },
    el('h2', {}, el('time', { dateTime: date }, readable(date))),
    el('ul', {}, ...group.map(page => el('li', {},
      el('a', { href: `#/page/${page.id}` }, pageText(page).trim() || '빈 페이지'))))));

  app.className = 'list';
  app.replaceChildren(
    el('header', {}, el('h1', {}, 'my-diary')),
    installHint(),
    ...(days.length ? days : [el('p', { className: 'empty' }, '아직 쓴 페이지가 없습니다.')]),
    el('a', { className: 'new', href: '#/new' }, '새 페이지'));
  scrollTo(0, 0);
}

// ---------- 편집 ----------
function showEditor(page, isNew) {
  const block = page.blocks[0];
  const status = el('span', { className: 'status', role: 'status' });
  const date = el('input', { type: 'date', value: page.date, required: true, ariaLabel: '페이지 날짜' });
  const text = el('textarea', { value: block.text, placeholder: '오늘 있었던 일을 적어 보세요', ariaLabel: '글' });
  let timer, dirty = false, saving = Promise.resolve(true);

  // 저장은 한 번에 하나씩, 부른 순서대로 한다. 저장에 성공했는지를 돌려준다.
  function save() {
    clearTimeout(timer);
    if (!dirty) return saving;
    dirty = false;
    const snapshot = structuredClone(page);
    return saving = saving.then(async () => {
      try {
        await store.savePage(snapshot);
        if (isNew) {
          isNew = false;
          if (location.hash === '#/new') history.replaceState(null, '', `#/page/${page.id}`);
          navigator.storage?.persist?.().catch(() => {});
        }
        if (!dirty) status.textContent = '저장됨';
        status.classList.remove('error');
        return true;
      } catch (error) {
        dirty = true;
        status.textContent = '저장하지 못했습니다. 글을 복사해 두세요.';
        status.classList.add('error');
        console.error(error);
        return false;
      }
    });
  }
  function changed() {
    // 아무것도 쓰지 않은 새 페이지는 남기지 않는다.
    if (isNew && !block.text.trim()) { dirty = false; clearTimeout(timer); status.textContent = ''; return; }
    dirty = true;
    status.textContent = '저장 중';
    clearTimeout(timer);
    timer = setTimeout(save, 300);
  }

  text.oninput = () => { block.text = text.value; changed(); };
  date.onchange = () => {
    if (!date.value) { date.value = page.date; return; }
    page.date = date.value;
    changed();
  };

  app.className = 'editor';
  app.replaceChildren(
    el('header', {}, el('a', { href: '#/', className: 'back' }, '목록'), date, status),
    text);
  editor = { save, hash: () => isNew ? '#/new' : `#/page/${page.id}` };
  if (isNew) text.focus();
}

// ---------- 이동 ----------
async function route() {
  const mine = ++turn;
  if (editor) {
    const leaving = editor;
    if (!await leaving.save() && !confirm('저장하지 못한 글이 있습니다. 버리고 나갈까요?')) {
      // 주소만 되돌린다. 화면을 다시 그리면 저장하지 못한 글이 사라진다.
      history.replaceState(null, '', leaving.hash());
      return;
    }
    if (mine !== turn) return;
    editor = null;
  }
  const [, kind, id] = location.hash.split('/');
  if (kind === 'new') return showEditor(newPage(today()), true);
  if (kind === 'page') {
    const page = await store.getPage(id);
    if (mine !== turn) return;
    if (page) return showEditor(page, false);
    history.replaceState(null, '', '#/');
  }
  return showList(mine);
}

function fail(error) {
  console.error(error);
  app.className = 'list';
  app.replaceChildren(el('p', { className: 'empty error', role: 'alert' },
    '저장 공간을 열지 못했습니다. 개인정보 보호 브라우징이라면 끄고 다시 열어 주세요.'));
}

addEventListener('hashchange', () => route().catch(fail));
// 앱을 끄거나 다른 앱으로 넘어가기 직전에 남은 글을 저장한다.
addEventListener('pagehide', () => editor?.save());
document.addEventListener('visibilitychange', () => { if (document.hidden) editor?.save(); });

openStore().then(opened => { store = opened; return route(); }).catch(fail);
