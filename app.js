// スキャンアプリ本体。ページ単位で画質・回転を調整し、Excelとして保存する。

const MAX_SIDE = 2000; // 取り込み時の長辺上限(px)。ファイルサイズと処理時間の抑制用
const THUMB_WIDTH = 160;

const state = {
  pages: [], // { src: canvas, rotation: 0-3(90度単位), mode: 'color'|'gray'|'bw', rendered, thumbUrl }
  selected: -1,
};

const $ = (id) => document.getElementById(id);
const els = {
  capture: $("capture-input"),
  pick: $("file-input"),
  exportBtn: $("export-btn"),
  ocr: $("ocr-toggle"),
  offlinePrep: $("offline-prep"),
  warp: $("warp-toggle"),
  warpHint: $("warp-hint"),
  status: $("status"),
  emptyMsg: $("empty-msg"),
  editor: $("editor"),
  preview: $("preview"),
  mode: $("mode-select"),
  rotLeft: $("rotate-left"),
  rotRight: $("rotate-right"),
  moveUp: $("move-up"),
  moveDown: $("move-down"),
  del: $("delete-page"),
  pageList: $("page-list"),
  pageCount: $("page-count"),
};

// ---------- 画像取り込み ----------

async function fileToCanvas(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    bitmap = await createImageBitmap(file);
  }
  if (bitmap.width * bitmap.height > MAX_PIXELS) {
    bitmap.close?.();
    throw new Error("画像の画素数が多すぎます");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas;
}

// 入力の制限：1ファイルの大きさ・取り込み枚数・画像の画素数（メモリの使い過ぎ防止）
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 100;
const MAX_PIXELS = 60_000_000;

async function addFiles(files) {
  const picked = [...files].filter((f) => f.type.startsWith("image/"));
  if (picked.length === 0) {
    setStatus("画像ファイルを選択してください。");
    return;
  }
  const tooBig = picked.filter((f) => f.size > MAX_FILE_BYTES);
  const images = picked.filter((f) => f.size <= MAX_FILE_BYTES);
  if (state.pages.length + images.length > MAX_PAGES) {
    setStatus(`ページ数の上限（${MAX_PAGES}枚）を超えるため、取り込めません。`);
    return;
  }
  if (tooBig.length > 0) {
    setStatus(`${tooBig.length} 件は 1 ファイル ${MAX_FILE_BYTES / 1024 / 1024}MB を超えるため除外しました。`);
  }
  if (images.length === 0) return;
  for (let i = 0; i < images.length; i++) {
    setStatus(`読み込み中… ${i + 1}/${images.length}`);
    let src;
    try {
      src = await fileToCanvas(images[i]);
    } catch (err) {
      setStatus(`${images[i].name || "画像"} を読み込めませんでした：${err.message}`);
      continue;
    }
    const quad = detectDocumentQuad(src); // 書類の四隅（検出できなければ null）
    state.pages.push({
      src, // 元の画像
      quad, // 四隅 [左上, 右上, 右下, 左下]
      warp: true, // 台形補正を適用するか
      warped: null, // 補正後の画像（キャッシュ）
      rotation: 0,
      mode: "gray",
      rendered: null,
      thumbUrl: null,
    });
  }
  state.selected = state.pages.length - 1;
  setStatus(`${images.length} ページを追加しました。`);
  render();
}

// ---------- 画像処理 ----------

function rotateCanvas(src, quarterTurns) {
  if (quarterTurns === 0) return src;
  const swap = quarterTurns % 2 === 1;
  const canvas = document.createElement("canvas");
  canvas.width = swap ? src.height : src.width;
  canvas.height = swap ? src.width : src.height;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return canvas;
}

// 大津の方法で白黒の閾値を求める
function otsuThreshold(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let best = -1;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

function applyMode(src, mode) {
  if (mode === "color") return src;
  const w = src.width;
  const h = src.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const n = w * h;

  const gray = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    gray[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  if (mode === "bw") {
    const t = otsuThreshold(gray);
    for (let p = 0; p < n; p++) gray[p] = gray[p] > t ? 255 : 0;
  }
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    d[i] = d[i + 1] = d[i + 2] = gray[p];
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// 台形補正後の画像。四隅が検出できている場合のみ使い、結果はキャッシュする
function baseImage(page) {
  if (!page.warp || !page.quad) return page.src;
  if (!page.warped) page.warped = warpPerspective(page.src, page.quad);
  return page.warped;
}

function renderPage(page) {
  if (!page.rendered) {
    page.rendered = applyMode(rotateCanvas(baseImage(page), page.rotation), page.mode);
  }
  return page.rendered;
}

function invalidate(page) {
  page.rendered = null;
  page.thumbUrl = null;
}

function thumbUrlFor(page) {
  if (!page.thumbUrl) {
    const out = renderPage(page);
    const scale = Math.min(1, THUMB_WIDTH / out.width);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(out.width * scale));
    c.height = Math.max(1, Math.round(out.height * scale));
    c.getContext("2d").drawImage(out, 0, 0, c.width, c.height);
    page.thumbUrl = c.toDataURL("image/jpeg", 0.8);
  }
  return page.thumbUrl;
}

// ---------- 画面描画 ----------

function currentPage() {
  return state.pages[state.selected] ?? null;
}

function setStatus(text) {
  els.status.textContent = text;
}

function render() {
  renderList();
  renderEditor();
  updateButtons();
}

function renderList() {
  els.pageList.replaceChildren();
  state.pages.forEach((page, i) => {
    const li = document.createElement("li");
    li.className = "page-item" + (i === state.selected ? " active" : "");
    li.addEventListener("click", () => {
      state.selected = i;
      render();
    });
    const img = document.createElement("img");
    img.src = thumbUrlFor(page);
    img.alt = `ページ ${i + 1}`;
    const label = document.createElement("span");
    label.textContent = `${i + 1}ページ`;
    li.append(img, label);
    els.pageList.append(li);
  });
  els.pageCount.textContent = state.pages.length ? `(${state.pages.length})` : "";
}

function renderEditor() {
  const page = currentPage();
  els.emptyMsg.hidden = state.pages.length > 0;
  els.editor.hidden = !page;
  if (!page) return;
  const out = renderPage(page);
  els.preview.width = out.width;
  els.preview.height = out.height;
  els.preview.getContext("2d").drawImage(out, 0, 0);
  els.mode.value = page.mode;
  els.warp.checked = page.warp;
  els.warp.disabled = !page.quad;
  els.warpHint.textContent = page.quad
    ? "書類の輪郭を検出しました"
    : "書類の輪郭を検出できませんでした（補正なし）";
}

function updateExportLabel() {
  els.exportBtn.textContent = navigator.onLine === false ? "JPGで保存（オフライン）" : "Excelで保存";
}
window.addEventListener("online", () => { updateExportLabel(); updateButtons(); });
window.addEventListener("offline", () => { updateExportLabel(); updateButtons(); });

function updateButtons() {
  updateExportLabel();
  const has = state.pages.length > 0;
  const i = state.selected;
  els.exportBtn.disabled = !has;
  els.moveUp.disabled = i <= 0;
  els.moveDown.disabled = i < 0 || i >= state.pages.length - 1;
}

// ---------- 操作 ----------

function editSelected(change) {
  const page = currentPage();
  if (!page) return;
  change(page);
  invalidate(page);
  render();
}

els.capture.addEventListener("change", (e) => {
  addFiles(e.target.files);
  e.target.value = "";
});
els.pick.addEventListener("change", (e) => {
  addFiles(e.target.files);
  e.target.value = "";
});

els.mode.addEventListener("change", () =>
  editSelected((p) => (p.mode = els.mode.value))
);
els.warp.addEventListener("change", () =>
  editSelected((p) => (p.warp = els.warp.checked))
);
els.rotLeft.addEventListener("click", () =>
  editSelected((p) => (p.rotation = (p.rotation + 3) % 4))
);
els.rotRight.addEventListener("click", () =>
  editSelected((p) => (p.rotation = (p.rotation + 1) % 4))
);

function swapPages(a, b) {
  [state.pages[a], state.pages[b]] = [state.pages[b], state.pages[a]];
  state.selected = b;
  render();
}
els.moveUp.addEventListener("click", () => swapPages(state.selected, state.selected - 1));
els.moveDown.addEventListener("click", () => swapPages(state.selected, state.selected + 1));

els.del.addEventListener("click", () => {
  const page = currentPage();
  if (!page) return;
  if (!confirm(`${state.selected + 1}ページを削除しますか？`)) return;
  state.pages.splice(state.selected, 1);
  state.selected = Math.min(state.selected, state.pages.length - 1);
  setStatus("ページを削除しました。");
  render();
});

// オフライン対応：サービスワーカーを登録（http(s) のみ対応）
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// 文字認識に必要なファイル（ライブラリ・ワーカー・言語データ）を取得してキャッシュする
els.offlinePrep.addEventListener("click", async () => {
  els.offlinePrep.disabled = true;
  try {
    setStatus("オフライン準備中…（文字認識のファイルを取得します）");
    await fetch(OCR_LIB_URL, { cache: "no-store" }); // サービスワーカー経由で保存される
    if (!navigator.serviceWorker?.controller) {
      setStatus("一度ページを再読み込みしてから、もう一度「オフライン準備」を押してください。");
      return;
    }
    const worker = await getOcrWorker();
    // 1回認識させ、言語データまで読み込まれた状態にする
    const probe = document.createElement("canvas");
    probe.width = 240;
    probe.height = 64;
    const pc = probe.getContext("2d");
    pc.fillStyle = "#fff";
    pc.fillRect(0, 0, 240, 64);
    pc.fillStyle = "#000";
    pc.font = "36px sans-serif";
    pc.fillText("OCR 2026", 16, 46);
    await worker.recognize(probe);
    setStatus("準備完了。このページを開いた状態で、オフラインでも文字認識できます。");
  } catch (err) {
    setStatus(`オフライン準備に失敗しました: ${err.message}`);
  } finally {
    els.offlinePrep.disabled = false;
  }
});

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// オフライン時の保存：文字認識は行わず、各ページを JPG で保存する。
// 1ページなら .jpg、複数ページなら全ページを入れた .zip にする。
async function saveAsJpg() {
  const total = state.pages.length;
  const files = [];
  for (let i = 0; i < total; i++) {
    setStatus(`JPG作成中… ${i + 1}/${total}`);
    const out = renderPage(state.pages[i]);
    const blob = await new Promise((resolve, reject) =>
      out.toBlob((b) => (b ? resolve(b) : reject(new Error("画像の変換に失敗しました"))), "image/jpeg", 0.9)
    );
    files.push({
      name: `page-${String(i + 1).padStart(3, "0")}.jpg`,
      data: new Uint8Array(await blob.arrayBuffer()),
    });
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  if (total === 1) {
    downloadBlob(new Blob([files[0].data], { type: "image/jpeg" }), `scan-${stamp}.jpg`);
    setStatus("1 ページを JPG で保存しました（オフライン）。");
  } else {
    downloadBlob(buildZip(files), `scan-${stamp}.zip`);
    setStatus(`${total} ページを JPG（zip）で保存しました（オフライン）。`);
  }
}

els.exportBtn.addEventListener("click", async () => {
  if (state.pages.length === 0) return;
  els.exportBtn.disabled = true;
  if (navigator.onLine === false) {
    try {
      await saveAsJpg();
    } catch (err) {
      setStatus(`エラー: ${err.message}`);
    } finally {
      updateButtons();
    }
    return;
  }
  const useOcr = els.ocr.checked;
  const total = state.pages.length;
  let ocrError = null;
  let recognizedLines = 0;
  try {
    const images = [];
    for (let i = 0; i < total; i++) {
      const out = renderPage(state.pages[i]);
      setStatus(`画像を変換中… ${i + 1}/${total}`);
      const blob = await new Promise((resolve, reject) =>
        out.toBlob((b) => (b ? resolve(b) : reject(new Error("画像の変換に失敗しました"))), "image/jpeg", 0.9)
      );
      let lines = [];
      if (useOcr && !ocrError) {
        setStatus(`文字認識中… ${i + 1}/${total}（初回は言語データの取得に時間がかかります）`);
        try {
          lines = await recognizeCanvas(out);
          recognizedLines += lines.length;
        } catch (err) {
          ocrError = err.message; // 以降のページは文字認識を省略し、画像のみ出力する
        }
      }
      images.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: out.width, h: out.height, lines });
    }
    const xlsx = buildXlsx(images);
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
    const url = URL.createObjectURL(xlsx);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scan-${stamp}.xlsx`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    if (ocrError) {
      setStatus(`${total} ページを保存しました。文字認識は失敗したため画像のみです（${ocrError}）`);
    } else if (useOcr) {
      setStatus(`${total} ページのExcelファイルを保存しました（認識した行: ${recognizedLines}）。`);
    } else {
      setStatus(`${total} ページのExcelファイルを保存しました。`);
    }
  } catch (err) {
    setStatus(`エラー: ${err.message}`);
  } finally {
    updateButtons();
  }
});

render();
