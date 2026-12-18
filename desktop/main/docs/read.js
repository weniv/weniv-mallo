// 업무 문서에서 글만 꺼낸다: 한글(hwpx·hwp)·워드·엑셀·파워포인트·PDF·글 파일. 파일은 읽기만 하고, 이 컴퓨터 안에서 한다.
//   깨진 파일이 앱을 멈추지 않게 따로 도는 일꾼(worker.js)에서 부른다.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const MAX_FILE = 60 * 1024 * 1024;
const MAX_PART = 30 * 1024 * 1024;
const LIMIT = 12_000;
const READABLE = /\.(hwpx|hwp|docx|xlsx|pptx|pdf|txt|md|csv)$/i;

const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (text) => text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, name) => {
  if (name[0] !== "#") return entities[name.toLowerCase()] ?? all;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
});
const tidy = (text) => text.replace(/\r/g, "").replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, "").replace(/[ \t\u00a0\u3000]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** 압축 파일 안의 이름들과, 이름을 주면 그것만 풀어 주는 함수 */
const openZip = (data) => {
  let end = data.length - 22;
  const stop = Math.max(0, end - 66_000);
  while (end >= stop && data.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < stop) throw new Error("열 수 없는 파일");
  const entries = new Map();
  let at = data.readUInt32LE(end + 16);
  for (let index = data.readUInt16LE(end + 10); index > 0 && at + 46 <= data.length && data.readUInt32LE(at) === 0x02014b50; index -= 1) {
    const nameLength = data.readUInt16LE(at + 28);
    entries.set(data.toString("utf8", at + 46, at + 46 + nameLength), { method: data.readUInt16LE(at + 10), packed: data.readUInt32LE(at + 20), head: data.readUInt32LE(at + 42) });
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return {
    names: [...entries.keys()],
    text(name) {
      const entry = entries.get(name);
      if (!entry) return "";
      const start = entry.head + 30 + data.readUInt16LE(entry.head + 26) + data.readUInt16LE(entry.head + 28);
      const raw = data.subarray(start, start + entry.packed);
      return (entry.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART })).toString("utf8");
    },
  };
};
const numbered = (zip, pattern) => zip.names.filter((name) => pattern.test(name)).sort((a, b) => Number(/(\d+)\D*$/.exec(a)?.[1]) - Number(/(\d+)\D*$/.exec(b)?.[1]));
/** 글자 칸(tag)만 잇고 문단이 끝나는 곳에서 줄을 바꾼다 */
const words = (xml, tag, breaks) => plain(xml.replace(new RegExp(`<(?:${breaks})(?:\\s[^>]*)?/?>|</(?:${breaks})>`, "g"), "\n").replace(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>|<[^>]+>`, "g"), (all, inside) => (inside === undefined ? "" : inside.replace(/<[^>]+>/g, ""))));

const collect = (parts, read) => {
  let out = "";
  for (const part of parts) {
    out += `${read(part)}\n\n`;
    if (out.length > LIMIT * 2) break;
  }
  return out;
};

const readXlsx = (zip) => {
  const shared = [...zip.text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, inside]) => plain([...inside.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(([, text]) => text).join("")));
  const names = [...zip.text("xl/workbook.xml").matchAll(/<sheet\s[^>]*?name="([^"]*)"/g)].map(([, name]) => plain(name));
  return collect(numbered(zip, /^xl\/worksheets\/sheet\d+\.xml$/).slice(0, 5), (part) => {
    const rows = [...zip.text(part).matchAll(/<row\s[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 60).map(([, row]) =>
      [...row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attributes, cell = ""]) => {
        const value = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? "";
        if (/t="s"/.test(attributes)) return shared[Number(value)] || "";
        return plain(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(cell)?.[1] ?? value);
      }).filter(Boolean).join(" | "));
    return `[시트 ${names[Number(/(\d+)\.xml$/.exec(part)[1]) - 1] || part}]\n${rows.filter(Boolean).join("\n")}`;
  });
};

/** 옛 한글(hwp)과 옛 오피스 파일이 쓰는, 파일 속의 작은 파일 묶음 (Compound File Binary) */
const openCompound = (data) => {
  if (data.length < 512 || data.readUInt32BE(0) !== 0xd0cf11e0) throw new Error("열 수 없는 파일");
  const size = 1 << data.readUInt16LE(30);
  const small = 1 << data.readUInt16LE(32);
  const sector = (index) => data.subarray((index + 1) * size, (index + 2) * size);
  const tables = [];
  for (let index = 0; index < 109; index += 1) tables.push(data.readUInt32LE(76 + index * 4));
  const good = (index) => index < 0xfffffffa && (index + 1) * size < data.length;
  for (let next = data.readUInt32LE(68), guard = 0; good(next) && guard < 1000; guard += 1) {
    const block = sector(next);
    for (let at = 0; at < size - 4; at += 4) tables.push(block.readUInt32LE(at));
    next = block.readUInt32LE(size - 4);
  }
  const fat = Buffer.concat(tables.filter(good).map(sector));
  const chain = (start, table, read) => {
    const out = [];
    const seen = new Set();
    for (let next = start; next < 0xfffffffa && next * 4 + 4 <= table.length && !seen.has(next); next = table.readUInt32LE(next * 4)) {
      seen.add(next);
      out.push(read(next));
    }
    return Buffer.concat(out);
  };
  const folder = chain(data.readUInt32LE(48), fat, sector);
  const entries = [];
  for (let at = 0; at + 128 <= folder.length; at += 128) entries.push({ name: folder.toString("utf16le", at, at + Math.max(0, folder.readUInt16LE(at + 64) - 2)), type: folder[at + 66], left: folder.readUInt32LE(at + 68), right: folder.readUInt32LE(at + 72), child: folder.readUInt32LE(at + 76), start: folder.readUInt32LE(at + 116), size: folder.readUInt32LE(at + 120) });
  const smallTable = chain(data.readUInt32LE(60), fat, sector);
  const smallData = entries[0] ? chain(entries[0].start, fat, sector) : Buffer.alloc(0);
  const body = (entry) => (entry.size < data.readUInt32LE(56) ? chain(entry.start, smallTable, (index) => smallData.subarray(index * small, (index + 1) * small)) : chain(entry.start, fat, sector)).subarray(0, entry.size);
  const under = (entry) => {
    const found = [];
    const seen = new Set();
    const walk = [entry?.child];
    while (walk.length) {
      const index = walk.pop();
      if (index === undefined || index >= entries.length || seen.has(index)) continue;
      seen.add(index);
      found.push(entries[index]);
      walk.push(entries[index].left, entries[index].right);
    }
    return found;
  };
  return { find: (name) => entries.find((entry) => entry.name === name), under, body };
};

/** 글 칸(PARA_TEXT) 하나. 표·그림 자리를 가리키는 조종 글자는 건너뛴다 */
const hwpLine = (data) => {
  let out = "";
  for (let at = 0; at + 2 <= data.length; at += 2) {
    const code = data.readUInt16LE(at);
    if (code >= 32) out += String.fromCharCode(code);
    else if (code === 10 || code === 13) out += "\n";
    else if (code === 30 || code === 31) out += " ";
    else if (code > 0 && code < 24) {
      if (code === 9) out += " ";
      at += 14;
    }
  }
  return out;
};
const readHwp = (data) => {
  const box = openCompound(data);
  const flags = box.body(box.find("FileHeader")).readUInt32LE(36);
  if (flags & 2) throw new Error("비밀번호가 걸린 파일");
  let out = "";
  const sections = box.under(box.find("BodyText")).filter(({ name }) => /^Section\d+$/.test(name)).sort((a, b) => Number(a.name.slice(7)) - Number(b.name.slice(7)));
  for (const section of flags & 4 ? [] : sections) {
    const raw = box.body(section);
    const body = flags & 1 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_PART }) : raw;
    for (let at = 0; at + 4 <= body.length; ) {
      const head = body.readUInt32LE(at);
      at += 4;
      let size = head >>> 20;
      if (size === 0xfff) {
        if (at + 4 > body.length) break;
        size = body.readUInt32LE(at);
        at += 4;
      }
      if ((head & 0x3ff) === 67) out += `${hwpLine(body.subarray(at, at + size))}\n`;
      at += size;
    }
    if (out.length > LIMIT * 2) break;
  }
  // 배포용 문서는 본문이 잠겨 있다. 미리 보기 글이라도 읽는다
  const preview = out.trim() ? null : box.find("PrvText");
  return preview ? box.body(preview).toString("utf16le") : out;
};

let pdfjs = null;
const PDF_HOME = path.join(path.dirname(require.resolve("pdfjs-dist/package.json")));
const readPdf = async (data) => {
  // 읽는 부분을 먼저 불러 둔다. 안 그러면 설치판에 넣지 않은 pdf.worker.mjs를 찾다가 실패한다
  pdfjs ||= import("pdfjs-dist/legacy/build/pdf.worker.min.mjs").then(() => import("pdfjs-dist/legacy/build/pdf.min.mjs"));
  const { getDocument, VerbosityLevel } = await pdfjs;
  const job = getDocument({ data: new Uint8Array(data), cMapUrl: `${path.join(PDF_HOME, "cmaps").replace(/\\/g, "/")}/`, cMapPacked: true, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, verbosity: VerbosityLevel.ERRORS });
  try {
    const book = await job.promise;
    let out = "";
    for (let number = 1; number <= Math.min(book.numPages, 12) && out.length < LIMIT * 2; number += 1) {
      const { items } = await (await book.getPage(number)).getTextContent();
      out += `${items.map((item) => `${item.str ?? ""}${item.hasEOL ? "\n" : ""}`).join("")}\n\n`;
    }
    return out;
  } finally {
    await job.destroy().catch(() => {});
  }
};

const readText = (data) => {
  if (data[0] === 0xff && data[1] === 0xfe) return data.toString("utf16le");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("euc-kr").decode(data); // 메모장·엑셀이 예전 방식으로 저장한 글
  }
};

/** 문서의 글. 길면 앞부분만 준다. 읽을 수 없으면 오류 */
const readDocument = async (file) => {
  const kind = READABLE.exec(file)?.[1].toLowerCase();
  if (!kind) throw new Error("읽을 수 없는 종류");
  if (fs.statSync(file).size > MAX_FILE) throw new Error("너무 큰 파일");
  const data = fs.readFileSync(file);
  let text = "";
  if (kind === "pdf") text = await readPdf(data);
  else if (kind === "hwp") text = readHwp(data);
  else if (/txt|md|csv/.test(kind)) text = readText(data.subarray(0, 200_000));
  else {
    const zip = openZip(data);
    if (kind === "xlsx") text = readXlsx(zip);
    if (kind === "docx") text = words(zip.text("word/document.xml"), "w:t", "w:p|w:br|w:tab");
    if (kind === "pptx") text = collect(numbered(zip, /^ppt\/slides\/slide\d+\.xml$/), (part) => words(zip.text(part), "a:t", "a:p|a:br"));
    if (kind === "hwpx") text = collect(numbered(zip, /^Contents\/section\d+\.xml$/i), (part) => words(zip.text(part).replace(/<hp:shapeComment[\s\S]*?<\/hp:shapeComment>/g, ""), "hp:t", "hp:p|hp:lineBreak"));
  }
  return tidy(text).slice(0, LIMIT);
};

module.exports = { readDocument, READABLE };
