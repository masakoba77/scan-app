// 最小構成のXLSX書き出し（外部ライブラリ不使用）。
// 1ページ = 1シートで、スキャン画像(JPEG)をシートに埋め込む。
// images: [{ bytes: Uint8Array(JPEG), w: 画素幅, h: 画素高さ }]

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// 無圧縮(STORE)のZIPを組み立てる。XLSXはZIP形式なので、圧縮なしでも有効。
function buildZip(files) {
  const enc = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  const parts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // 必要バージョン
    local.setUint16(6, 0x0800, true); // UTF-8フラグ
    local.setUint16(8, 0, true); // 無圧縮
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true); // 作成バージョン
    dir.setUint16(6, 20, true); // 必要バージョン
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, dosTime, true);
    dir.setUint16(14, dosDate, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, size, true);
    dir.setUint32(24, size, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);

    offset += 30 + name.length + size;
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const c of central) {
    parts.push(c);
    centralSize += c.length;
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  parts.push(new Uint8Array(end.buffer));

  return new Blob(parts, { type: "application/zip" });
}

// 列番号(1始まり)を Excel の列名に変換する (1→A, 27→AA)
function columnName(n) {
  let s = "";
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function xmlEscape(text) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "") // XMLで使えない制御文字を除去
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// cells: [{ row, col, text }]（行・列は1始まり）
function xlsxSheetXml(label, cells, textCol) {
  const rows = new Map();
  const add = (row, col, text) => {
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push({ col, text });
  };
  add(1, 1, label);
  for (const c of cells) add(c.row, c.col, c.text);

  const rowXml = [...rows.keys()]
    .sort((a, b) => a - b)
    .map((r) => {
      const cs = rows
        .get(r)
        .sort((a, b) => a.col - b.col)
        .map(
          (c) =>
            `<c r="${columnName(c.col)}${r}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(c.text)}</t></is></c>`
        )
        .join("");
      return `<row r="${r}">${cs}</row>`;
    })
    .join("");

  const cols = textCol
    ? `<cols><col min="${textCol}" max="${textCol}" width="60" customWidth="1"/></cols>`
    : "";

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `${cols}<sheetData>${rowXml}</sheetData>` +
    `<drawing r:id="rId1"/></worksheet>`
  );
}

function xlsxDrawingXml(cx, cy) {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<xdr:oneCellAnchor>` +
    `<xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>2</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
    `<xdr:ext cx="${cx}" cy="${cy}"/>` +
    `<xdr:pic>` +
    `<xdr:nvPicPr><xdr:cNvPr id="2" name="スキャン画像"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
    `<xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/>` +
    `<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
    `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>` +
    `</xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`
  );
}

function buildXlsx(images, maxDisplayPx = 720) {
  if (images.length === 0) throw new Error("ページがありません");
  const enc = new TextEncoder();
  const files = [];
  const add = (name, text) => files.push({ name, data: enc.encode(text) });
  const n = images.length;
  const EMU_PER_PX = 9525;
  const H = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
  const DOC_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const rels = (items) =>
    H + `<Relationships xmlns="${RELS_NS}">` +
    items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${DOC_REL}/${type}" Target="${target}"/>`).join("") +
    `</Relationships>`;

  // 画像ごとに表示サイズを決定（横幅 maxDisplayPx 以内、縦横比維持）
  // 既定の行の高さ(20px)・列の幅(64px)から、画像が占める行数・列数を求める
  const ROW_PX = 20;
  const COL_PX = 64;
  const IMAGE_TOP_ROW = 3; // 画像は3行目から配置する
  const layouts = images.map((img) => {
    const s = Math.min(1, maxDisplayPx / img.w);
    const cx = Math.round(img.w * s * EMU_PER_PX);
    const cy = Math.round(img.h * s * EMU_PER_PX);
    const colsSpanned = Math.ceil((cx / EMU_PER_PX) / COL_PX);
    return { cx, cy, scale: s, textCol: colsSpanned + 2 }; // 画像の右に1列空けて文字を置く
  });

  // 認識した行を、画像上の縦位置に合わせて行へ割り当てる（重なる場合は下へずらす）
  const textCells = images.map((img, i) => {
    const { scale, textCol } = layouts[i];
    const used = new Set();
    return img.lines
      .slice()
      .sort((a, b) => a.y0 - b.y0)
      .map((line) => {
        let row = IMAGE_TOP_ROW + Math.floor((line.y0 * scale) / ROW_PX);
        while (used.has(row)) row++;
        used.add(row);
        return { row, col: textCol, text: line.text };
      });
  });

  // 内容タイプ
  const overrides = [
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`,
  ];
  for (let i = 1; i <= n; i++) {
    overrides.push(`<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    overrides.push(`<Override PartName="/xl/drawings/drawing${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
  }
  add(
    "[Content_Types].xml",
    H + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="jpeg" ContentType="image/jpeg"/>` +
      overrides.join("") + `</Types>`
  );

  add("_rels/.rels", rels([["rId1", "officeDocument", "xl/workbook.xml"]]));

  // ブック本体とシート
  const sheetEntries = images.map((_, i) => `<sheet name="ページ${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("");
  add(
    "xl/workbook.xml",
    H + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
      `xmlns:r="${DOC_REL}"><sheets>${sheetEntries}</sheets></workbook>`
  );
  const wbRels = images.map((_, i) => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`]);
  wbRels.push([`rId${n + 1}`, "styles", "styles.xml"]);
  add("xl/_rels/workbook.xml.rels", rels(wbRels));

  add(
    "xl/styles.xml",
    H + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
      `</styleSheet>`
  );

  // 各シート・描画・画像
  images.forEach((img, i) => {
    const k = i + 1;
    const { cx, cy, textCol } = layouts[i];
    add(`xl/worksheets/sheet${k}.xml`, xlsxSheetXml(`${k}ページ`, textCells[i], textCol));
    add(`xl/worksheets/_rels/sheet${k}.xml.rels`, rels([["rId1", "drawing", `../drawings/drawing${k}.xml`]]));
    add(`xl/drawings/drawing${k}.xml`, xlsxDrawingXml(cx, cy));
    add(`xl/drawings/_rels/drawing${k}.xml.rels`, rels([["rId1", "image", `../media/image${k}.jpeg`]]));
    files.push({ name: `xl/media/image${k}.jpeg`, data: img.bytes });
  });

  return buildZip(files);
}
