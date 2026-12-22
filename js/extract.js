// 사진 한 장을 Gemini로 보내 문단과 위치를 읽는다. 지시문과 설정은 ticket1에서 시험한 그대로다.

const MODEL = 'gemini-helium';
const PRICE = { input: 1.5, output: 7.5 }; // 100만 토큰당 달러. 2026-12-22 확인
const TIMEOUT = 180000;

const str = { type: 'string' }, int = { type: 'integer' };
const obj = p => ({ type: 'object', properties: p, required: Object.keys(p), additionalProperties: false });
const SCHEMA = obj({
  date: { anyOf: [str, { type: 'null' }] },
  paragraphs: { type: 'array', items: obj({
    lines: { type: 'array', items: str },
    size: { type: 'string', enum: ['large', 'medium', 'small'] },
    box_2d: { type: 'array', items: int, minItems: 4, maxItems: 4 } }) },
});
const INSTRUCTION = `이 사진은 한국어로 손글씨를 쓴 다이어리 페이지다. 손으로 쓴 글을 옮겨 적고 각 문단의 위치를 표시하라.

- 쓰인 그대로 옮긴다. 맞춤법, 띄어쓰기, 어색한 표현을 고치지 않는다. 읽을 수 없는 글자는 한 글자마다 □로 적는다.
- 서로 떨어져 있거나 글자 크기가 다른 글 덩어리는 다른 문단으로 나눈다. 문단은 사람이 읽는 순서로 놓는다.
- lines에는 종이에서 줄이 바뀐 곳마다 나눈 줄을 넣는다.
- box_2d는 그 문단의 손글씨를 딱 맞게 감싸는 상자이며 [ymin, xmin, ymax, xmax] 순서로 0-1000으로 정규화한 좌표다.
- size는 이 페이지 안에서 비교한 글자 크기다. 본문은 medium, 제목처럼 뚜렷이 큰 글씨는 large, 메모처럼 뚜렷이 작은 글씨는 small이다.
- date는 페이지에 적힌 작성 날짜를 YYYY-MM-DD로 적는다. 연도가 없으면 MM-DD로 적고, 날짜가 없으면 null이다. 추측하지 않는다.
- 그림, 스티커, 인쇄된 줄과 칸은 옮기지 않는다.`;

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

// { date, paragraphs: [{ lines, size, box: [x1, y1, x2, y2] (0-1) }], usage }를 돌려준다.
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
    const paragraphs = raw.paragraphs.filter(p => p.lines.join('').trim())
      .map(({ lines, size, box_2d: [y1, x1, y2, x2] }) => ({ lines, size, box: [x1, y1, x2, y2].map(v => v / 1000) }));
    return { date: raw.date, paragraphs, usage };
  } catch {
    throw failure('받은 답을 읽지 못했습니다.', usage);
  }
}

// 글에서 읽은 날짜를 YYYY-MM-DD로 맞춘다. 연도가 없으면 기준일(촬영일 또는 올린 날)과 같은 해로 보고,
// 그러면 기준일보다 미래가 되는 경우 지난해로 본다. 없는 날짜면 null이다.
export function resolveDate(text, reference) {
  const m = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/.exec(text?.trim() || '');
  if (!m) return null;
  const make = year => {
    const d = new Date(Date.UTC(year, m[2] - 1, m[3]));
    return d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3] ? d.toISOString().slice(0, 10) : null;
  };
  if (m[1]) return make(+m[1]);
  const year = +reference.slice(0, 4), same = make(year);
  return same && same <= reference ? same : make(year - 1) || same;
}
