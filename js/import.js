// 사진 올리기: 사진을 페이지로 먼저 저장하고, 그다음 글자를 읽는다.
// 다 읽으면 글만 남기고 사진은 지운다. 실패하거나 앱이 도중에 꺼지면 사진이 남아 있어 다시 시도할 수 있다.

import { newPage } from './store.js?v=7';
import { preparePhoto } from './photo.js?v=7';
import { readPhoto, resolveDate } from './extract.js?v=7';
import { toBlocks } from './layout.js?v=7';
import { today } from './ui.js?v=7';

// 읽은 글을 페이지로 만든다. 여러 날이 적힌 위클리는 하루씩 나누고, 아니면 한 페이지로 둔다.
export function splitByDay(page, { date, cells, paragraphs }) {
  const blocks = toBlocks(paragraphs), done = { photo: null, extraction: { state: 'done', cells: cells.length } };
  const byDay = new Map();
  // 문단에 날짜가 없으면 문단의 가운데가 들어 있는 칸의 날짜를, 그것도 없으면 바로 앞 문단의 날짜를 쓴다.
  const cellOf = ([x1, y1, x2, y2]) => cells.find(({ box: b }) => { const x = (x1 + x2) / 2, y = (y1 + y2) / 2; return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]; });
  const days = paragraphs.map(p => resolveDate(p.day, page.date) || resolveDate(cellOf(p.box)?.day, page.date));
  let day = days.find(Boolean);
  blocks.forEach((block, i) => {
    day = days[i] || day;
    byDay.set(day, [...(byDay.get(day) || []), block]);
  });
  if (byDay.size > 1) {
    const sheetId = crypto.randomUUID();
    return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([on, own], i) =>
      ({ ...page, ...done, id: crypto.randomUUID(), date: on, dateFrom: 'text', blocks: own, sheetId, createdAt: page.createdAt + i }));
  }
  const read = page.dateFrom === 'user' ? null : resolveDate(date, page.date) || day;
  return [{ ...page, ...done, blocks, ...(read && { date: read, dateFrom: 'text' }) }];
}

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
      if (!read.paragraphs.length) throw new Error('이 사진에서 글을 찾지 못했습니다.');
      const pages = await store.replacePage(id, page => splitByDay(page, read));
      return pages?.length;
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
    queue = queue.then(() => extract(id)).catch(console.error).then(count => { running.delete(id); return onChange(id, count); }).catch(console.error);
  }

  return {
    start,
    isRunning: id => running.has(id),
    // 사진을 남기던 때에 다 읽은 페이지에서 사진을 지운다. 글이 없는 페이지의 사진은 남긴다.
    async tidy() {
      for (const page of await store.listPages()) {
        if (page.photo && page.extraction.state === 'done' && page.blocks.length) {
          await store.updatePage(page.id, p => ({ ...p, photo: null, blocks: p.blocks.map(({ source, ...b }) => ({ ...b, place: null })) }));
        }
      }
    },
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
