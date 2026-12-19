// 사용자가 "바탕화면에 있는 계약서"라고 하면 그 파일이 어디인지 찾는다.
// AI는 사용자 폴더의 이름도, 바탕 화면이 OneDrive 안에 있는지도 몰라 주소를 짐작하곤 한다.
const fs = require("node:fs");
const path = require("node:path");

const ALIASES = [
  ["바탕 화면", /^(바탕\s*화면|desktop)$/i],
  ["다운로드", /^(다운로드|내려받기|downloads?)$/i],
  ["문서", /^((내\s*)?문서|(my )?documents?)$/i],
  ["동영상", /^((내\s*)?동영상|비디오|(my )?videos?)$/i],
];
const MANY = 4000; // 폴더마다 찾아볼 이름의 한도
const plain = (name) => name.normalize("NFC").toLowerCase().replace(/[\s_\-()[\]]+/g, "");

/**
 * @param {Record<string, string>} places 이름(바탕 화면·다운로드·문서·동영상) → 폴더의 실제 자리
 * @param {(file: string) => boolean} [may] 이름을 알려도 되는 파일인지 (열쇠·비밀번호 파일은 알리지 않는다)
 */
const createPlaces = (places = {}, may = () => true) => {
  const isFile = (file) => {
    try { return fs.statSync(file).isFile(); } catch { return false; }
  };
  const folderOf = (word) => places[ALIASES.find(([, pattern]) => pattern.test(word.trim()))?.[0]] || "";

  /** 폴더와 그 바로 아래 폴더에 있는 파일 */
  const around = () => {
    const found = new Set();
    let seen = 0;
    // 그 폴더의 파일부터 다 보고 나서 아래 폴더로 들어간다
    const walk = (folder, deeper) => {
      const under = [];
      let items = [];
      try { items = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
      for (const item of items) {
        if ((seen += 1) > MANY) return;
        if (item.isFile()) found.add(path.join(folder, item.name));
        else if (deeper && item.isDirectory() && !item.name.startsWith(".")) under.push(path.join(folder, item.name));
      }
      for (const next of under) walk(next, false);
    };
    for (const folder of Object.values(places)) {
      seen = 0; // 문서 폴더에 파일이 많아도 바탕 화면을 마저 본다
      if (folder) walk(folder, true);
    }
    return [...found].filter(may);
  };

  /**
   * @param {string} value AI가 준 자리: 전체 경로, "바탕 화면\\이름", 이름만
   * @returns {{ file?: string, text?: string }} text: 찾지 못했거나 여럿일 때 AI에게 알릴 말
   */
  const find = (value) => {
    const asked = String(value || "").trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\");
    if (!asked) return { text: "파일 이름이 비어 있어요." };
    const whole = /^[a-z]:\\/i.test(asked);
    if (whole && isFile(asked)) return { file: asked };
    if (/^\\\\/.test(asked)) return { file: asked }; // 다른 컴퓨터의 자리는 보내기 규칙이 거절한다
    // 폴더 이름으로 시작하거나 사용자 폴더를 짐작해 쓴 주소는 진짜 폴더로 바꿔 본다
    const parts = asked.split("\\").filter(Boolean);
    const at = parts.findIndex((part, index) => index < parts.length - 1 && folderOf(part));
    // C:\Users\이름\Projects\문서 같은 남의 '문서' 폴더는 바꾸지 않는다
    const home = /^(~|%userprofile%)$/i.test(parts[0]) ? 1 : /^[a-z]:\\users\\/i.test(asked) ? 3 : 0;
    const guessed = at === home || (home > 0 && at === home + 1 && /^onedrive/i.test(parts[home]));
    if (at >= 0 && guessed && !parts.slice(at + 1).includes("..")) {
      const file = path.join(folderOf(parts[at]), ...parts.slice(at + 1));
      if (isFile(file)) return { file };
    }
    const name = path.win32.basename(asked);
    const files = around();
    const same = files.filter((file) => path.basename(file).normalize("NFC").toLowerCase() === name.normalize("NFC").toLowerCase());
    if (same.length === 1 && parts.length === 1) return { file: same[0] };
    const stem = plain(name.replace(/\.[a-z0-9]{1,5}$/i, ""));
    let near = same.length ? same : stem.length < 2 ? [] : files.filter((file) => {
      const other = plain(path.basename(file).replace(/\.[a-z0-9]{1,5}$/i, ""));
      return other.includes(stem) || (other.length > 2 && stem.includes(other));
    });
    // "견적서 바다물산"처럼 말을 덧붙여 짐작했으면 낱말 하나라도 겹치는 파일을 알려 준다 (고르는 것은 AI가 사용자에게 묻는다)
    const words = name.replace(/\.[a-z0-9]{1,5}$/i, "").split(/[\s_\-()[\]]+/).map(plain).filter((word) => word.length >= 2);
    const byWords = near.length || words.length < 2 ? [] : files.filter((file) => words.some((word) => plain(path.basename(file)).includes(word)));
    if (byWords.length) near = byWords;
    // 이름을 일부만 부른 것이고("임대 계약서") 맞는 파일이 하나뿐이면 그것이다. 보내기 전에 파일 이름을 보여 주고 묻는다
    const partly = stem.length >= 3 && !/\.[a-z0-9]{1,5}$/i.test(name) && near.length === 1 && plain(path.basename(near[0])).includes(stem);
    const inside = at >= 0 && guessed ? folderOf(parts[at]) : "";
    if (partly && (parts.length === 1 || (inside && near[0].startsWith(inside + path.sep)))) return { file: near[0] };
    const folders = Object.entries(places).map(([key, folder]) => `${key}: ${folder}`).join("\n");
    if (near.length) return { text: `그 자리에는 그 파일이 없어요. 이름이 같거나 비슷한 파일은 이것이에요:\n${near.slice(0, 8).join("\n")}\n부탁한 파일이 틀림없으면 그 경로로 다시 부르고, 여럿이거나 확실하지 않으면 사용자에게 어느 것인지 물으세요.` };
    return { text: `그 파일을 찾지 못했어요. 바탕 화면·다운로드·문서·동영상 폴더와 그 바로 아래 폴더에 이런 이름의 파일이 없어요. 주소를 바꿔 가며 다시 부르지 말고, 없다고 알리고 어디에 있는지 물으세요. 만든 파일이면 먼저 저장했는지 확인하세요.${folders ? `\n\n[이 컴퓨터의 폴더]\n${folders}` : ""}` };
  };

  /** "바탕 화면", "다운로드 폴더"처럼 폴더를 부른 말이면 [이름, 실제 자리] */
  const folder = (words) => {
    const word = String(words || "").trim().replace(/\s*(폴더|folder)$/i, "");
    const at = folderOf(word);
    return at ? { name: Object.keys(places).find((key) => places[key] === at), at } : null;
  };

  return { find, folder };
};

module.exports = { createPlaces };
