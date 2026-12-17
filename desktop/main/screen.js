// 손이 읽어 온 화면 구조를 AI가 읽기 좋은 짧은 글로 바꾼다.
const { isSecretName } = require("./safety");

const TREE_LIMIT = 14000;
const CONTAINER = /^(Group|Pane|Custom|Separator|Thumb|List|ListItem|DataItem|Image|Text|Table|Header)$/;
const LINE = /^\s*- (?:\[(\d+)\] )?(\w+)(?: "(.*?)"(?= [[(→]|$))?(.*)$/;

const clip = (text, length) => {
  const value = String(text ?? "");
  return value.length > length ? `${value.slice(0, length)}…` : value;
};

/** 줄바꿈이 든 이름은 여러 줄로 나뉘어 온다. 한 줄로 잇는다 */
const joinRows = (markdown) => {
  const rows = [];
  // 날짜에 섞여 오는 보이지 않는 방향 글자도 뺀다
  for (const line of String(markdown || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").split(/\r\n|\n|\r/)) {
    if (/^\s*- /.test(line) || !rows.length) rows.push(line);
    else if (line.trim()) rows[rows.length - 1] += ` ${line.trim()}`;
  }
  return rows.filter((row) => row.trim());
};

const parseRow = (row) => {
  // 켜고 끄는 단추는 지금 어느 쪽인지 적는다
  const now = /- (?:\[\d+\] )?Button\b.*\bselected=(true|false)\b[^"]*\bactions=\[[^\]]*\btoggle\b/.exec(row)?.[1];
  let text = (now ? row.replace(/ ?\bselected=(true|false)(?=[^"]*$)/, now === "true" ? " 켜짐" : " 꺼짐") : row).replace(/ ?actions=\[[^\]]*\]/g, "").replace(/ id=[^\s\]]+/g, "").replace(/\[id=[^\s\]]+/g, "[").replace(/\[\s+/g, "[").replace(/ \[\]/g, "").trimEnd();
  if (/\bpassword\b/.test(text) && /- (\[\d+\] )?(Edit|ComboBox|Document)\b/.test(text)) text = text.replace(/value="[^"]*"/, 'value="(비밀번호 칸)"');
  const match = LINE.exec(text);
  // 비밀번호 표시가 없어도 이름이 인증번호·카드 번호인 칸의 값은 지운다
  if (/^(Edit|ComboBox)$/.test(match?.[2] || "") && isSecretName(match[3]) && !/\bpassword\b/.test(match[4])) text = text.replace(/value="[^"]*"/, 'value="(비밀 값)"');
  return { depth: /^\s*/.exec(row)[0].length, text: text.trim(), numbered: !!match?.[1], number: match?.[1] ? Number(match[1]) : null, presses: /\bactions=\[[^\]]*\b(invoke|toggle|select|expand)\b/.test(row), role: match?.[2] || "", name: match?.[3] || "", rest: match?.[4] || "" };
};

/** 주소 속 한글(%EC%A0%9C…)을 읽을 수 있게 바꾼다. 한글 한 자가 아홉 글자를 차지한다 */
const readable = (address) => address.replace(/(%[89a-f][0-9a-f])+/gi, (code) => { try { return decodeURIComponent(code); } catch { return code; } });
/** 링크의 주소를 짧게. 같은 사이트면 앞을 떼고, 지금 보는 쪽이면 #뒤만 남긴다 */
const shortLink = (value, page) => {
  const origin = /^https?:\/\/[^/]+/.exec(page)?.[0];
  if (/^javascript:/i.test(value)) return "";
  if (page && value.split("#")[0] === page.split("#")[0]) return value.includes("#") && !value.endsWith("#") ? value.slice(value.indexOf("#")) : "";
  return clip(readable(origin && value.startsWith(`${origin}/`) ? value.slice(origin.length) : value), 90);
};
const valueOf = (item) => /\bvalue="([^"]*)"/.exec(item.rest)?.[1];
/**
 * 파일 탐색기의 자세히 보기는 파일 하나가 이름·날짜·유형·크기 칸까지 다섯 줄로 온다. 한 줄로 잇는다.
 * 첫 칸의 값이 그 줄의 이름과 같을 때만이다 (글을 적는 칸이 든 다른 목록은 그대로 둔다).
 */
const joinCells = (items) => {
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    out.push(item);
    if (item.role !== "ListItem" || !item.name) continue;
    let end = i + 1;
    while (items[end]?.depth > item.depth) end += 1;
    const cells = items.slice(i + 1, end);
    if (cells.length < 2 || valueOf(cells[0]) !== item.name || !cells.every((cell) => cell.role === "Edit" && cell.name && cell.depth === cells[0].depth)) continue;
    const more = cells.slice(1).filter((cell) => valueOf(cell)).map((cell) => `${cell.name}="${valueOf(cell)}"`).join(" ");
    if (more) item.text += ` (${more})`;
    i = end - 1;
  }
  return out;
};
const MERGED = 400; // 이어 붙인 글 한 줄의 길이

/**
 * 뜻 없는 칸·겹치는 글·긴 주소를 빼고 들여쓰기를 한 칸씩으로 만든다. 비밀번호 칸의 값은 지운다.
 * 웹 페이지에서는 이름 없는 묶음을 빼고, 나란한 글 조각(굵은 글씨·숫자·단위가 따로 온다)을 한 줄로 잇는다.
 * 그 밖에는 번호가 붙은 것(누를 수 있는 것)을 빼지 않는다. 표의 빈 칸과, 안에 같은 글의 것이 또 든 칸만 뺀다 (안의 것을 누르면 된다). hidden에 든 번호(숨은 탭의 페이지)와 그 아래는 통째로 뺀다.
 */
const cleanTree = (markdown, hidden = null) => {
  let items = joinRows(markdown).map(parseRow);
  if (hidden?.size) {
    let under = Infinity;
    items = items.filter((item) => {
      if (item.depth > under) return false;
      under = item.number !== null && hidden.has(item.number) ? item.depth : Infinity;
      return under === Infinity;
    });
  }
  items = joinCells(items);
  const out = [];
  const stack = [];
  const longs = []; // 요즘 나온 긴 글. 메일함은 한 줄의 글을 확인란·칸·링크에 거듭 적는다
  let page = ""; // 지금 보는 쪽의 주소
  let web = Infinity; // 이보다 깊으면 웹 페이지 안이다
  let joining = null; // 바로 앞에 적은 글 조각
  items.forEach((item, index) => {
    while (stack.length && stack[stack.length - 1].depth >= item.depth) stack.pop();
    const hasChild = items[index + 1]?.depth > item.depth;
    const empty = !item.name && !/value=/.test(item.rest);
    const repeated = item.name && stack.some((parent) => parent.kept && parent.name.includes(item.name));
    // 번호 없는 목록 줄의 이름은 아래 줄들을 이어 붙인 것이라 겹친다
    const joined = /^(ListItem|DataItem|Pane)$/.test(item.role) && hasChild;
    const cell = item.role === "DataItem" && (hasChild ? !!item.name && items[index + 1].name === item.name : empty);
    if (item.depth <= web) web = item.role === "Document" && /value="[a-z][a-z0-9+.-]*:/i.test(item.rest) ? item.depth : Infinity;
    const inWeb = item.depth > web;
    const hollow = inWeb && empty && /^(Group|Pane|Custom|Text)$/.test(item.role) && !/[[(]/.test(item.rest);
    const twice = !item.numbered && CONTAINER.test(item.role) && hasChild && !!item.name && items[index + 1].name === item.name;
    // 단추 안에 같은 글이 또 있거나, 고르는 동그라미 옆에 같은 이름이 또 적힌 것
    const up = stack[stack.length - 1];
    const echo = (inWeb || /^(SplitButton|Button|TabItem)$/.test(up?.role)) && item.role === "Text" && !hasChild && !!item.name && ((stack[stack.length - 1]?.kept && stack[stack.length - 1].name === item.name) || (/^(RadioButton|CheckBox)$/.test(items[index - 1]?.role) && items[index - 1].name === item.name));
    const drop = cell || (item.role === "MenuBar" && /^(시스템|System)$/.test(item.name)) || (item.role === "MenuItem" && /^(시스템|System)$/.test(item.name) && stack[stack.length - 1]?.name === item.name) || hollow || twice || echo || (!item.numbered && CONTAINER.test(item.role) && (empty || repeated || joined));
    let text = item.text.replace(/^- /, "").replace(/ \[selected=false\]/, "").replace(/ ?\bhelp="([^"]*)"/, (whole, help) => (help && item.name.includes(help.trim()) ? "" : whole)).replace(/ ?\[\]/, "");
    // 웹의 누르는 단추는 구독·기사 제목까지 거의 모두 "꺼짐"이라 뜻이 없다
    if (inWeb && item.role === "Button") text = text.replace(/ ?꺼짐(?=\]$)/, "").replace(/ ?\[\]$/, "");
    // 나무·목록의 줄은 값이 이름과 같다
    if (/^(TreeItem|ListItem|DataItem|TabItem)$/.test(item.role) && item.name && valueOf(item) === item.name) text = text.replace(/value="[^"]*" ?/, "").replace(/ ?\[(selected=false)?\]/, "");
    if (!drop && item.name.length > 60) {
      if (longs.some((name) => name.includes(item.name.slice(0, 20)) || name.includes(item.name.slice(-40, -10)))) text = text.replace(item.name, () => clip(item.name, 50));
      else longs.push(item.name);
      if (longs.length > 4) longs.shift();
    }
    if (item.role === "Document") page = /value="(https?:\/\/[^"]+)"/.exec(text)?.[1] || page;
    if (/^(Hyperlink|Link)$/.test(item.role)) {
      text = text.replace(/ ?\[value="([^"]*)"([^\]]*)\]$/, (_, value, more) => {
        const short = shortLink(value, page);
        return `${short ? ` → ${short}` : ""}${more.trim() ? ` [${more.trim()}]` : ""}`;
      });
    }
    const piece = inWeb && item.role === "Text" && !item.presses && !hasChild && !!item.name && !item.rest.trim();
    if (piece && !drop && joining?.depth === item.depth && joining.text.length + item.name.length < MERGED) {
      const name = /^ |^[,.%°)\]]/.test(item.name) ? item.name : ` ${item.name}`;
      joining.text = `${joining.text.slice(0, -1).trimEnd()}${name.trimEnd()}"`;
      out[out.length - 1] = `${joining.indent}${joining.text}`;
      return;
    }
    if (!drop) {
      const indent = " ".repeat(stack.filter((parent) => parent.kept).length);
      out.push(`${indent}${clip(text, 600)}`);
      joining = piece && text.endsWith('"') ? { depth: item.depth, indent, text } : null;
    } else if (!hollow || hasChild) joining = null;
    stack.push({ depth: item.depth, name: item.name, role: item.role, kept: !drop });
  });
  return out.join("\n");
};

/** AI에게 주는 길이로 자른다. 잘린 아래쪽에 있는 입력 칸은 따로 적어 준다 (대화 프로그램의 입력 칸은 맨 아래에 있다) */
const fit = (tree, limit = TREE_LIMIT) => {
  if (tree.length <= limit) return { text: tree, cut: false };
  const at = Math.max(tree.lastIndexOf("\n", limit), 1);
  const inputs = tree.slice(at).split("\n").map((line) => line.trim()).filter((line) => /^\[\d+\] (Edit|ComboBox)\b/.test(line)).slice(-8);
  return { text: `${tree.slice(0, at)}${inputs.length ? `\n… (줄임)\n${inputs.map((line) => clip(line, 200)).join("\n")}` : ""}`, cut: true };
};

/** 전후를 견주어 조금만 바뀌었으면 바뀐 줄만 준다. 많이 바뀌었으면 null */
const changedLines = (before, after) => {
  if (!before) return null;
  if (before === after) return [];
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length !== b.length) return null;
  const changed = b.filter((line, index) => line !== a[index]);
  return changed.length <= 12 ? changed : null;
};

module.exports = { cleanTree, changedLines, fit, clip, TREE_LIMIT };
