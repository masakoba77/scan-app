// 文字認識（OCR）。Tesseract.js を使い、日本語の学習データ（jpn）で認識する。
// ライブラリ本体と言語データは実行時に CDN から読み込むため、リポジトリには含めない。

const OCR_LIB_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const OCR_LANG = "jpn";
const OCR_LANG_PATH = "https://cdn.jsdelivr.net/npm/@tesseract.js-data/jpn/4.0.0_best_int";

let ocrWorkerPromise = null;

function getOcrWorker() {
  if (!ocrWorkerPromise) {
    if (typeof Tesseract === "undefined") {
      return Promise.reject(new Error("文字認識ライブラリを読み込めませんでした。ネットワーク接続を確認してください"));
    }
    ocrWorkerPromise = Tesseract.createWorker(OCR_LANG, 1, { langPath: OCR_LANG_PATH }).catch((err) => {
      ocrWorkerPromise = null; // 次回の再試行を許す
      throw err;
    });
  }
  return ocrWorkerPromise;
}

// canvas を認識し、行ごとの { text, y0, y1 }（元の canvas 上の画素座標）を返す。
// enhance を省略すると前処理（enhance.js）を行う。
async function recognizeCanvas(canvas, { enhance = true } = {}) {
  const worker = await getOcrWorker();
  let input = canvas;
  let scale = 1;
  if (enhance) ({ canvas: input, scale } = enhanceForOcr(canvas));
  const { data } = await worker.recognize(input);
  // 日本語の文字の間に入りがちな空白を除き、英数字の間の空白は1つにまとめる
  const CJK = "\\u3000-\\u9fff\\uff00-\\uffef";
  const normalize = (s) =>
    s
      .replace(new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, "g"), "")
      .replace(/(?<=[0-9,.])\s+(?=[0-9,.])/g, "")
      .replace(/\s+/g, " ")
      .trim();
  return (data.lines ?? [])
    .map((line) => ({
      text: normalize(line.text),
      y0: line.bbox.y0 / scale,
      y1: line.bbox.y1 / scale,
    }))
    .filter((line) => line.text.length > 0);
}
