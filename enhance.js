// 文字認識の前処理。OCR に渡す画像だけを調整し、保存する画像は変えない。
//  1. 小さい画像は拡大（文字の高さを認識に適した大きさにする）
//  2. 影・照明ムラの除去（局所的な紙の明るさで割って平坦化）
//  3. 明暗の範囲を広げる（1〜99パーセンタイルを 0〜255 に伸長）

const ENHANCE_MIN_WIDTH = 1600; // これより幅が小さい画像は拡大する
const ENHANCE_MAX_SCALE = 3;    // 拡大倍率の上限
const ENHANCE_BLOCK_DIV = 24;   // 背景推定のブロック数（短辺を何分割するか）

// canvas を前処理し、{ canvas, scale } を返す。scale は元画像に対する拡大倍率。
function enhanceForOcr(src) {
  const scale = Math.min(ENHANCE_MAX_SCALE, Math.max(1, ENHANCE_MIN_WIDTH / src.width));
  const W = Math.round(src.width * scale);
  const H = Math.round(src.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, W, H);

  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const n = W * H;

  // 1) グレースケール化
  const gray = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    gray[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }

  // 2) 背景（紙の明るさ）の推定：ブロックごとの最大値（紙は文字より明るい）を
  //    3x3 で平滑化し、画素ごとに双線形補間する
  const block = Math.max(16, Math.round(Math.min(W, H) / ENHANCE_BLOCK_DIV));
  const gw = Math.ceil(W / block);
  const gh = Math.ceil(H / block);
  const grid = new Float32Array(gw * gh);
  for (let y = 0; y < H; y++) {
    const gy = Math.floor(y / block);
    for (let x = 0; x < W; x++) {
      const k = gy * gw + Math.floor(x / block);
      const v = gray[y * W + x];
      if (v > grid[k]) grid[k] = v;
    }
  }
  const smooth = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let sum = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = gy + dy;
          const xx = gx + dx;
          if (yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue;
          sum += grid[yy * gw + xx];
          cnt++;
        }
      }
      smooth[gy * gw + gx] = sum / cnt;
    }
  }

  const norm = new Float32Array(n);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = fx - x0;
      const top = smooth[y0 * gw + x0] * (1 - tx) + smooth[y0 * gw + x1] * tx;
      const bot = smooth[y1 * gw + x0] * (1 - tx) + smooth[y1 * gw + x1] * tx;
      const bg = Math.max(1, top * (1 - ty) + bot * ty);
      norm[y * W + x] = Math.min(255, (gray[y * W + x] * 255) / bg);
    }
  }

  // 3) 1〜99パーセンタイルでコントラストを伸長
  const hist = new Uint32Array(256);
  for (let p = 0; p < n; p++) hist[Math.round(norm[p])]++;
  const pick = (ratio) => {
    const target = n * ratio;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };
  const lo = pick(0.01);
  const hi = Math.max(lo + 1, pick(0.99));
  const scaleC = 255 / (hi - lo);

  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const v = Math.min(255, Math.max(0, (norm[p] - lo) * scaleC));
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, scale };
}
