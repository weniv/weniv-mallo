// 스킬: 어떤 일을 어떤 순서로 할지 적은 글. Claude 등에서 쓰는 스킬 파일(SKILL.md, .skill, .zip)을 그대로 넣을 수 있다.
//   AI에게 늘 가는 것은 이름과 설명뿐이고, 부탁과 맞을 때 read_skill로 글을 읽는다.
//   스킬에 든 스크립트는 실행하지 않는다. 안전 검사(safety.js)를 느슨하게 할 수도 없다.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const MAX_FILES = 300;
const MAX_BYTES = 30 * 1024 * 1024;
const READ_LIMIT = 16_000;
const MAX_TEXT = 1024 * 1024;
const BLOCKED = /\.(exe|dll|com|scr|pif|msi|msix|msixbundle|appx|appxbundle|appinstaller|appref-ms|bat|cmd|ps1|psm1|vbs|vbe|jse|wsf|wsh|lnk|url|reg|hta|cpl|msc|inf|jar|iso|img|vhdx?|ahk|settingcontent-ms)$/i;
/** Windows가 파일로 다루지 못하거나 다른 이름으로 바꿔 만드는 이름 */
const BAD_NAME = /[:*?"<>|\u0000-\u001f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const TEXT = /\.(md|txt|json|csv|tsv|html?|css|xml|ya?ml|js|mjs|cjs|ts|py|sh)$/i;

const clip = (text, length) => (text.length > length ? `${text.slice(0, length)}…` : text);
const nameOf = (value) => {
  const name = String(value || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, "-").slice(0, 64).replace(/^[.-]+|[.-]+$/g, "");
  return BAD_NAME.test(name) ? "" : name;
};

/** 맨 위 --- 사이의 이름과 설명을 읽는다. 여러 줄로 적은 설명(>, |)도 읽는다 */
const parseSkill = (source) => {
  const text = source.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const meta = {};
  let key = "";
  for (const line of match[1].split("\n")) {
    const found = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (found) {
      key = found[1];
      meta[key] = /^[>|][+-]?$/.test(found[2].trim()) ? "" : found[2].trim();
    } else if (key && /^\s+\S/.test(line)) meta[key] = `${meta[key]} ${line.trim()}`.trim();
  }
  const bare = (value) => String(value || "").replace(/^(["'])([\s\S]*)\1$/, "$2").trim();
  const name = nameOf(bare(meta.name));
  return name ? { name, description: bare(meta.description), body: match[2].trim() } : null;
};

/** 압축 파일에서 파일을 하나씩 꺼낸다 (저장·deflate만, 크기를 넘으면 멈춘다) */
const unzip = (data) => {
  const broken = () => new Error("압축 파일을 읽지 못했어요.");
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw broken();
  const count = data.readUInt16LE(end + 10);
  if (count > MAX_FILES * 4) throw new Error(`파일이 너무 많아요 (${MAX_FILES}개까지).`);
  let at = data.readUInt32LE(end + 16);
  let total = 0;
  const files = [];
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw broken();
    const method = data.readUInt16LE(at + 10);
    const packed = data.readUInt32LE(at + 20);
    const size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength).replace(/\\/g, "/");
    const head = data.readUInt32LE(at + 42);
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    if (name.endsWith("/")) continue;
    if (head + 30 > data.length) throw broken();
    const start = head + 30 + data.readUInt16LE(head + 26) + data.readUInt16LE(head + 28);
    const raw = data.subarray(start, start + packed);
    let body;
    if (method === 0) body = raw;
    else if (method === 8 && size <= MAX_BYTES) body = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
    else throw broken();
    // 목록에 적힌 크기는 속일 수 있어 실제로 꺼낸 크기로 센다
    if (body.length !== size) throw broken();
    total += body.length;
    if (total > MAX_BYTES) throw new Error("스킬이 너무 커요 (30MB까지).");
    files.push({ name, data: body });
    if (files.length > MAX_FILES) throw new Error(`파일이 너무 많아요 (${MAX_FILES}개까지).`);
  }
  return files;
};

/** 폴더 안의 파일을 모두 읽는다 */
const readFolder = (folder, { names = false } = {}) => {
  const files = [];
  let total = 0;
  const visit = (at, prefix) => {
    for (const item of fs.readdirSync(at, { withFileTypes: true })) {
      if (item.name.startsWith(".") || item.name === "node_modules") continue;
      if (item.isDirectory()) visit(path.join(at, item.name), `${prefix}${item.name}/`);
      else if (item.isFile()) {
        total += fs.statSync(path.join(at, item.name)).size;
        if (files.length >= MAX_FILES || total > MAX_BYTES) throw new Error("스킬이 너무 커요 (파일 300개, 30MB까지).");
        files.push({ name: `${prefix}${item.name}`, data: names ? null : fs.readFileSync(path.join(at, item.name)) });
      }
    }
  };
  visit(folder, "");
  return files;
};

const createSkills = ({ folder }) => {
  const homeOf = (name) => path.join(folder, nameOf(name));
  const load = (name) => {
    try {
      const found = parseSkill(fs.readFileSync(path.join(homeOf(name), "SKILL.md"), "utf8"));
      return found && { ...found, name: nameOf(name) };
    } catch {
      return null;
    }
  };
  const list = () => {
    try {
      return fs.readdirSync(folder, { withFileTypes: true }).filter((item) => item.isDirectory() && !item.name.startsWith(".")).map((item) => load(item.name)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, "ko"));
    } catch {
      return [];
    }
  };
  const fileName = (name) => (name.toLowerCase() === "skill.md" ? "SKILL.md" : name);
  /** 파일 묶음을 스킬 하나로 넣는다. 다 쓴 뒤에 제 이름을 붙여, 하다 만 것이 남아도 목록에 보이지 않는다 */
  const put = (files) => {
    const main = files.find((file) => file.name.toLowerCase() === "skill.md");
    const skill = main && parseSkill(main.data.toString("utf8"));
    if (!skill) throw new Error("스킬 파일이 아니에요. 맨 위 --- 사이에 name과 description이 있어야 해요.");
    const home = homeOf(skill.name);
    if (fs.existsSync(home)) throw new Error(`'${skill.name}' 스킬이 이미 있어요. 바꾸려면 먼저 지워 주세요.`);
    fs.mkdirSync(folder, { recursive: true });
    const temp = fs.mkdtempSync(path.join(folder, ".넣는 중-"));
    try {
      for (const { name, data } of files) {
        const target = path.resolve(temp, fileName(name));
        if (name.split("/").some((part) => !part || BAD_NAME.test(part)) || !target.startsWith(temp + path.sep)) throw new Error("스킬 안의 파일 이름이나 자리가 이상해서 넣지 않았어요.");
        if (BLOCKED.test(name)) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, data);
      }
      fs.renameSync(temp, home);
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true });
      throw error;
    }
    return skill.name;
  };

  return {
    folder,
    homeOf,
    nameOf,
    list,
    /** 사용자가 고른 파일을 넣는다. 압축 파일에 스킬이 여럿이면 모두 넣고, 넣은 이름들(added)과 넣지 못한 까닭(problems)을 돌려준다 */
    add(file) {
      if (/\.(zip|skill)$/i.test(file)) {
        if (fs.statSync(file).size > MAX_BYTES) throw new Error("스킬이 너무 커요 (30MB까지).");
        const files = unzip(fs.readFileSync(file));
        const roots = files.filter(({ name }) => /(^|\/)skill\.md$/i.test(name)).map(({ name }) => name.slice(0, -"SKILL.md".length));
        const tops = roots.filter((root) => !roots.some((other) => other !== root && root.startsWith(other)));
        if (!tops.length) throw new Error("압축 파일 안에 SKILL.md가 없어요.");
        const added = [];
        const problems = [];
        for (const root of tops) {
          try {
            added.push(put(files.filter(({ name }) => name.startsWith(root)).map(({ name, data }) => ({ name: name.slice(root.length), data }))));
          } catch (error) {
            problems.push(error.message);
          }
        }
        if (!added.length) throw new Error(problems.join(" "));
        return { added, problems };
      }
      if (!/\.md$/i.test(file)) throw new Error("SKILL.md, .skill, .zip 파일을 골라 주세요.");
      if (fs.statSync(file).size > MAX_TEXT) throw new Error("글이 너무 길어요 (1MB까지).");
      const skill = parseSkill(fs.readFileSync(file, "utf8"));
      const home = path.dirname(file);
      // 스킬 폴더 안의 SKILL.md를 골랐으면 폴더를 통째로 넣는다
      if (skill && path.basename(file).toLowerCase() === "skill.md" && nameOf(path.basename(home)) === skill.name) return { added: [put(readFolder(home))], problems: [] };
      return { added: [put([{ name: "SKILL.md", data: fs.readFileSync(file) }])], problems: [] };
    },
    /** 대화로 만든 스킬 */
    save({ name, description, text }) {
      const id = nameOf(name);
      if (!id) throw new Error("스킬 이름을 적으세요.");
      const line = String(description).replace(/\s+/g, " ").trim();
      return put([{ name: "SKILL.md", data: Buffer.from(`---\nname: ${id}\ndescription: ${line}\n---\n\n${String(text).trim()}\n`) }]);
    },
    /** AI가 읽는다. file을 비우면 SKILL.md와 함께 든 파일 목록 */
    read(name, file = "") {
      const skill = load(name);
      if (!skill) return null;
      const home = homeOf(name);
      if (!file) {
        const others = readFolder(home, { names: true }).map((item) => item.name).filter((item) => item !== "SKILL.md");
        return `${clip(skill.body, READ_LIMIT)}${others.length ? `\n\n[함께 든 파일. 필요한 것만 file로 읽는다] ${others.slice(0, 80).join(", ")}` : ""}`;
      }
      const target = path.resolve(home, file);
      if (!target.startsWith(home + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) return "그런 파일은 없어요.";
      return TEXT.test(target) ? clip(fs.readFileSync(target, "utf8"), READ_LIMIT) : `글 파일이 아니에요. 앱으로 열 때 쓸 자리: ${target}`;
    },
  };
};

/** AI에게 늘 주는 목록 */
const skillIndex = (skills, limit = 5000) => clip(skills.map(({ name, description }) => `- ${name}: ${clip(description, 220)}`).join("\n"), limit);

/** 부탁의 낱말이 이름과 설명에 둘 이상 나오는 스킬 하나. 목록만 보고 지나치는 작은 AI에게 글을 바로 줄 때 쓴다 */
const skillFor = (skills, request) => {
  const asked = String(request).toLowerCase().replace(/\s+/g, "");
  const scored = skills
    .map(({ name, description }) => ({ name, hits: new Set(`${name} ${description}`.toLowerCase().split(/[^0-9a-z가-힣]+/).map((word) => word.replace(/(으로|에서|에게|까지|부터|하고|[을를이가은는의에로와과도])$/, "")).filter((word) => word.length >= 2 && !COMMON.test(word) && asked.includes(word))).size }))
    .filter(({ hits }) => hits >= 2)
    .sort((a, b) => b.hits - a.hits);
  return scored.length && scored[0].hits > (scored[1]?.hits || 0) ? scored[0].name : "";
};
const COMMON = /^(작성|사용|만들|때|할|쓸|쓴|한다|해줘|요청|부탁|정리|사용자|스킬|오늘|내용)$/;

module.exports = { createSkills, parseSkill, unzip, skillIndex, skillFor };
