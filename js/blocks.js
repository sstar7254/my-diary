// 문단을 나누고 합치고 자리를 정하는 계산. 화면은 건드리지 않고 새 문단 목록을 돌려준다.
//
// place: { x, y, w }. 모두 종이 폭을 1로 본 값이다. w가 null이면 글 길이에 맞춘다.

// 글자 크기(px). 직접 정한 fontSize가 없으면 사진에서 읽은 3단계로 정한다.
export const MIN_FONT = 12, MAX_FONT = 48;
const START = { small: 16, medium: 17, large: 23 };
export const fontSizeOf = block => block.fontSize ?? START[block.size];

// 나눌 수 있는 자리. 낱말의 시작 위치이고, 띄어 쓴 곳이 없으면 글자마다 나눌 수 있다.
export function pieces(text) {
  const words = [...text.matchAll(/\S+/g)];
  return (words.length > 1 ? words : [...text.matchAll(/\S/gu)]).map(m => ({ at: m.index, text: m[0] }));
}

// at 앞뒤로 나눈다. 나눈 자리의 띄어쓰기와 줄바꿈만 없어진다.
export function splitBlock(blocks, id, at) {
  return blocks.flatMap(b => b.id !== id ? [b] : [
    { ...b, text: b.text.slice(0, at).trimEnd() },
    { ...b, id: crypto.randomUUID(), text: b.text.slice(at), place: b.place && { ...b.place } },
  ]);
}

// 앞에 있는 문단에 뒤 문단을 새 줄로 잇는다. 어느 쪽을 먼저 골랐는지는 상관없다.
export function mergeBlocks(blocks, id, otherId) {
  const [first, second] = blocks.filter(b => b.id === id || b.id === otherId);
  const text = [first.text, second.text].filter(t => t.trim()).join('\n');
  return blocks.filter(b => b !== second).map(b => b === first ? { ...b, text } : b);
}

// 문단 목록은 늘 읽는 순서(위에서 아래, 같은 높이면 왼쪽부터)로 둔다. 합치기와 검색이 이 순서를 쓴다.
export const inReadingOrder = blocks => blocks.every(b => b.place)
  ? [...blocks].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x) : blocks;

// 다른 문단과 거의 맞으면 꼭 맞춘다. 나란히 놓은 문단의 순서가 1-2픽셀 차이로 뒤바뀌지 않는다.
export function snap(value, targets, near) {
  const best = targets.reduce((a, b) => Math.abs(b - value) < Math.abs(a - value) ? b : a, Infinity);
  return Math.abs(best - value) <= near ? best : value;
}
