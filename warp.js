// 台形補正（射影変換）。書類の四隅を長方形に引き伸ばす。

// 8x8 の連立方程式を部分ピボット付きガウス消去法で解く
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) throw new Error("射影変換の行列が特異です");
    [M[col], M[pivot]] = [M[pivot], M[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / M[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// 4点の対応から射影変換行列（dst の点 → src の点）を求める。戻り値は [h0..h7]（h8 = 1）
function computeHomography(dst, src) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x: u, y: v } = dst[i];
    const { x, y } = src[i];
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }
  return solveLinearSystem(A, b);
}

// quad: [左上, 右上, 右下, 左下]（src canvas の画素座標）を長方形に変換した canvas を返す
function warpPerspective(src, quad) {
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const [tl, tr, br, bl] = quad;
  const W = Math.max(1, Math.round(Math.max(dist(tl, tr), dist(bl, br))));
  const H = Math.max(1, Math.round(Math.max(dist(tl, bl), dist(tr, br))));
  const dst = [
    { x: 0, y: 0 },
    { x: W - 1, y: 0 },
    { x: W - 1, y: H - 1 },
    { x: 0, y: H - 1 },
  ];
  const [h0, h1, h2, h3, h4, h5, h6, h7] = computeHomography(dst, quad);

  const sctx = src.getContext("2d", { willReadFrequently: true });
  const sw = src.width;
  const sh = src.height;
  const s = sctx.getImageData(0, 0, sw, sh).data;

  const out = document.createElement("canvas");
  out.width = W;
  out.height = H;
  const octx = out.getContext("2d");
  const oimg = octx.createImageData(W, H);
  const od = oimg.data;

  for (let v = 0; v < H; v++) {
    for (let u = 0; u < W; u++) {
      const den = h6 * u + h7 * v + 1;
      const sx = (h0 * u + h1 * v + h2) / den;
      const sy = (h3 * u + h4 * v + h5) / den;
      // 双線形補間（範囲外は端の画素に揃える）
      const x = Math.min(sw - 1, Math.max(0, sx));
      const y = Math.min(sh - 1, Math.max(0, sy));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const o = (v * W + u) * 4;
      for (let c = 0; c < 3; c++) {
        const top = s[i00 + c] * (1 - fx) + s[i10 + c] * fx;
        const bot = s[i01 + c] * (1 - fx) + s[i11 + c] * fx;
        od[o + c] = top * (1 - fy) + bot * fy;
      }
      od[o + 3] = 255;
    }
  }
  octx.putImageData(oimg, 0, 0);
  return out;
}
