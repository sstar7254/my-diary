import { openStore, newPage } from './store.js?v=8';
import { createImporter } from './import.js?v=8';
import { showTextPage, showPhotoPage } from './editor.js?v=8';
import { el, today, readable } from './ui.js?v=8';
import { VERSION } from './version.js?v=8';

const app = document.getElementById('app');
let store, importer;
let editor = null; // 지금 열린 페이지 화면. unsaved()면 확정하지 않은 배치가 있다. save()로 남은 글을 저장하고 close()로 닫는다.
let turn = 0;      // 화면을 빠르게 오갈 때 늦게 끝난 이전 화면을 버린다.
let news = '';     // 목록에 한 번 보여줄 소식

// ---------- 목록 ----------
function installHint() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '';
  return el('aside', { className: 'hint' },
    el('strong', {}, '홈 화면에 추가한 뒤 그 앱에서 쓰세요.'),
    el('p', {}, 'Safari의 공유 버튼에서 ‘홈 화면에 추가’를 누르면 됩니다. 브라우저에서 쓴 글은 홈 화면 앱에 보이지 않을 수 있고, 오래 열지 않으면 지워질 수 있습니다.'));
}

function summary(page) {
  const text = page.blocks.map(b => b.text).join('\n').trim();
  if (text) return text;
  if (!page.photo) return '빈 페이지';
  if (importer.isRunning(page.id)) return '사진 · 글자를 읽는 중';
  return '사진 · 글자를 읽지 못함';
}

function uploadButton() {
  const input = el('input', { type: 'file', accept: 'image/*', multiple: true });
  const label = el('label', { className: 'button primary' }, '사진 올리기', input);
  input.onchange = async () => {
    const files = [...input.files];
    if (!files.length) return;
    input.disabled = true;
    label.firstChild.data = '사진 준비 중';
    try {
      const { ids, failed } = await importer.add(files);
      if (failed) alert(`열지 못한 사진이 ${failed}장 있습니다.`);
      if (ids.length) navigator.storage?.persist?.().catch(() => {});
      if (ids.length === 1) location.hash = `#/page/${ids[0]}`;
      else await route();
    } catch (error) {
      console.error(error);
      alert('사진을 저장하지 못했습니다. 휴대폰 저장 공간을 확인해 주세요.');
      await route();
    }
  };
  return label;
}

async function showList(mine) {
  const pages = await store.listPages();
  if (mine !== turn) return;
  const byDate = new Map();
  for (const page of pages) byDate.set(page.date, [...(byDate.get(page.date) || []), page]);

  const days = [...byDate].map(([date, group]) => el('section', { className: 'day' },
    el('h2', {}, el('time', { dateTime: date }, readable(date))),
    el('ul', {}, ...group.map(page => el('li', {}, el('a', { href: `#/page/${page.id}` }, summary(page)))))));

  app.className = 'list';
  app.replaceChildren(
    el('header', {}, el('h1', {}, 'my-diary'), el('a', { href: '#/settings' }, '설정')),
    ...(news ? [el('p', { className: 'hint', role: 'status' }, news)] : []),
    installHint(),
    ...(days.length ? days : [el('p', { className: 'empty' }, '아직 쓴 페이지가 없습니다.')]),
    el('nav', { className: 'actions' }, uploadButton(), el('a', { className: 'button', href: '#/new' }, '새 페이지')));
  news = '';
}

// ---------- 설정 ----------
async function showSettings(mine) {
  const [key, usage, pages] = await Promise.all([store.getSetting('geminiKey'), store.listUsage(), store.listPages()]);
  const last = pages.filter(p => p.extraction?.cells !== undefined).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (mine !== turn) return;
  const month = today().slice(0, 7);
  const sameMonth = usage.filter(u => { const d = new Date(u.at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === month; });
  const total = sameMonth.reduce((sum, u) => sum + u.cost, 0);

  const input = el('input', { type: 'password', autocomplete: 'off', placeholder: key ? '저장된 키가 있습니다' : 'Gemini API 키', ariaLabel: 'Gemini API 키' });
  const status = el('p', { role: 'status', className: 'status' });
  const form = el('form', {}, input, el('div', { className: 'tools' },
    el('button', { className: 'primary' }, '키 저장'),
    ...(key ? [el('button', { type: 'button', onclick: async () => { await store.setSetting('geminiKey', ''); await route(); } }, '키 지우기')] : [])), status);
  form.onsubmit = async event => {
    event.preventDefault();
    const value = input.value.trim();
    if (!/^[\x21-\x7e]+$/.test(value)) { status.textContent = '키를 다시 확인해 주세요.'; return; }
    try {
      await store.setSetting('geminiKey', value);
      input.value = '';
      input.placeholder = '저장된 키가 있습니다';
      status.textContent = '저장했습니다.';
    } catch (error) { console.error(error); status.textContent = '저장하지 못했습니다.'; }
  };

  app.className = 'settings';
  app.replaceChildren(
    el('header', {}, el('a', { href: '#/', className: 'back' }, '목록'), el('h1', {}, '설정')),
    el('section', {}, el('h2', {}, 'Gemini API 키'),
      el('p', {}, '키는 이 휴대폰에만 저장합니다. 사진을 올리면 글자를 읽기 위해 그 사진을 Google Gemini로 보내고, 다 읽으면 앱에서 지웁니다. 글은 보내지 않습니다.'), form),
    el('section', {}, el('h2', {}, '이번 달 AI 사용료'),
      el('p', { className: 'total' }, `$${total.toFixed(2)}`),
      el('p', {}, `글자 읽기 ${sameMonth.length}번. 앱이 토큰 수로 계산한 금액이라 실제 청구액과 조금 다를 수 있습니다.`)),
    el('section', {}, el('h2', {}, '앱 정보'),
      el('p', {}, `버전 ${VERSION}${last ? ` · 마지막 사진에서 찾은 날짜 칸 ${last.extraction.cells}개` : ''}`)));
}

// ---------- 이동 ----------
async function route() {
  const mine = ++turn;
  if (editor) {
    const leaving = editor;
    // 주소만 되돌린다. 화면을 다시 그리면 저장하지 않은 글과 배치가 사라진다.
    const stay = () => history.replaceState(null, '', leaving.hash());
    if (leaving.unsaved?.()) {
      if (!confirm('배치를 저장하지 않았습니다. 저장하지 않고 나가면 바꾸기 전 배치로 돌아갑니다. 나갈까요?')) return stay();
      leaving.forget();
    }
    if (!await leaving.save() && !confirm('저장하지 못한 글이 있습니다. 버리고 나갈까요?')) return stay();
    if (mine !== turn) return;
    leaving.close();
    editor = null;
  }
  const [, kind, id] = location.hash.split('/');
  if (kind === 'new') { editor = showTextPage(app, store, newPage(today()), true); return; }
  if (kind === 'settings') return showSettings(mine);
  if (kind === 'page') {
    const page = await store.getPage(id), photo = page?.photo && await store.getPhoto(id);
    if (mine !== turn) return;
    if (page) { editor = photo ? showPhotoPage(app, store, importer, page, photo) : showTextPage(app, store, page, false); return; }
    history.replaceState(null, '', '#/');
  }
  return showList(mine);
}

function fail(error) {
  console.error(error);
  app.className = 'list';
  app.replaceChildren(el('p', { className: 'empty error', role: 'alert' },
    `저장 공간을 열지 못했습니다. ${error?.message?.includes('my-diary') ? error.message : '개인정보 보호 브라우징이라면 끄고 다시 열어 주세요.'}`));
}

addEventListener('hashchange', () => route().catch(fail));
// 앱을 끄거나 다른 앱으로 넘어가기 직전에 남은 글을 저장한다. 확정하지 않은 배치는 저장하지 않는다.
addEventListener('pagehide', () => editor?.save());
document.addEventListener('visibilitychange', () => { if (document.hidden) editor?.save(); });

openStore().then(opened => {
  store = opened;
  // 글자 읽기가 끝나면 그 페이지나 목록을 보고 있을 때만 화면을 새로 그린다.
  importer = createImporter(store, (id, count) => {
    if (count > 1) news = `사진 한 장을 날짜별로 ${count}개 페이지로 나눴습니다.`;
    if (editor?.id === id && count > 1) location.hash = '#/'; // 나뉜 날짜들을 목록에서 보여준다
    else if (editor ? editor.id === id : app.className === 'list') return route();
  });
  return importer.tidy().catch(console.error).then(route);
}).catch(fail);
