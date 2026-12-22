// 저장 부분. 화면은 openStore()가 돌려주는 아래 함수만 쓴다.
// 다른 저장 방식(v2 동기화 등)으로 바꿀 때는 같은 함수를 가진 객체를 돌려주면 된다.
//
//   listPages()    모든 페이지. 최근 날짜가 먼저, 같은 날짜 안에서는 만든 순서
//   getPage(id)    페이지 하나. 없으면 undefined
//   savePage(page) 새로 넣거나 덮어쓰고, 저장이 끝난 페이지를 돌려준다
//
// 페이지: { id, date: 'YYYY-MM-DD', noteType, blocks: [{ id, text, size, box }], createdAt, updatedAt }
//   box는 페이지 안의 위치다. null이면 위치 없이 위에서부터 흐르는 글이다.

const DB_NAME = 'my-diary';
const DB_VERSION = 1;
export const DEFAULT_NOTE_TYPE = '일기';

export function newPage(date) {
  return {
    id: crypto.randomUUID(),
    date,
    noteType: DEFAULT_NOTE_TYPE,
    blocks: [{ id: crypto.randomUUID(), text: '', size: 'medium', box: null }],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

const result = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function openDatabase() {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('pages', { keyPath: 'id' });
  };
  return result(request);
}

export async function openStore() {
  let db = await openDatabase();

  // 아이폰은 앱이 오래 뒤에 있으면 연결을 끊기도 한다. 끊겼으면 한 번 다시 연다.
  async function transaction(mode) {
    try {
      return db.transaction('pages', mode);
    } catch (error) {
      if (error.name !== 'InvalidStateError') throw error;
      db = await openDatabase();
      return db.transaction('pages', mode);
    }
  }

  return {
    async listPages() {
      const pages = await result((await transaction('readonly')).objectStore('pages').getAll());
      return pages.sort((a, b) => b.date.localeCompare(a.date) || a.createdAt - b.createdAt);
    },

    async getPage(id) {
      return result((await transaction('readonly')).objectStore('pages').get(id));
    },

    async savePage(page) {
      const saved = { ...page, updatedAt: Date.now() };
      const tx = await transaction('readwrite');
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
        tx.objectStore('pages').put(saved);
      });
      return saved;
    },
  };
}
