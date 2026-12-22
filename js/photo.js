// 고른 사진을 저장하고 보낼 모양으로 준비한다: 열기, 기울기 바로 세우기, 줄이기, 촬영일 읽기.

const MAX_EDGE = 3000; // 요청 크기 한도(20MB) 안에서 작은 글씨가 남는 크기

const fitSize = (w, h, edge) => {
  const k = Math.min(1, edge / Math.max(w, h));
  return [Math.max(Math.round(w * k), 1), Math.max(Math.round(h * k), 1)];
};
const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height });

// HEIC는 아이폰 Safari가 직접 연다. createImageBitmap이 못 열면 img로 한 번 더 시도한다.
async function decode(file) {
  try {
    const b = await createImageBitmap(file);
    return { src: b, w: b.width, h: b.height, free: () => b.close() };
  } catch {
    const img = new Image(), url = URL.createObjectURL(file);
    img.src = url;
    try { await img.decode(); } catch (error) { URL.revokeObjectURL(url); throw error; }
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, free: () => URL.revokeObjectURL(url) };
  }
}

// 글줄의 기울기(도, 시계 방향이 +)를 잰다. 주변보다 어두운 점을 글씨로 보고, 어느 각도로 모아야 줄이 가장 또렷한지 찾는다.
function skewAngle(src, sw, sh) {
  const [w, h] = fitSize(sw, sh, 900), g = canvas(w, h).getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, W = w + 1, sum = new Float64Array(W * (h + 1)), gray = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
    const i = y * w + x;
    gray[i] = px[i * 4] * .3 + px[i * 4 + 1] * .59 + px[i * 4 + 2] * .11;
    row += gray[i];
    sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row;
  }
  const R = 12, xs = [], ys = [];
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) {
    const mean = (sum[(y + R) * W + x + R] - sum[(y - R) * W + x + R] - sum[(y + R) * W + x - R] + sum[(y - R) * W + x - R]) / (4 * R * R);
    if (gray[y * w + x] < mean * .82) { xs.push(x); ys.push(y); }
  }
  if (xs.length < 300) return 0;
  const step = Math.ceil(xs.length / 40000);
  const score = deg => {
    const s = Math.sin(deg * Math.PI / 180), c = Math.cos(deg * Math.PI / 180), bins = new Float64Array(w + h + w);
    for (let i = 0; i < xs.length; i += step) bins[Math.round(ys[i] * c - xs[i] * s) + w]++;
    let total = 0;
    for (let i = 1; i < bins.length; i++) total += (bins[i] - bins[i - 1]) ** 2;
    return total;
  };
  const coarse = [];
  for (let a = -20; a <= 20; a += .5) coarse.push([score(a), a]);
  const middle = coarse.map(v => v[0]).sort((a, b) => a - b)[coarse.length >> 1];
  let best = coarse.reduce((a, b) => b[0] > a[0] ? b : a);
  if (best[0] < middle * 1.3) return 0; // 줄이 뚜렷하지 않으면 건드리지 않는다
  for (let a = best[1] - .4; a <= best[1] + .45; a += .1) { const v = score(a); if (v > best[0]) best = [v, a]; }
  return Math.abs(best[1]) < 1 ? 0 : best[1];
}

// 사진 파일 안의 EXIF에서 촬영일(YYYY-MM-DD)을 읽는다. JPG와 HEIC 모두 'Exif\0\0' 뒤에 같은 구조가 있다.
export function takenOn(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  try {
    for (let i = bytes.indexOf(0x45); i >= 0 && i + 14 < bytes.length; i = bytes.indexOf(0x45, i + 1)) {
      if (view.getUint32(i) !== 0x45786966 || view.getUint16(i + 4) !== 0) continue;
      const base = i + 6, order = view.getUint16(base), little = order === 0x4949;
      if ((!little && order !== 0x4d4d) || view.getUint16(base + 2, little) !== 42) continue;
      const find = (ifd, tag) => {
        for (let n = view.getUint16(ifd, little), k = 0; k < n; k++) {
          const entry = ifd + 2 + k * 12;
          if (view.getUint16(entry, little) === tag) return base + view.getUint32(entry + 8, little);
        }
      };
      const exif = find(base + view.getUint32(base + 4, little), 0x8769);
      const at = exif && find(exif, 0x9003); // DateTimeOriginal
      if (!at) return null;
      const m = /^(\d{4}):(\d\d):(\d\d)/.exec(String.fromCharCode(...bytes.subarray(at, at + 10)));
      return m && m[1] > '1900' ? `${m[1]}-${m[2]}-${m[3]}` : null;
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // 잘린 EXIF는 촬영일이 없는 것으로 본다
  }
  return null;
}

export async function preparePhoto(file) {
  const date = takenOn(await file.arrayBuffer());
  const image = await decode(file);
  try {
    const rad = -skewAngle(image.src, image.w, image.h) * Math.PI / 180, cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    const fullW = image.w * cos + image.h * sin, fullH = image.w * sin + image.h * cos;
    const [w, h] = fitSize(fullW, fullH, MAX_EDGE), k = w / fullW, c = canvas(w, h), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.translate(w / 2, h / 2);
    g.rotate(rad);
    g.scale(k, k);
    g.drawImage(image.src, -image.w / 2, -image.h / 2, image.w, image.h);
    // 다시 저장하면서 촬영 위치 정보도 빠진다
    const blob = await new Promise(resolve => c.toBlob(resolve, 'image/jpeg', .92));
    c.width = c.height = 0; // 아이폰의 캔버스 메모리를 바로 돌려준다
    if (!blob) throw new Error('사진을 저장할 모양으로 바꾸지 못했습니다');
    return { blob, w, h, takenOn: date };
  } finally {
    image.free();
  }
}
