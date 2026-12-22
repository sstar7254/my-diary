// 사진 한 장을 Gemini로 보내 문단과 위치를 읽는다. 지시문은 ticket1에서 시험한 것에 날짜 칸(day)을 더한 것이다.

const MODEL = 'gemini-helium';
const PRICE = { input: 1.5, output: 7.5 }; // 100만 토큰당 달러. 2026-12-22 확인
const TIMEOUT = 180000;

const str = { type: 'string' }, int = { type: 'integer' };
const obj = p => ({ type: 'object', properties: p, required: Object.keys(p), additionalProperties: false });
const box = { type: 'array', items: int, minItems: 4, maxItems: 4 };
const day = { anyOf: [str, { type: 'null' }] };
const SCHEMA = obj({
  day_cells: { type: 'array', items: obj({ day: str, box_2d: box }) }, // 먼저 찾게 해서 문단의 날짜를 정할 근거로 쓴다
  date: { anyOf: [str, { type: 'null' }] },
  paragraphs: { type: 'array', items: obj({
    lines: { type: 'array', items: str },
    size: { type: 'string', enum: ['large', 'medium', 'small'] },
    box_2d: box,
    day }) },
});
const INSTRUCTION = `이 사진은 한국어로 손글씨를 쓴 다이어리 페이지다. 손으로 쓴 글을 옮겨 적고 각 문단의 위치를 표시하라.

- 먼저 day_cells에 날짜별 칸을 모두 적는다. 위클리나 먼슬리 다이어리처럼 종이에 인쇄되거나 적힌 날짜(예: 14 MON, 15 TUE)마다 칸이 나뉘어 있으면, 칸마다 day와 그 칸 전체를 감싸는 box_2d를 적는다. day는 MM-DD로 적는다. 월은 페이지에 인쇄된 큰 숫자나 작은 달력에서 찾는다. 연도가 보이면 YYYY-MM-DD로, 월을 알 수 없으면 DD로 적는다. 글을 쓰지 않은 칸도 적는다. 날짜별 칸이 없는 페이지면 빈 목록이다.
- 쓰인 그대로 옮긴다. 맞춤법, 띄어쓰기, 어색한 표현을 고치지 않는다. 읽을 수 없는 글자는 한 글자마다 □로 적는다.
- 서로 떨어져 있거나 글자 크기가 다른 글 덩어리는 다른 문단으로 나눈다. 문단은 사람이 읽는 순서로 놓는다.
- lines에는 종이에서 줄이 바뀐 곳마다 나눈 줄을 넣는다.
- 문단의 box_2d는 그 문단의 손글씨를 딱 맞게 감싸는 상자이며 [ymin, xmin, ymax, xmax] 순서로 0-1000으로 정규화한 좌표다.
- size는 이 페이지 안에서 비교한 글자 크기다. 본문은 medium, 제목처럼 뚜렷이 큰 글씨는 large, 메모처럼 뚜렷이 작은 글씨는 small이다.
- date는 페이지에 적힌 작성 날짜를 YYYY-MM-DD로 적는다. 연도가 없으면 MM-DD로 적고, 날짜가 없으면 null이다. 추측하지 않는다.
- 문단의 day는 그 문단이 쓰인 day_cells 칸의 날짜다. day_cells가 비어 있으면 null이다. 서로 다른 칸의 글은 반드시 다른 문단으로 나눈다. 글 속에 나오는 사건의 날짜는 쓰지 않는다.
- 그림, 스티커, 인쇄된 글자와 줄과 칸은 lines에 옮기지 않는다.`;

const base64 = blob => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.split(',')[1]);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

const failure = (message, usage) => Object.assign(new Error(message), { usage });
function explain(status, detail) {
  if (/api key/i.test(detail) || status === 401) return '설정에서 API 키를 확인해 주세요.';
  if (status === 402 || /credit/i.test(detail)) return 'Gemini 크레딧이 부족합니다. 충전한 뒤 다시 시도해 주세요.';
  if (status === 429) return '사용 한도에 걸렸습니다. 잠시 뒤 다시 시도해 주세요.';
  if (status >= 500) return 'Gemini가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  return `Gemini 오류 ${status}: ${detail}`;
}

// { date, cells: [{ day, box }], paragraphs: [{ lines, size, box, day }], usage }를 돌려준다. box는 [x1, y1, x2, y2] (0-1)다.
// 돈이 든 뒤 실패하면 던진 오류에도 usage가 있다.
export async function readPhoto(photo, key) {
  const request = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(TIMEOUT),
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [
        { inlineData: { mimeType: 'image/jpeg', data: await base64(photo.blob) }, mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' } },
        { text: INSTRUCTION }] }],
      generationConfig: { maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: 'MEDIUM' },
        responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: SCHEMA } } } }),
  };
  let response, body;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, request);
    body = await response.json();
  } catch (error) {
    if (response && !response.ok) throw failure(explain(response.status, response.statusText));
    throw failure(error.name === 'TimeoutError' ? '3분 안에 답이 오지 않았습니다.' : '연결이 끊겼습니다. 인터넷을 확인해 주세요.');
  }
  if (!response.ok) throw failure(explain(response.status, body.error?.message || response.statusText));

  const u = body.usageMetadata || {}, candidate = body.candidates?.[0];
  const input = u.promptTokenCount || 0, output = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
  const usage = { model: MODEL, kind: 'extract', input, output, cost: (input * PRICE.input + output * PRICE.output) / 1e6 };
  if (candidate?.finishReason !== 'STOP') {
    throw failure(`글을 끝까지 읽지 못했습니다 (${body.promptFeedback?.blockReason || candidate?.finishReason || '빈 응답'}).`, usage);
  }
  try {
    const raw = JSON.parse(candidate.content.parts.filter(p => !p.thought).map(p => p.text || '').join(''));
    const toBox = ([y1, x1, y2, x2]) => [x1, y1, x2, y2].map(v => v / 1000);
    const cells = raw.day_cells.map(c => ({ day: c.day, box: toBox(c.box_2d) }));
    const paragraphs = raw.paragraphs.filter(p => p.lines.join('').trim())
      .map(({ lines, size, box_2d, day }) => ({ lines, size, box: toBox(box_2d), day }));
    return { date: raw.date, cells, paragraphs, usage };
  } catch {
    throw failure('받은 답을 읽지 못했습니다.', usage);
  }
}

// 읽은 날짜(2026-12-14, 12/14, 12월 14일, 14 MON 등)를 YYYY-MM-DD로 맞춘다. 빠진 연도나 월은 기준일(촬영일 또는 올린 날)에
// 가장 가까운 지난 날짜로 채운다. 위클리에는 며칠 뒤 칸도 미리 쓰므로 기준일 7일 뒤까지는 받아들인다.
// 없는 날짜면 null이다.
export function resolveDate(text, reference) {
  const n = (text?.match(/\d+/g) || []).map(Number);
  if (n.length === 3 && n[2] > 31) n.unshift(n.pop()); // 11/22/2026
  if (!n.length || n.length > 3) return null;
  const [day, month, year] = n.reverse();
  const iso = d => d.toISOString().slice(0, 10);
  if (year) {
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? iso(d) : null;
  }
  const d = new Date(`${reference}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  for (let i = 0; i < 366 * 8; i++, d.setUTCDate(d.getUTCDate() - 1)) {
    if (d.getUTCDate() === day && (!month || d.getUTCMonth() === month - 1)) return iso(d);
  }
  return null;
}
