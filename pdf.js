// 最小構成のPDF書き出し。JPEG画像を1ページ1枚で埋め込む（外部ライブラリ不使用）。
// images: [{ bytes: Uint8Array(JPEG), w: 画素幅, h: 画素高さ }]
// 画像は150dpi相当としてポイント(1/72inch)に換算する。
function buildPdf(images, dpi = 150) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;

  const push = (data) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };

  const addObj = (num, body, stream) => {
    offsets[num] = length;
    if (stream) {
      push(`${num} 0 obj\n<< ${body} /Length ${stream.length} >>\nstream\n`);
      push(stream);
      push("\nendstream\nendobj\n");
    } else {
      push(`${num} 0 obj\n${body}\nendobj\n`);
    }
  };

  const n = images.length;
  if (n === 0) throw new Error("ページがありません");

  // オブジェクト番号: 1=Catalog, 2=Pages, 各ページ i に 3+3i(Page), 4+3i(Contents), 5+3i(Image)
  const pageNum = (i) => 3 + i * 3;
  const contentNum = (i) => 4 + i * 3;
  const imageNum = (i) => 5 + i * 3;
  const lastNum = 2 + n * 3;
  const pt = (px) => (px * 72) / dpi;

  push("%PDF-1.4\n%âãÏÓ\n");

  addObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const kids = images.map((_, i) => `${pageNum(i)} 0 R`).join(" ");
  addObj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);

  images.forEach((img, i) => {
    const W = pt(img.w);
    const H = pt(img.h);
    addObj(
      pageNum(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] ` +
        `/Resources << /XObject << /Im${i} ${imageNum(i)} 0 R >> >> ` +
        `/Contents ${contentNum(i)} 0 R >>`
    );
    const content = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /Im${i} Do Q`);
    addObj(contentNum(i), "", content);
    addObj(
      imageNum(i),
      `/Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
      img.bytes
    );
  });

  const xrefOffset = length;
  let xref = `xref\n0 ${lastNum + 1}\n0000000000 65535 f \n`;
  for (let k = 1; k <= lastNum; k++) {
    xref += String(offsets[k]).padStart(10, "0") + " 00000 n \n";
  }
  push(xref);
  push(
    `trailer\n<< /Size ${lastNum + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return new Blob(chunks, { type: "application/pdf" });
}
