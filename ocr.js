// 文字認識（OCR）。Tesseract.js を使い、日本語の学習データ（jpn）で認識する。
// ライブラリ本体と言語データは実行時に CDN から読み込むため、リポジトリには含めない。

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

// canvas を認識し、行ごとの { text, y0, y1 }（canvas 上の画素座標）を返す
async function recognizeCanvas(canvas) {
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(canvas);
  // 日本語の文字の間に入りがちな空白を除き、英数字の間の空白は1つにまとめる
  const CJK = "\\u3000-\\u9fff\\uff00-\\uffef";
  const normalize = (s) =>
    s
      .replace(new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, "g"), "")
      .replace(/\s+/g, " ")
      .trim();
  return (data.lines ?? [])
    .map((line) => ({
      text: normalize(line.text),
      y0: line.bbox.y0,
      y1: line.bbox.y1,
    }))
    .filter((line) => line.text.length > 0);
}
