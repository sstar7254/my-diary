// 저장 부분. 화면은 openStore()가 돌려주는 아래 함수만 쓴다.
// 다른 저장 방식(v2 동기화 등)으로 바꿀 때는 같은 함수를 가진 객체를 돌려주면 된다.
//
//   listPages()                 모든 페이지. 최근 날짜가 먼저, 같은 날짜 안에서는 만든 순서
//   getPage(id)                 페이지 하나. 없으면 undefined
//   addPage(page, photo?)       새 페이지를 넣는다. 사진이 있으면 함께 저장한다
//   updatePage(id, change)      저장된 최신 페이지를 change(page)의 결과로 바꾼다. 없으면 undefined
//                               결과의 photo가 null이면 저장된 사진도 함께 지운다
//   replacePage(id, change)     updatePage와 같되 change가 페이지 목록을 돌려준다. 첫 페이지가 id를 이어받고 나머지는 새로 들어간다
//   getPhoto(id)                아직 글자를 읽지 못한 사진 { blob, w, h }
//   getSetting(name), setSetting(name, value)   이 휴대폰에만 두는 설정(API 키). 백업에 넣지 않는다
//   addUsage(entry), listUsage()                AI 사용료 기록
//
// 페이지: { id, date: 'YYYY-MM-DD', dateFrom, noteType, blocks, photo, extraction, sheetId, createdAt, updatedAt }
//   dateFrom    날짜의 출처. 'today' | 'photo' | 'text' | 'user'
//   blocks      [{ id, text, size: 'large' | 'medium' | 'small', place }]. 놓인 순서대로 둔다
//     fontSize  직접 정한 글자 크기(px). 없으면 size로 정한다
//     place     직접 옮긴 자리 { x, y, w }. 종이 폭을 1로 본 값이고 w가 null이면 글 길이에 맞춘다. place가 null이면 위에서부터 순서대로 흐르는 글
//   photo       글자를 읽을 사진의 크기 { w, h }. 다 읽으면 사진을 지우고 null이 된다
//   extraction  글자 추출 상태 { state: 'pending' | 'failed' | 'done', message }. 타이핑한 페이지는 null
//   sheetId     위클리처럼 여러 날이 적힌 사진 한 장을 하루씩 나눴을 때, 같은 사진에서 나온 페이지끼리 같은 값. 아니면 null

const DB_NAME = 'my-diary';
const DB_VERSION = 2;
export const DEFAULT_NOTE_TYPE = '일기';

export function newPage(date, fields = {}) {
  return {
    id: crypto.randomUUID(),
    date,
    dateFrom: 'today',
    noteType: DEFAULT_NOTE_TYPE,
    blocks: [{ id: crypto.randomUUID(), text: '', size: 'medium', place: null }],
    photo: null,
    extraction: null,
    sheetId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...fields,
  };
}

const result = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = tx => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = tx.onabort = () => reject(tx.error || new Error('저장이 중단되었습니다'));
});

async function openDatabase() {
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result, has = name => db.objectStoreNames.contains(name);
    if (!has('pages')) db.createObjectStore('pages', { keyPath: 'id' });
    if (!has('photos')) db.createObjectStore('photos', { keyPath: 'id' });
    if (!has('settings')) db.createObjectStore('settings', { keyPath: 'name' });
    if (!has('usage')) db.createObjectStore('usage', { keyPath: 'id' });
  };
  const db = await new Promise((resolve, reject) => {
    request.onblocked = () => reject(new Error('다른 창에 열린 my-diary를 닫고 다시 열어 주세요.'));
    result(request).then(resolve, reject);
  });
  db.onversionchange = () => db.close();
  return db;
}

export async function openStore() {
  let db = await openDatabase();

  // 아이폰은 앱이 오래 뒤에 있으면 연결을 끊기도 한다. 끊겼으면 한 번 다시 연다.
  async function transaction(names, mode) {
    try {
      return db.transaction(names, mode);
    } catch (error) {
      if (error.name !== 'InvalidStateError') throw error;
      db = await openDatabase();
      return db.transaction(names, mode);
    }
  }
  const read = async (name, run) => result(run((await transaction(name, 'readonly')).objectStore(name)));
  async function put(name, value) {
    const tx = await transaction(name, 'readwrite'), done = finished(tx);
    tx.objectStore(name).put(value);
    return done;
  }

  return {
    async listPages() {
      const pages = await read('pages', s => s.getAll());
      return pages.sort((a, b) => b.date.localeCompare(a.date) || a.createdAt - b.createdAt);
    },
    getPage: id => read('pages', s => s.get(id)),

    async addPage(page, photo) {
      // 사진은 Blob 대신 바이트로 둔다. 아이폰에서 저장한 Blob을 다시 못 여는 경우를 피한다.
      const bytes = photo && await photo.blob.arrayBuffer();
      const tx = await transaction(['pages', 'photos'], 'readwrite'), done = finished(tx);
      tx.objectStore('pages').put(page);
      if (photo) tx.objectStore('photos').put({ id: page.id, bytes, type: photo.blob.type, w: photo.w, h: photo.h });
      return done;
    },

    async replacePage(id, change) {
      const tx = await transaction(['pages', 'photos'], 'readwrite'), done = finished(tx), pages = tx.objectStore('pages');
      let saved;
      pages.get(id).onsuccess = ({ target: { result: old } }) => {
        if (!old) return;
        saved = change(old).map((page, i) => ({ ...page, id: i ? page.id : id, updatedAt: Date.now() }));
        for (const page of saved) pages.put(page);
        if (old.photo && !saved[0].photo) tx.objectStore('photos').delete(id);
      };
      await done;
      return saved;
    },
    async updatePage(id, change) {
      return (await this.replacePage(id, page => [change(page)]))?.[0];
    },

    async getPhoto(id) {
      const p = await read('photos', s => s.get(id));
      return p && { blob: new Blob([p.bytes], { type: p.type }), w: p.w, h: p.h };
    },

    getSetting: async name => (await read('settings', s => s.get(name)))?.value,
    setSetting: (name, value) => put('settings', { name, value }),
    addUsage: entry => put('usage', { id: crypto.randomUUID(), at: Date.now(), ...entry }),
    listUsage: () => read('usage', s => s.getAll()),
  };
}
