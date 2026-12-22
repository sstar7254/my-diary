// 추출한 문단을 읽기 좋은 글로 바꾼다. 문단 순서와 크기 3단계는 남기고, 종이에서의 자리는 쓰지 않는다.
//
// 종이 폭이 모자라 바뀐 줄은 이어 붙이고, 목록이나 시처럼 일부러 바꾼 줄은 남긴다.
// 다음 줄의 첫 낱말이 윗줄 끝에 들어갈 자리가 있었는데도 줄을 바꿨으면 일부러 바꾼 것으로 본다.

const MARK = /^\s*(?:[·•◦○●*※→⇒↓+\-–—#☐☑✓]|\d+[.)]\s)/; // 목록 기호로 시작하는 줄

let pen;
function widthInEm(text) {
  pen ||= Object.assign(document.createElement('canvas').getContext('2d'), { font: '100px -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif' });
  return pen.measureText(text).width / 100;
}

function joinLines({ lines, box: [left, , right] }, pageRight) {
  const widths = lines.map(widthInEm), longest = Math.max(...widths);
  // 길이가 비슷하게 꽉 찬 줄이 셋 이상이면 그 길이가 곧 문단의 폭이다.
  const filled = widths.filter(w => w > longest * .88).length >= 3;
  // 아니면 페이지의 글 오른쪽 끝까지 쓸 수 있었다고 본다. 짧은 줄만 있는 문단을 잇지 않기 위해서다.
  const room = filled ? longest : longest * Math.max((pageRight - left) / Math.max(right - left, .01), 1);
  return lines.reduce((text, line, i) => {
    if (i === 0) return line.trim();
    const fits = widthInEm(`${lines[i - 1]} ${line.trim().split(/\s+/)[0]}`) < room * .92; // 손글씨 폭은 고르지 않아 조금 여유를 둔다
    return text + (fits || MARK.test(line) ? '\n' : ' ') + line.trim();
  }, '');
}

export function toBlocks(paragraphs) {
  const pageRight = Math.max(...paragraphs.map(p => p.box[2]));
  return paragraphs.map(p => ({ id: crypto.randomUUID(), text: joinLines(p, pageRight), size: p.size, place: null }));
}
