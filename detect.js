// 書類の四隅の検出（台形補正用）。
// 明るい紙を2値化し、最大の連結領域の外形から四隅を求める。
// 検出できない・補正の必要がない場合は null を返す。

const DETECT_MAX_SIDE = 320;   // 検出は縮小画像で行う
const DETECT_MIN_AREA = 0.2;   // 紙が画像の何割以上を占めれば書類とみなすか
const DETECT_MAX_AREA = 0.95;  // 紙が画像のほぼ全面なら補正不要とみなす
const DETECT_NO_OP_AREA = 0.92; // 四隅の囲む面積がこれ以上なら補正しない

// src: canvas。戻り値は [左上, 右上, 右下, 左下] の { x, y }（src の画素座標）か null
function detectDocumentQuad(src) {
  const scale = Math.min(1, DETECT_MAX_SIDE / Math.max(src.width, src.height));
  const w = Math.max(2, Math.round(src.width * scale));
  const h = Math.max(2, Math.round(src.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h;

  // グレースケール化 → 3x3 平均でノイズを抑える
  const gray = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    gray[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  const blur = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += gray[yy * w + xx];
          cnt++;
        }
      }
      blur[y * w + x] = sum / cnt;
    }
  }

  // 紙（明るい領域）を大津の方法で2値化（otsuThreshold は app.js で定義）
  const t = otsuThreshold(blur);
  const mask = new Uint8Array(n);
  for (let p = 0; p < n; p++) mask[p] = blur[p] > t ? 1 : 0;

  // 最大の連結領域（4近傍）を求める
  const seen = new Uint8Array(n);
  let best = null;
  const stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue;
    let top = 0;
    stack[top++] = s;
    seen[s] = 1;
    const members = [];
    while (top > 0) {
      const p = stack[--top];
      members.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[top++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[top++] = p + 1; }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[top++] = p - w; }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[top++] = p + w; }
    }
    if (!best || members.length > best.length) best = members;
  }
  if (!best) return null;

  const areaRatio = best.length / n;
  if (areaRatio < DETECT_MIN_AREA || areaRatio > DETECT_MAX_AREA) return null;

  // 四隅：x+y の最小・最大、x−y の最小・最大の点を各隅とする
  let tl = null, br = null, tr = null, bl = null;
  let minSum = Infinity, maxSum = -Infinity, maxDiff = -Infinity, minDiff = Infinity;
  for (const p of best) {
    const x = p % w;
    const y = (p - x) / w;
    const sum = x + y;
    const diff = x - y;
    if (sum < minSum) { minSum = sum; tl = { x, y }; }
    if (sum > maxSum) { maxSum = sum; br = { x, y }; }
    if (diff > maxDiff) { maxDiff = diff; tr = { x, y }; }
    if (diff < minDiff) { minDiff = diff; bl = { x, y }; }
  }
  const quad = [tl, tr, br, bl].map((p) => ({ x: p.x / scale, y: p.y / scale }));

  // 凸な四角形であることを確認
  if (!isConvexQuad(quad)) return null;

  // ほぼ全面なら補正は不要
  const area = polygonArea(quad);
  if (area >= src.width * src.height * DETECT_NO_OP_AREA) return null;

  return quad;
}

function polygonArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

function isConvexQuad(pts) {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const c = pts[(i + 2) % pts.length];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}
