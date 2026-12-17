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
  for (const line of String(markdown || "").split(/\r\n|\n|\r/)) {
    if (/^\s*- /.test(line) || !rows.length) rows.push(line);
    else if (line.trim()) rows[rows.length - 1] += ` ${line.trim()}`;
  }
  return rows.filter((row) => row.trim());
};

const parseRow = (row) => {
  let text = row.replace(/ ?actions=\[[^\]]*\]/g, "").replace(/ id=[^\s\]]+/g, "").replace(/\[id=[^\s\]]+/g, "[").replace(/\[\s+/g, "[").replace(/ \[\]/g, "").trimEnd();
  if (/\bpassword\b/.test(text) && /- (\[\d+\] )?(Edit|ComboBox|Document)\b/.test(text)) text = text.replace(/value="[^"]*"/, 'value="(비밀번호 칸)"');
  const match = LINE.exec(text);
  // 비밀번호 표시가 없어도 이름이 인증번호·카드 번호인 칸의 값은 지운다
  if (/^(Edit|ComboBox)$/.test(match?.[2] || "") && isSecretName(match[3]) && !/\bpassword\b/.test(match[4])) text = text.replace(/value="[^"]*"/, 'value="(비밀 값)"');
  return { depth: /^\s*/.exec(row)[0].length, text: text.trim(), numbered: !!match?.[1], number: match?.[1] ? Number(match[1]) : null, role: match?.[2] || "", name: match?.[3] || "", rest: match?.[4] || "" };
};

/**
 * 뜻 없는 칸·겹치는 글·긴 주소를 빼고 들여쓰기를 한 칸씩으로 만든다. 비밀번호 칸의 값은 지운다.
 * 번호가 붙은 것(누를 수 있는 것)은 빼지 않는다. 표의 빈 칸과, 안에 같은 글의 것이 또 든 칸만 뺀다 (안의 것을 누르면 된다). hidden에 든 번호(숨은 탭의 페이지)와 그 아래는 통째로 뺀다.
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
  const out = [];
  const stack = [];
  const longs = []; // 요즘 나온 긴 글. 메일함은 한 줄의 글을 확인란·칸·링크에 거듭 적는다
  let origin = "";
  items.forEach((item, index) => {
    while (stack.length && stack[stack.length - 1].depth >= item.depth) stack.pop();
    const hasChild = items[index + 1]?.depth > item.depth;
    const empty = !item.name && !/value=/.test(item.rest);
    const repeated = item.name && stack.some((parent) => parent.kept && parent.name.includes(item.name));
    // 번호 없는 목록 줄의 이름은 아래 줄들을 이어 붙인 것이라 겹친다
    const joined = /^(ListItem|DataItem|Pane)$/.test(item.role) && hasChild;
    const cell = item.role === "DataItem" && (hasChild ? !!item.name && items[index + 1].name === item.name : empty);
    const drop = cell || (!item.numbered && CONTAINER.test(item.role) && (empty || repeated || joined));
    let text = item.text.replace(/^- /, "").replace(/ \[selected=false\]/, "");
    if (!drop && item.name.length > 60) {
      if (longs.some((name) => name.includes(item.name.slice(0, 20)) || name.includes(item.name.slice(-40, -10)))) text = text.replace(item.name, () => clip(item.name, 50));
      else longs.push(item.name);
      if (longs.length > 4) longs.shift();
    }
    if (item.role === "Document") origin = /value="(https?:\/\/[^/"]+)/.exec(text)?.[1] || origin;
    if (/^(Hyperlink|Link)$/.test(item.role)) {
      text = text.replace(/ ?\[value="([^"]*)"([^\]]*)\]$/, (_, value, more) => {
        const short = origin && value.startsWith(`${origin}/`) ? value.slice(origin.length) : value;
        return ` → ${clip(short, 90)}${more.trim() ? ` [${more.trim()}]` : ""}`;
      });
    }
    if (!drop) out.push(`${" ".repeat(stack.filter((parent) => parent.kept).length)}${clip(text, 600)}`);
    stack.push({ depth: item.depth, name: item.name, kept: !drop });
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
