// 사진 올리기: 사진을 페이지로 먼저 저장하고, 그다음 글자를 읽는다.
// 읽기에 실패하거나 앱이 도중에 꺼져도 사진은 이미 저장되어 있어 다시 시도할 수 있다.

import { newPage } from './store.js';
import { preparePhoto } from './photo.js';
import { readPhoto, resolveDate } from './extract.js';
import { placeParagraphs } from './layout.js';
import { today } from './ui.js';

export function createImporter(store, onChange) {
  const running = new Set();
  let queue = Promise.resolve();

  async function extract(id) {
    let usage;
    try {
      const key = await store.getSetting('geminiKey');
      if (!key) throw new Error('설정에서 API 키를 넣으면 글자를 읽을 수 있습니다.');
      const photo = await store.getPhoto(id);
      const read = await readPhoto(photo, key);
      usage = read.usage;
      const blocks = placeParagraphs(read.paragraphs, photo);
      await store.updatePage(id, page => {
        const date = page.dateFrom === 'user' ? null : resolveDate(read.date, page.date);
        return { ...page, blocks, extraction: { state: 'done' }, ...(date && { date, dateFrom: 'text' }) };
      });
    } catch (error) {
      usage ||= error.usage;
      console.error(error);
      await store.updatePage(id, page => ({ ...page, extraction: { state: 'failed', message: error.message } }));
    } finally {
      if (usage) await store.addUsage(usage).catch(console.error);
    }
  }

  // 여러 장은 한 장씩 차례로 읽는다.
  function start(id) {
    if (running.has(id)) return;
    running.add(id);
    queue = queue.then(() => extract(id)).catch(console.error).then(() => { running.delete(id); return onChange(id); }).catch(console.error);
  }

  return {
    start,
    isRunning: id => running.has(id),
    // 저장한 페이지의 id 목록과 열지 못한 사진 수를 돌려준다.
    async add(files) {
      const ids = [];
      let failed = 0;
      for (const file of files) {
        let photo;
        try { photo = await preparePhoto(file); } catch (error) { console.error(error); failed++; continue; }
        const page = newPage(photo.takenOn || today(), {
          dateFrom: photo.takenOn ? 'photo' : 'today',
          blocks: [],
          photo: { w: photo.w, h: photo.h },
          extraction: { state: 'pending' },
        });
        await store.addPage(page, photo);
        ids.push(page.id);
        start(page.id);
      }
      return { ids, failed };
    },
  };
}
