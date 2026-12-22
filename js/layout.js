// 추출한 문단을 페이지 위에 놓는다. 단위는 페이지 너비를 1000으로 본 값이다.
//
// 상자 높이는 믿지 않는다. 줄이 조금만 휘거나 기울어도 상자가 글씨보다 훨씬 높아진다(ticket1).
// 글자 크기는 줄 길이와 크기 3단계로 정하고, 글은 상자의 세로 가운데에 놓는다.

const LEVEL = { large: 1.4, medium: 1, small: .8 };
const median = list => list.sort((a, b) => a - b)[list.length >> 1];

let pen;
function widthInEm(line) {
  pen ||= Object.assign(document.createElement('canvas').getContext('2d'), { font: '100px -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif' });
  return pen.measureText(line).width / 100;
}

export function placeParagraphs(paragraphs, photo) {
  const height = 1000 * photo.h / photo.w;
  const items = paragraphs.map(p => {
    const [x1, y1, x2, y2] = p.box, em = Math.max(...p.lines.map(widthInEm), .5);
    return { p, em, x: x1 * 1000, y: y1 * height, w: Math.max((x2 - x1) * 1000, 1), h: Math.max((y2 - y1) * height, 1) };
  });
  // 단계마다 대표 크기를 하나씩 정한다. 짧은 줄은 상자 여백의 영향이 커서 긴 줄부터 본다.
  const sizeOf = level => {
    const own = items.filter(i => i.p.size === level), long = own.filter(i => i.em >= 6);
    return own.length ? median((long.length ? long : own).map(i => i.w / i.em)) : null;
  };
  const medium = sizeOf('medium') || median(items.map(i => i.w / i.em / LEVEL[i.p.size])) || 20;
  const sizes = {
    medium,
    large: Math.max(sizeOf('large') || 0, medium * LEVEL.large),
    small: Math.min(sizeOf('small') || Infinity, medium * LEVEL.small),
  };

  for (const i of items) {
    const n = i.p.lines.length;
    i.font = Math.min(sizes[i.p.size], i.w / i.em * 1.15); // 옆 글을 덮지 않게 상자 너비를 크게 넘지 않는다
    i.lineHeight = n === 1 ? 1.3 : Math.min(Math.max(i.h / n / i.font, 1.2), 2);
    i.textW = i.em * i.font;
    i.textH = n * i.lineHeight * i.font;
    i.top = Math.max(i.y + (i.h - i.textH) / 2, 0);
  }
  // 위에서부터 보며, 그래도 겹치는 문단은 바로 아래로 내린다.
  const placed = [];
  for (const i of [...items].sort((a, b) => (a.top + a.textH / 2) - (b.top + b.textH / 2))) {
    for (const o of placed) {
      const across = i.x < o.x + o.textW && o.x < i.x + i.textW;
      if (across && i.top < o.top + o.textH && o.top < i.top + i.textH) i.top = o.top + o.textH;
    }
    placed.push(i);
    placed.sort((a, b) => a.top - b.top);
  }
  return items.map(i => ({
    id: crypto.randomUUID(),
    text: i.p.lines.join('\n'),
    size: i.p.size,
    place: { x: i.x, y: i.top, font: i.font, lineHeight: i.lineHeight },
    source: { x: i.x, y: i.y, w: i.w, h: i.h },
  }));
}
