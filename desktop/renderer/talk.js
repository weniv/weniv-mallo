// 대화 창: 왼쪽에 주제와 상태, 오른쪽에 그 주제의 기록. 일하는 중에도 적을 수 있고 그림을 붙인다.
// 위젯과 같은 앱 본체(window.mallo)를 쓴다. 기록은 본체가 잠가 둔 지난 대화에서 읽는다.
const $ = (selector) => document.querySelector(selector);
const call = (name, ...args) => window.mallo.call(name, ...args);
const node = (tag, props = {}, ...children) => {
  const item = Object.assign(document.createElement(tag), props);
  item.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return item;
};
const button = (text, className = "button small", icon = "") => {
  const made = node("button", { type: "button", className, textContent: text });
  if (icon) {
    made.dataset.icon = icon;
    iconize(made);
  }
  return made;
};
const calmly = window.matchMedia("(prefers-reduced-motion: reduce)");

const AI = { chatgpt: "ChatGPT", claude: "Claude", local: "내 컴퓨터 AI", codex: "Codex", claudeCode: "Claude Code", desktop: "Claude Desktop" };
/** AI마다 고른 모델을 적어 두는 설정 이름과 '알아서 고르기'가 되는지 */
const MODEL_KEY = { chatgpt: ["chatgptModel", true], claude: ["claudeModel", false], local: ["localModel", false], codex: ["codexModel", true], claudeCode: ["claudeCodeModel", true] };
const MENU_ORDER = ["chatgpt", "codex", "claudeCode", "claude", "local"];
const STATES = { running: "일하는 중", asking: "물어보는 중", queued: "차례 기다림", done: "끝남", stopped: "멈춤", failed: "안 됨", draft: "새 대화" };
const NOTE = "› "; // 한 일 목록 속의 사용자가 더 한 말
const MORE = /\n\(일하는 동안 더 한 말\) [\s\S]*$/; // 기억한 부탁 끝에 붙인 더 한 말 (기록에는 한 일 사이에 따로 보인다)
const MAX_SIDE = 1600; // 붙이는 그림의 긴 변
const MAX_BYTES = 1_500_000;

let state = null;
let view = location.hash === "#wiki" ? "wiki" : "topic";
let selected = null; // 보고 있는 주제 번호. 0은 아직 부탁하지 않은 새 대화
let topics = [];
let shown = null; // 오른쪽에 그린 주제 { id, title, turns }
let listKey = "";
let topicKey = "";
let moreCount = 150; // 목록에서 읽어 오는 대화 수. 더 보기를 누를 때마다 150씩, 최대 5000
let hasMore = false;
let followDown = false; // 보낸 뒤나 대화를 바꾼 뒤에는 맨 아래로 따라간다
let attached = []; // [{ mime, data, url, name }]

const pad = (value) => String(value).padStart(2, "0");
const hm = (at) => {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const dayOf = (at) => {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};
const groupOf = (topic) => {
  if (["running", "asking", "queued"].includes(topic.state) || topic.id === state?.topic) return "지금";
  const today = dayOf(Date.now());
  const day = dayOf(topic.at);
  if (day === today) return "오늘";
  if (day === today - 86_400_000) return "어제";
  const date = new Date(topic.at);
  return `${date.getMonth() + 1}월 ${date.getDate()}일`;
};
const timeOf = (topic) => (dayOf(topic.at) === dayOf(Date.now()) || groupOf(topic) === "어제" ? hm(topic.at) : "");
const subOf = (topic) => {
  if (topic.state === "running") return `일하는 중 · ${state?.step || "생각하고 있어요"}`;
  if (topic.state === "asking") return `물어보는 중 · ${state?.ask?.title || ""}`;
  if (topic.state === "queued") return "차례 기다림 · 지금 하는 일 다음에 해요";
  if (topic.state === "stopped") return "멈춤 · 이어서 적으면 다시 해요";
  if (topic.state === "failed") return "안 됨 · 이어서 적으면 다시 해요";
  if (topic.files?.length) return `끝남 · ${topic.files.map((file) => file.split(/[\\/]/).pop()).join(", ")}`;
  return plainOf(topic.answer || topic.last || "");
};
const connected = () => !!state && state[state.settings.ai]?.connected;

// ── 주제 목록 ──
const loadTopics = async () => {
  const query = $("#query").value.trim();
  const found = await call("topics", { query, count: moreCount });
  topics = found.topics;
  hasMore = !!found.more;
  if (selected === null) {
    // 처음 열 때: 하는 중인 대화, 없으면 지금 대화를 보인다. 기록은 여기서 읽는다
    selected = state?.run?.topic || found.current || 0;
    loadTopic();
  }
  drawTopics();
  drawHead();
  drawInput();
};
let topicsSig = "";
const drawTopics = () => {
  const list = $("#topics");
  const rows = [];
  // 아직 부탁하지 않은 새 대화도 목록에 보인다
  const items = selected === 0 && !$("#query").value.trim() ? [{ id: 0, title: "새 대화", at: 0, state: "draft" }, ...topics] : topics;
  // 바뀐 것이 없으면 다시 그리지 않는다 (키보드 초점과 끌어 둔 선택이 풀리지 않게)
  const sig = JSON.stringify([items, selected, view, state?.topic, items.some((t) => t.state === "running" || t.state === "asking") ? state?.step : "", state?.ask?.title || "", hasMore, !!$("#query").value.trim(), Math.floor(Date.now() / 86_400_000)]);
  if (sig === topicsSig) return;
  topicsSig = sig;
  const keep = document.activeElement?.closest?.("#topics") ? [...list.querySelectorAll(".topic")].indexOf(document.activeElement) : -1;
  let group = "";
  for (const topic of items) {
    const name = topic.id === 0 ? "지금" : groupOf(topic);
    if (name !== group) {
      group = name;
      rows.push(node("li", { className: "group", textContent: name }));
    }
    const item = node(
      "button",
      { type: "button", className: "topic" },
      node("i", { className: `dot ${topic.state}`, title: STATES[topic.state] || "" }),
      node("b", { textContent: topic.title }),
      node("time", { textContent: topic.id ? timeOf(topic) : "" }),
      node("em", {}, topic.id && AI[topic.via] ? node("span", { className: "via", textContent: AI[topic.via] }) : null, topic.id ? subOf(topic) : "부탁을 적으면 새 대화가 돼요"),
    );
    item.setAttribute("aria-current", String(view === "topic" && topic.id === selected));
    item.setAttribute("aria-label", `${topic.title}, ${STATES[topic.state] || ""}`);
    item.addEventListener("click", () => pick(topic.id));
    rows.push(node("li", {}, item));
  }
  list.replaceChildren(...rows);
  if (keep >= 0) list.querySelectorAll(".topic")[keep]?.focus();
  const none = !items.length;
  toggle($("#topics-none"), none);
  $("#topics-none").textContent = $("#query").value.trim() ? "찾는 대화가 없어요." : "아직 지난 대화가 없어요.";
  toggle($("#topics-more"), hasMore);
};
$("#topics-more").addEventListener("click", () => {
  moreCount = Math.min(5000, moreCount + 150);
  loadTopics();
});
const toggle = (item, visible) => {
  item.hidden = !visible;
};

const pick = (id) => {
  selected = id;
  view = "topic";
  shown = null;
  topicKey = "";
  followDown = true;
  calmAll();
  editing(false);
  drawView();
  drawTopics();
  if (state) drawAsk();
  loadTopic();
  $("#text").focus();
};

// ── 한 주제의 기록 ──
const loadTopic = async () => {
  if (selected === null) return; // 처음 목록을 읽은 뒤에 정해진다
  if (!selected) {
    shown = { id: 0, title: "", turns: [] };
  } else {
    const id = selected;
    const found = await call("topic", id);
    if (id !== selected) return;
    shown = found;
  }
  drawHead();
  drawLog();
};
const topicNow = () => topics.find((topic) => topic.id === selected) || null;
const stateOf = () => (selected ? topicNow()?.state || "done" : "draft");

const drawHead = () => {
  if (!state) return;
  const topic = topicNow();
  const now = stateOf();
  // 목록이 아직 없을 때(검색 중 등)에도 기록에서 받은 제목을 쓴다
  $("#title").textContent = selected ? shown?.id === selected && shown.title ? shown.title : topic?.title || "" : "새 대화";
  // 예전 판(0.5.0 이전) 대화는 어느 AI인지 몰라 이름을 붙이지 않는다
  const via = selected ? topic?.via || "" : state.settings.ai;
  $("#ai-chip").textContent = AI[via] || "";
  toggle($("#ai-chip"), !!AI[via]);
  const live = ["running", "asking", "queued", "stopped", "failed"].includes(now);
  toggle($("#state-chip"), live);
  $("#state-chip").className = `chip ${now}`;
  const count = state.run?.steps ? state.run.steps.filter((step) => !step.startsWith(NOTE)).length : 0;
  $("#state-chip").textContent = now === "running" && count ? `${STATES.running} · ${count}단계` : STATES[now] || "";
  const working = now === "running" || now === "asking";
  toggle($("#stop"), working);
  toggle($("#rename-open"), !!selected && !working && !$("#title").hidden);
  toggle($("#remove-topic"), !!selected && !working && !$("#title").hidden);
};

const stepLine = (text, at = "") => {
  const note = text.startsWith(NOTE);
  return node(
    "div",
    { className: `line ${note ? "note" : "step"}` },
    node("time", { textContent: at }),
    node("span", { className: "mark", textContent: note ? "›" : "·" }),
    node("span", { className: "text" }, note ? text.slice(NOTE.length) : text, note ? node("span", { className: "tag", textContent: "일하는 중에 적음" }) : null),
  );
};
/** 내가 한 말: 오른쪽 말풍선 */
const meLine = (text, at) =>
  node("div", { className: "me" }, node("div", { className: "who" }, "나", at ? node("time", { textContent: hm(at) }) : null), node("div", { className: "bubble", textContent: text }));
// AI의 답은 마크다운으로 보인다. wenote와 같은 엔진(marked, GFM)을 쓴다.
// 답 속 HTML은 그대로 글자로 보이고, 그림은 불러오지 않으며, 주소는 눌러야 브라우저에서 연다
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const markdown = new marked.Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    image: ({ text, href }) => `<span class="md-image">[그림: ${escapeHtml(text || href)}]</span>`,
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      return /^https?:\/\//i.test(href) ? `<a href="#" data-url="${escapeHtml(href)}" title="${escapeHtml(href)}">${label}</a>` : label;
    },
  },
});
const markdownNode = (text, className) => {
  const box = node("div", { className: `${className} md` });
  try {
    box.innerHTML = markdown.parse(String(text || ""));
  } catch {
    box.textContent = text;
  }
  return box;
};
/** 목록에 짧게 보일 때는 마크다운 표시만 줄인다 (파일 이름 속 밑줄 같은 글자는 남긴다) */
const plainOf = (text) =>
  String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^[ \t]*(#{1,6}|>|[-*+])[ \t]+/gm, "")
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}[\s|:-]*$/gm, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*{1,3}|`)/g, "")
    .replace(/^\|/gm, "")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-url]");
  if (!link) return;
  event.preventDefault();
  call("open-url", link.dataset.url);
});
/** AI의 답: 왼쪽, 어느 AI가 했는지 이름을 붙인다 */
const answerBlock = (text, via) => node("div", { className: "reply" }, node("div", { className: "who ai" }, AI[via] || "AI"), markdownNode(text, "answer"));
/** 멈추거나 끝내지 못한 부탁: 본체가 기억용으로 남긴 괄호 낀 글은 보이지 않고 쉬운 안내 줄로 보인다 */
const OUTCOME = /^\((?:사용자가 중간에 멈췄다|문제가 생겨 끝내지 못했다:?\s*([\s\S]*?))\)?$/;
const reasonOf = (raw) => {
  const why = String(raw || "").trim();
  if (!why) return "";
  if (/[가-힣]/.test(why)) return why;
  if (/overload|\b529\b|\brate\b|\blimit\b|quota/i.test(why)) return "지금 AI가 많이 바빠요. 잠시 뒤에 다시 해 주세요";
  if (/model/i.test(why)) return "고른 모델을 쓸 수 없어요. 다른 모델을 골라 보세요";
  if (/\bauth|login|token|\b40[13]\b/i.test(why)) return "로그인이 풀렸어요. 다시 연결해 주세요";
  if (/network|fetch|timeout|ECONN|ENOTFOUND/i.test(why)) return "인터넷이나 AI와 이어지지 않았어요";
  return "AI 쪽에서 문제가 있었어요";
};
const outcomeBlock = (end, text) => {
  const match = OUTCOME.exec(String(text || "").trim());
  const reason = end === "failed" ? reasonOf(match?.[1] ?? "") : "";
  const line = end === "stopped" ? "멈췄어요 · 이어서 적으면 다시 해요" : `끝내지 못했어요${reason ? ` · ${reason}` : ""} · 이어서 적으면 다시 해요`;
  return node("div", { className: `outcome ${end}`, role: "note" }, line);
};
const viaNow = () => topicNow()?.via || state.settings.ai;

// 그림은 이름별로 한 번만 불러 두고 다시 쓴다
const pictureCache = new Map();
const pictureUrl = (name) => {
  if (!pictureCache.has(name)) pictureCache.set(name, call("image", name).catch(() => ""));
  return pictureCache.get(name);
};
const pictures = (names) => {
  if (!names?.length) return null;
  const box = node("div", { className: "pictures" });
  for (const name of names) {
    const img = node("img", { alt: "붙인 그림" });
    pictureUrl(name).then((url) => {
      if (url) img.src = url;
      else img.replaceWith(node("span", { className: "file", textContent: "그림 (지워졌어요)" }));
    });
    box.append(img);
  }
  return box;
};
const files = (list) => (list?.length ? node("div", { className: "files" }, ...list.map((file) => node("span", { className: "file", title: file, textContent: file.split(/[\\/]/).pop() }))) : null);

const GUEST_TITLE = "Claude 앱에서 맡긴 일";
const guestHead = (at) => node("div", { className: "task" }, node("b", { textContent: GUEST_TITLE }), at ? node("time", { textContent: hm(at) }) : null);
const turnBlock = (turn) => {
  const guest = turn.via === "desktop" || String(turn.user || "").startsWith(GUEST_TITLE);
  const wrote = turn.end === "stopped" || turn.end === "failed";
  const fixed = wrote && (OUTCOME.test(String(turn.ai || "").trim()) || !String(turn.ai || "").trim());
  return node(
    "section",
    { className: "turn" },
    guest ? guestHead(turn.at) : meLine(turn.user.replace(MORE, ""), turn.at),
    pictures(turn.images),
    ...(turn.steps || []).map((step) => stepLine(step)),
    // Claude 앱이 맡긴 일의 답은 Claude 앱 안에 있다 (위 안내에 적혀 있다)
    guest || fixed ? null : answerBlock(turn.ai || "", turn.via),
    wrote ? outcomeBlock(turn.end, fixed ? turn.ai : "") : null,
    files(turn.files),
  );
};

/** 지금 하고 있는 부탁. 아직 지난 대화에 남지 않았으니 본체가 보내 주는 상태로 그린다 */
const liveBlock = () => {
  const { run } = state;
  const block = node("section", { className: "turn live" }, meLine(run.text, run.at));
  if (run.images.length) block.append(pictures(run.images));
  else if (run.count) block.append(node("div", { className: "files" }, node("span", { className: "file", textContent: `그림 ${run.count}장 붙임` })));
  const lines = run.steps.map((step) => stepLine(step));
  block.append(...lines);
  // 지금 쓰고 있는 답
  const last = state.messages[state.messages.length - 1];
  const writing = last?.role === "ai" && last.text;
  if (writing) block.append(answerBlock(last.md || last.text, viaNow()));
  if (state.ask) {
    // 허락 묻기는 화면 위쪽 고정 자리에 보인다
    block.append(node("div", { className: "line step now" }, node("time"), node("span", { className: "mark", textContent: "·" }), node("span", { className: "text", textContent: "허락을 기다려요" })));
  } else if (writing) {
    // 답을 쓰는 중에는 '생각하고 있어요' 줄을 따로 두지 않는다
  } else if (state.step && state.step === run.steps.at(-1) && lines.length) {
    // 지금 하는 단계는 마지막 줄이다
    lines.at(-1).classList.add("now");
  } else {
    block.append(node("div", { className: "line step now" }, node("time"), node("span", { className: "mark", textContent: "·" }), node("span", { className: "text", textContent: state.step || "생각하고 있어요" })));
  }
  return block;
};
/** Claude 앱이 맡긴 일: 부탁과 답은 Claude 앱 안에 있고, 여기에는 weniv mallo가 한 일만 보인다 */
const desktopBanner = () => {
  const open = button("Claude 앱 열기", "button small", "open");
  open.addEventListener("click", () => call("open-claude"));
  return node("div", { className: "banner" }, node("span", {}, node("b", { textContent: "부탁과 Claude의 답은 Claude 앱에 있어요" }), node("small", { textContent: "여기에는 weniv mallo가 이 컴퓨터에서 한 일만 남아요." })), open);
};
const guestBlock = () => {
  const { steps } = state.guestRun;
  const block = node("section", { className: "turn live" }, guestHead(state.guestRun.at));
  const lines = steps.map((step) => stepLine(step));
  block.append(...lines);
  if (lines.length) lines.at(-1).classList.add("now");
  else block.append(node("div", { className: "line step now" }, node("time"), node("span", { className: "mark", textContent: "·" }), node("span", { className: "text", textContent: state.step || "일하고 있어요" })));
  return block;
};
const laterBlocks = () =>
  state.later
    .filter((item) => item.topic === selected)
    .map((item) => {
      const remove = button("빼기", "button small", "close");
      remove.setAttribute("aria-label", `차례 기다리는 부탁 빼기: ${item.text}`);
      remove.addEventListener("click", () => call("later-remove", item.key));
      return node("div", { className: "later" }, node("span", {}, node("small", { textContent: "차례 기다림 · " }), item.text, item.count ? ` (그림 ${item.count}장)` : ""), remove);
    });

/** 한 번 놓은 기록 칸은 대화가 바뀔 때만 새로 만든다. 일하는 중에는 아래 '지금' 칸만 바뀐 때에 맞춰 다시 그린다 */
let builtFor = null;
let liveSig = "";
let bannerSig = "";
const atBottom = () => {
  const log = $("#log");
  return log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
};
const toBottom = () => {
  const log = $("#log");
  log.scrollTop = log.scrollHeight;
};
const emptyView = () => {
  const ai = state.settings.ai;
  const ok = connected();
  const box = $("#empty");
  const parts = [];
  if (selected) parts.push(node("b", { textContent: "기록이 없어요" }));
  else if (!ok) {
    const go = button("위젯에서 연결하기", "button primary");
    go.addEventListener("click", () => call("talk-fold"));
    parts.push(node("b", { textContent: "먼저 AI를 연결해 주세요" }), node("span", { textContent: "위젯에서 ChatGPT·Claude·Codex 같은 AI를 연결하면 여기서 부탁할 수 있어요." }), go);
  } else parts.push(node("b", { textContent: "무엇을 해 드릴까요?" }), node("span", { textContent: `아래에 적고 Enter를 누르면 이 컴퓨터에서 ${withRo(AI[ai])} 일해요.` }));
  // 위키가 비어 있으면 처음부터 내 일을 알게 하는 길을 알려 준다
  const teach = !selected && ok && !state.memory.pages && !state.work.running && state.settings.remember;
  if (teach) {
    const go = button("업무 폴더로 위키 만들기", "button", "wiki");
    go.addEventListener("click", () => $("#open-wiki").click());
    parts.push(go);
  }
  const sig = JSON.stringify([selected, ok, ai, teach]);
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.replaceChildren(...parts);
  }
};
/** '로/으로': 한글 받침이 있으면(ㄹ 빼고) 으로, 영문 이름은 읽는 소리 끝이 모음이라 로 */
const withRo = (name) => {
  const last = name.at(-1) || "";
  const code = last.charCodeAt(0) - 0xac00;
  const tail = code >= 0 && code <= 11171 ? code % 28 : 0;
  return `${name}${tail && tail !== 8 ? "으로" : "로"}`;
};
const drawLog = () => {
  if (!state || !shown) return;
  const log = $("#log");
  const stick = followDown || atBottom();
  // 기록(끝난 부탁)
  if (builtFor !== shown) {
    builtFor = shown;
    $("#turns").replaceChildren(...(shown.turns || []).map(turnBlock));
    liveSig = "";
  }
  // 지금 하는 일
  const liveHere = !!state.run && state.run.topic === selected;
  const guestHere2 = !!state.guestRun && state.guestRun.topic === selected;
  const laterHere = state.later.filter((item) => item.topic === selected);
  const sig = JSON.stringify([state.run && state.run.topic === selected ? [state.run.text, state.run.steps, state.run.images, state.run.count, state.step, !!state.ask, state.messages.at(-1)?.text] : 0, state.guestRun && state.guestRun.topic === selected ? [state.guestRun.steps, state.step] : 0, state.later.filter((item) => item.topic === selected).map((item) => item.key), viaNow()]);
  if (sig !== liveSig) {
    liveSig = sig;
    $("#live").replaceChildren(...(liveHere ? [liveBlock()] : []), ...(guestHere2 ? [guestBlock()] : []), ...laterBlocks());
  }
  // Claude 앱이 맡긴 일 안내
  const guestHere = selected && (topicNow()?.via === "desktop" || state.guestRun?.topic === selected);
  if (String(!!guestHere) !== bannerSig) {
    bannerSig = String(!!guestHere);
    $("#banner").replaceChildren(...(guestHere ? [desktopBanner()] : []));
  }
  const empty = !(shown.turns || []).length && !liveHere && !guestHere2 && !laterHere.length && !guestHere;
  toggle($("#col"), !empty);
  toggle($("#empty"), empty);
  if (empty) emptyView();
  if (stick) {
    toBottom();
    // 그림이 늦게 들어와 높이가 바뀌어도 맨 아래에 머문다
    if (followDown) requestAnimationFrame(toBottom);
    followDown = false;
  }
  toggle($("#to-bottom"), !stick && !atBottom());
  requestAnimationFrame(() => toggle($("#to-bottom"), !atBottom()));
};
window.addEventListener("resize", () => toggle($("#to-bottom"), !atBottom()));
$("#log").addEventListener("scroll", () => toggle($("#to-bottom"), !atBottom()), { passive: true });
$("#to-bottom").addEventListener("click", toBottom);

/** 허락 묻기: 지금 어느 대화나 위키를 보고 있든 화면 위쪽에 고정으로 보인다. 같은 물음이면 다시 그리지 않는다 */
let askShown = null;
let askTimer = null;
const askTopic = () => state.run?.topic ?? state.guestRun?.topic ?? state.topic;
const drawAsk = () => {
  const pin = $("#ask-pin");
  const { ask } = state;
  if (!ask) {
    askShown = null;
    clearTimeout(askTimer);
    toggle(pin, false);
    pin.replaceChildren();
    return;
  }
  const owner = askTopic();
  const here = view === "topic" && selected === owner;
  const name = topics.find((topic) => topic.id === owner)?.title || state.run?.text?.slice(0, 30) || "";
  const sig = `${ask.id}|${here}|${name}`;
  if (sig === askShown) return;
  const fresh = !askShown || !askShown.startsWith(`${ask.id}|`);
  askShown = sig;
  const yes = button(ask.yes, `button small ${ask.careful ? "danger" : "primary"}`);
  const no = button("안 하기");
  const always = ask.always ? button(ask.always) : null;
  const buttons = [no, always, yes].filter(Boolean);
  // 막 뜬 물음은 잠깐 막아 둔다: 치던 Enter나 클릭이 잘못 허락이 되지 않게
  if (fresh) {
    for (const item of buttons) item.disabled = true;
    clearTimeout(askTimer);
    askTimer = setTimeout(() => {
      for (const item of buttons) item.disabled = false;
    }, 500);
  }
  yes.addEventListener("click", (event) => event.isTrusted && call("answer", ask.id, true));
  no.addEventListener("click", () => call("answer", ask.id, false));
  always?.addEventListener("click", (event) => event.isTrusted && call("answer", ask.id, "always"));
  const go = here || !owner ? null : button("그 대화로 가기");
  go?.addEventListener("click", () => pick(owner));
  pin.replaceChildren(
    node(
      "div",
      { className: "ask", role: "alertdialog", tabIndex: -1, "aria-labelledby": "ask-title" },
      node("div", { className: "ask-from" }, name && !here ? `「${name}」 대화에서 허락을 물어요` : "허락을 물어요"),
      node("b", { id: "ask-title", textContent: ask.title }),
      ask.reason ? node("p", { className: "hint", textContent: ask.reason }) : null,
      node("dl", {}, ...ask.rows.flatMap(({ name: label, value }) => [node("dt", { textContent: label }), node("dd", { textContent: value })])),
      node("div", { className: "buttons" }, go, ...buttons),
    ),
  );
  toggle(pin, true);
  if (fresh && document.hasFocus()) pin.firstElementChild.focus({ preventScroll: true });
};

// ── 이름 바꾸기·지우기·멈추기 ──
const editing = (on) => {
  if (on) calmAll();
  toggle($("#rename-form"), on);
  toggle($("#title"), !on);
  if (on) {
    $("#rename").value = $("#title").textContent;
    $("#rename").focus();
    $("#rename").select();
  }
  drawHead();
};
$("#rename-open").addEventListener("click", () => editing(true));
$("#rename-cancel").addEventListener("click", () => editing(false));
$("#rename-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await call("topic-rename", selected, $("#rename").value);
  shown.title = $("#rename").value.trim();
  editing(false);
  loadTopics();
});
$("#rename").addEventListener("keydown", (event) => {
  if (event.key === "Escape") editing(false);
});
/** 지우는 것은 한 번 더 눌러야 한다. 대화를 바꾸거나 이름을 고치러 가면 확인은 풀린다 */
const calms = [];
const calmAll = () => calms.forEach((calm) => calm());
const sure = (item, ask, done, scope = "") => {
  const name = item.querySelector(".t")?.textContent ?? item.textContent;
  const label = item.querySelector(".t");
  let timer = null;
  let target = null;
  const calm = () => {
    clearTimeout(timer);
    timer = null;
    target = null;
    if (label) label.textContent = name;
    else {
      item.textContent = name;
      iconize(item);
    }
    item.classList.remove("danger");
  };
  calms.push(calm);
  item.addEventListener("click", async () => {
    if (!timer) {
      if (label) label.textContent = ask;
      else {
        item.textContent = ask;
        iconize(item);
      }
      item.classList.add("danger");
      target = selected;
      timer = setTimeout(calm, 4000);
      return;
    }
    // 처음 누른 때와 다른 대화를 보고 있으면 지우지 않는다
    const same = !scope || target === selected;
    calm();
    if (same) await done();
  });
};
sure($("#remove-topic"), "한 번 더 누르면 지워요", async () => {
  if (await call("topic-remove", selected)) pick(0);
}, "topic");
sure($("#past-clear"), "한 번 더 누르면 모두 지워요", async () => {
  await call("past-clear");
  selected = 0;
  loadTopics();
});
sure($("#wiki-clear"), "한 번 더 누르면 모두 휴지통으로", async () => {
  await call("wiki-clear");
  loadWiki();
});
$("#stop").addEventListener("click", () => call("stop"));
$("#new-topic").addEventListener("click", () => pick(0));
let searching = null;
$("#query").addEventListener("input", () => {
  clearTimeout(searching);
  moreCount = 150;
  searching = setTimeout(loadTopics, 200);
});

// ── 적기 ──
const text = $("#text");
const grow = () => {
  text.style.height = "";
  if (!text.value) return; // 비어 있으면 CSS가 정한 한 줄 높이를 쓴다
  text.style.height = `${Math.min(text.scrollHeight, 160)}px`;
};
const modelsOf = (ai) => {
  const list = state[ai]?.models || [];
  const [, auto] = MODEL_KEY[ai];
  const rows = list.filter((model) => ai !== "local" || model.tools).map((model) => [model.id, model.name || model.id]);
  return auto ? [["", "알아서 고르기"], ...rows] : rows;
};
const modelName = (ai) => {
  const [key] = MODEL_KEY[ai];
  const value = ai === "local" ? state.local.model || state.settings.localModel : state.settings[key];
  return modelsOf(ai).find(([id]) => id === value)?.[1] || (value ? value : "알아서 고르기");
};
let notice = "";
let noticeTimer = null;
const tell = (words) => {
  notice = words;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice = "";
    drawInput();
  }, 4000);
  drawInput();
};
const drawInput = () => {
  if (!state) return;
  const ai = state.settings.ai;
  const ok = connected();
  const now = stateOf();
  const viaApp = ai === "claude" && !ok && (state.apps.desktop || state.apps.code);
  text.placeholder = !ok ? (viaApp ? "Claude 앱에서 부탁해 주세요" : "먼저 AI를 연결해 주세요") : now === "running" || now === "asking" ? "이어서 적으면 하던 일에 바로 반영해요" : state.busy || state.guest ? "적어 두면 지금 하는 일 다음에 해요" : "무엇을 해 드릴까요?";
  text.disabled = !ok;
  $("#send").disabled = !ok;
  $("#add-image").disabled = !ok;
  $("#mic").disabled = !ok || state.hearing;
  $("#mic").classList.toggle("on", !!state.listening);
  $("#mic").setAttribute("aria-label", state.listening ? "그만 듣기" : "말하기");
  $("#model-name").textContent = ok ? `${AI[ai]} · ${modelName(ai)}` : `${AI[ai]} · 연결 안 됨`;
  $("#model").classList.toggle("off", !ok);
  $(".orb").className = `orb ${state.listening ? "listening" : now === "running" || now === "asking" ? "working" : ""}`;
  const viaAppHint = !ok && viaApp ? "Claude 앱에서 부탁하거나, 아래 AI 고르기에서 Claude Code로 바꿔 쓸 수 있어요" : "";
  $("#input-hint").textContent = notice || (state.listening ? "듣고 있어요" : ok && attached.length ? `그림 ${attached.length}장을 함께 보내요` : viaAppHint);
  if (!$("#model-menu").hidden) drawMenu();
};
/** AI와 모델 고르기: 연결된 AI는 모델을 고르고, 깔려 있지만 로그인하지 않은 것은 로그인한다 */
let menuSig = "";
let checking = false; // 메뉴를 열 때 Codex·Claude Code 상태를 새로 읽는 동안
const items = () => [...$("#model-menu").querySelectorAll(".menu-item")];
const drawMenu = () => {
  const menu = $("#model-menu");
  const rows = [];
  for (const ai of MENU_ORDER) {
    const target = state[ai];
    if (!target) continue;
    const here = target.connected;
    // 새로 읽는 동안에는 '로그인하고 쓰기'를 보이지 않는다 (이미 로그인했는데 잠깐 잘못 보이는 것을 막는다)
    const canLogin = (ai === "codex" || ai === "claudeCode") && target.installed && !here && !checking;
    if (!here && !canLogin) continue;
    rows.push(node("p", { className: "menu-group", textContent: AI[ai] }));
    if (canLogin) {
      const login = node("button", { type: "button", className: "menu-item", role: "menuitem", textContent: target.signing ? "브라우저에서 로그인해 주세요…" : "로그인하고 쓰기" });
      login.addEventListener("click", () => call(target.signing ? "agent-cancel" : "agent-use", ai));
      rows.push(login);
      continue;
    }
    const [key] = MODEL_KEY[ai];
    const value = ai === "local" ? state.local.model || state.settings.localModel : state.settings[key];
    for (const [id, name] of modelsOf(ai)) {
      const on = state.settings.ai === ai && id === value;
      const item = node("button", { type: "button", className: "menu-item", role: "menuitemradio", textContent: name });
      item.setAttribute("aria-checked", String(on));
      item.dataset.sig = `${ai}:${id}`;
      item.addEventListener("click", () => {
        call("settings", { ai, [key]: id });
        openMenu(false);
        $("#model").focus();
      });
      rows.push(item);
    }
  }
  if (checking) rows.push(node("p", { className: "menu-group", textContent: "확인하고 있어요…" }));
  if (!rows.length) rows.push(node("p", { className: "menu-group", textContent: "연결된 AI가 없어요. 위젯에서 연결해 주세요." }));
  // 같은 내용이면 다시 그리지 않는다 (고르던 키보드 초점이 사라지지 않게)
  const sig = rows.map((row) => `${row.className}|${row.textContent}|${row.getAttribute("aria-checked")}`).join("\n");
  if (sig === menuSig) return;
  menuSig = sig;
  const at = items().indexOf(document.activeElement);
  menu.replaceChildren(...rows);
  if (at >= 0) items()[Math.min(at, items().length - 1)]?.focus();
};
const openMenu = (on) => {
  toggle($("#model-menu"), on);
  $("#model").setAttribute("aria-expanded", String(on));
  if (on) {
    checking = true;
    menuSig = "";
    drawMenu();
    const target = items().find((item) => item.getAttribute("aria-checked") === "true") || items()[0];
    target?.focus();
    target?.scrollIntoView({ block: "nearest" });
    Promise.allSettled([call("agent-refresh", "codex"), call("agent-refresh", "claudeCode")]).then(() => {
      checking = false;
      if (!$("#model-menu").hidden) drawMenu();
    });
  } else checking = false;
};
$("#model").addEventListener("click", () => openMenu($("#model-menu").hidden));
document.addEventListener("click", (event) => {
  if (!$("#model-menu").hidden && !event.target.closest("#model-menu, #model")) openMenu(false);
});
document.addEventListener("keydown", (event) => {
  if ($("#model-menu").hidden) return;
  if (event.key === "Escape") {
    openMenu(false);
    $("#model").focus();
    return;
  }
  if (event.key === "Tab") return openMenu(false);
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const list = items();
  if (!list.length) return;
  event.preventDefault();
  const at = list.indexOf(document.activeElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 : event.key === "ArrowDown" ? (at + 1) % list.length : (at <= 0 ? list.length : at) - 1;
  list[next].focus();
});
// 글자 크기: Ctrl + + 크게, Ctrl + - 작게, Ctrl + 0 처음대로
document.addEventListener("keydown", (event) => {
  if (!event.ctrlKey || event.altKey || event.metaKey) return;
  const step = ["+", "=", "Add"].includes(event.key) || event.code === "NumpadAdd" ? 0.5 : ["-", "_", "Subtract"].includes(event.key) || event.code === "NumpadSubtract" ? -0.5 : event.key === "0" || event.code === "Numpad0" ? 0 : null;
  if (step === null) return;
  event.preventDefault();
  call("talk-zoom", step);
});
$("#mic").addEventListener("click", () => call("talk-listen"));
$("#fold").addEventListener("click", () => call("talk-fold"));
// 위젯의 마이크로 알아들은 글을 입력 칸에 넣는다
window.mallo.on("heard", (words) => {
  if (!words) return;
  text.value = text.value.trim() ? `${text.value.trim()} ${words}` : words;
  grow();
  text.focus();
});
const send = async () => {
  const words = text.value.trim();
  if (!words || !connected()) return;
  const images = attached.map(({ mime, data }) => ({ mime, data }));
  text.value = "";
  attached = [];
  drawAttached();
  grow();
  followDown = true; // 보낸 뒤에는 내 말과 새 답이 보이게 맨 아래로 간다
  const result = await call("talk-send", { text: words, topic: selected, images });
  if (result?.topic) selected = result.topic;
  topicKey = "";
  await loadTopics();
  followDown = true;
  loadTopic();
};
$("#composer").addEventListener("submit", (event) => {
  event.preventDefault();
  send();
});
text.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    send();
  }
});
text.addEventListener("input", grow);

// 그림 붙이기: 너무 크면 줄인다
const readImage = (file) =>
  new Promise((resolve) => {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return resolve(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      let out = null;
      if (scale < 1 || file.size > MAX_BYTES) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        out = canvas.toDataURL("image/jpeg", 0.86);
      }
      URL.revokeObjectURL(url);
      if (out) return resolve({ mime: "image/jpeg", data: out.split(",")[1], url: out, name: file.name || "그림" });
      const reader = new FileReader();
      reader.onload = () => resolve({ mime: file.type, data: String(reader.result).split(",")[1], url: String(reader.result), name: file.name || "그림" });
      reader.readAsDataURL(file);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
const addImages = async (list) => {
  for (const file of list) {
    if (attached.length >= 6) {
      tell("그림은 6장까지 붙일 수 있어요");
      break;
    }
    const image = await readImage(file);
    if (image) attached.push(image);
  }
  drawAttached();
};
const drawAttached = () => {
  const box = $("#attached");
  box.replaceChildren(
    ...attached.map((image, index) => {
      const remove = node("button", { type: "button", className: "button small", title: "빼기", ariaLabel: `${image.name} 빼기` });
      remove.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" /></svg>';
      remove.addEventListener("click", () => {
        attached.splice(index, 1);
        drawAttached();
      });
      return node("li", {}, node("img", { src: image.url, alt: "" }), node("span", { textContent: image.name.length > 18 ? `${image.name.slice(0, 16)}…` : image.name }), remove);
    }),
  );
  toggle(box, attached.length > 0);
  drawInput();
};
text.addEventListener("paste", (event) => {
  const images = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
  if (!images.length) return;
  event.preventDefault();
  addImages(images);
});
$("#add-image").addEventListener("click", () => $("#image-file").click());
$("#image-file").addEventListener("change", (event) => {
  addImages([...event.target.files]);
  event.target.value = "";
});
const composer = $("#composer");
for (const name of ["dragenter", "dragover"]) composer.addEventListener(name, (event) => {
  if (![...event.dataTransfer.items].some((item) => item.type.startsWith("image/"))) return;
  event.preventDefault();
  composer.classList.add("drop");
});
for (const name of ["dragleave", "drop"]) composer.addEventListener(name, () => composer.classList.remove("drop"));
composer.addEventListener("drop", (event) => {
  const images = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
  if (!images.length || !connected()) return;
  event.preventDefault();
  addImages(images);
});
// 창 밖에 떨어뜨린 파일을 브라우저처럼 열지 않는다
for (const name of ["dragover", "drop"]) window.addEventListener(name, (event) => event.preventDefault());

// ── 위키 ──
let wikiPages = [];
let graphData = { nodes: [], links: [] };
// 그래프의 점을 누르면: 위키 쪽은 내용을, 대화는 그 대화를, 파일은 만든 대화를 연다. 낱말과 폴더는 이웃만 밝히고, 업무 문서는 여는 단추를 보여 준다
const graph = createGraph({
  el: $("#wiki-map"),
  calm: () => calmly.matches,
  onPick: (picked) => {
    if (picked?.kind === "doc") return goDoc(picked);
    if (!picked || picked.kind === "word" || picked.kind === "folder") return goPage("", { keep: true });
    if (picked.kind === "page") return goPage(picked.ref);
    const topic = picked.kind === "topic" ? picked.ref : graphData.links.map(({ source, target }) => [source, target].map((end) => (typeof end === "object" ? end.id : end))).find((ends) => ends.includes(picked.id))?.find((end) => end.startsWith("t:"))?.slice(2);
    if (!topic) return;
    view = "topic";
    drawView();
    pick(Number(topic));
  },
});
/** 글 속의 [[쪽 이름]]은 누르면 그 쪽으로 간다 */
const linked = (body, titles) =>
  body.split(/(\[\[[^\]]+\]\])/).map((part) => {
    const name = /^\[\[([^\]|#]+)/.exec(part)?.[1].trim();
    if (!name) return part;
    if (!titles.includes(name)) return name;
    const link = node("button", { type: "button", className: "link", textContent: name });
    link.addEventListener("click", () => goPage(name));
    return link;
  });
const pageRows = ({ title, text: body }, ...more) => {
  const edit = button("고치기", "button small", "rename");
  const remove = button("지우기", "button small", "delete");
  edit.setAttribute("aria-label", `${title} 고치기`);
  remove.setAttribute("aria-label", `${title} 지우기`);
  edit.addEventListener("click", () => call("wiki-open", title));
  remove.addEventListener("click", async () => {
    await call("wiki-remove", title);
    loadWiki();
  });
  const content = node("p", { className: "page-text" });
  content.append(...linked(body.trim(), wikiPages.map((page) => page.title)));
  return [node("div", { className: "page-head" }, node("b", { textContent: title }), edit, remove, ...more), content];
};
const goPage = (title, { keep = false } = {}) => {
  const card = $("#wiki-card");
  const found = wikiPages.find((item) => item.title === title);
  if (!keep) graph.pick(found ? title : "");
  toggle(card, !!found);
  delete card.dataset.doc;
  if (found) {
    const close = button("닫기", "button small", "close");
    close.addEventListener("click", () => goPage(""));
    card.replaceChildren(...pageRows(found, close));
    requestAnimationFrame(() => card.scrollIntoView({ block: "nearest", behavior: calmly.matches ? "auto" : "smooth" }));
  }
};
/** 업무 문서는 바로 열지 않는다. 이웃을 보려고 눌렀을 수 있다 */
const goDoc = ({ name, ref }) => {
  const open = button("문서 열기", "button small", "folder");
  const close = button("닫기", "button small", "close");
  open.addEventListener("click", () => call("work-open", ref));
  close.addEventListener("click", () => {
    graph.pick("");
    goPage("");
  });
  $("#wiki-card").dataset.doc = ref;
  $("#wiki-card").replaceChildren(node("div", { className: "page-head" }, node("b", { textContent: name }), open, close), node("p", { className: "page-text", textContent: ref }));
  toggle($("#wiki-card"), true);
};
const loadWiki = async () => {
  [wikiPages, graphData] = await Promise.all([call("wiki"), call("wiki-graph")]);
  if (view === "wiki") graph.draw(graphData);
  $("#wiki-count").textContent = wikiPages.length ? `쪽 ${wikiPages.length}개` : "아직 비어 있어요";
  $("#map-about").textContent = "점 크기는 이어진 수예요. 마우스를 올리면 이웃만 밝아지고, 누르면 그 쪽이나 대화, 문서를 볼 수 있어요. 휠로 키우고 끌어서 옮겨요.";
  $("#wiki-list").replaceChildren(...wikiPages.map((item) => node("li", {}, ...pageRows(item))));
  const open = $("#wiki-card .page-head b")?.textContent;
  if (!$("#wiki-card").hidden && !$("#wiki-card").dataset.doc) {
    if (wikiPages.some((item) => item.title === open)) goPage(open);
    else toggle($("#wiki-card"), false);
  }
  toggle($("#wiki-none"), !wikiPages.length);
  toggle($(".map"), !!wikiPages.length || graphData.nodes.length > 0);
};
$("#open-wiki").addEventListener("click", () => {
  view = view === "wiki" ? "topic" : "wiki";
  drawView();
  drawTopics();
  if (state) drawAsk();
  if (view === "wiki") loadWiki();
});
$("#wiki-tidy").addEventListener("click", () => call("wiki-tidy"));
$("#work-folder").addEventListener("click", () => call("work-folder"));
$("#work-go").addEventListener("click", () => call("work-wiki"));
$("#work-stop").addEventListener("click", () => call("work-stop"));
const drawWork = () => {
  const { work } = state;
  const { running, folder, read, left, total, done } = work;
  const ready = connected();
  $("#work-title").textContent = running ? `${work.step}…` : read ? "업무 폴더를 읽고 만든 위키예요" : "업무 폴더만 고르면 처음부터 내 일을 알아요";
  $("#work-about").textContent = running
    ? "몇 분 걸려요. 창을 닫거나 다른 일을 해도 이어서 해요."
    : read
      ? `읽은 문서 ${read.toLocaleString("ko-KR")}개${left ? ` · 안 읽은 문서 ${left.toLocaleString("ko-KR")}개` : " · 모두 읽었어요"}`
      : "폴더 속 문서를 읽고 거래처, 하는 일, 문서 쓰는 방식을 위키로 정리해요.";
  $("#work-path").textContent = folder;
  toggle($("#work-path"), !!folder);
  toggle($("#work-folder"), !!folder && !running);
  toggle($("#work-go"), !running);
  toggle($("#work-stop"), running);
  const go = !folder ? "업무 폴더 고르고 만들기" : read ? (left ? "더 읽기" : "바뀐 문서 읽기") : "위키 만들기";
  if ($("#work-go").dataset.words !== go) {
    $("#work-go").dataset.words = go;
    $("#work-go").textContent = go;
    iconize($("#work-go"));
  }
  $("#work-go").disabled = !ready || state.memory.tidying;
  toggle($("#work-bar"), running);
  if (total) $("#work-bar").value = done / total;
  else $("#work-bar").removeAttribute("value");
  toggle($("#work-message"), !running && !!work.message);
  $("#work-message").textContent = work.message;
  toggle($("#work-hint"), !read || !ready);
  $("#work-hint").textContent = ready
    ? `한 번에 문서 ${state.settings.ai === "local" ? 10 : 40}개까지 골라 읽고, 고른 글은 지금 연결한 ${AI[state.settings.ai]}로 가요. 명단·이력서·급여·비밀번호 파일은 열지 않고, 전화번호·메일·주민등록번호는 지우고 보내요. 원래 파일은 고치지 않아요.`
    : "먼저 위젯에서 AI를 연결해 주세요.";
};
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-call]");
  if (target) call(target.dataset.call);
});
const drawView = () => {
  toggle($("#topic-view"), view === "topic");
  toggle($("#wiki-view"), view === "wiki");
  $("#open-wiki").setAttribute("aria-pressed", String(view === "wiki"));
  if (view === "wiki") graph.draw(graphData);
};
const drawWikiState = () => {
  const { memory } = state;
  $("#wiki-message").textContent = memory.tidying ? "정리하고 있어요…" : memory.message || "";
  $("#wiki-tidy").disabled = memory.tidying || state.work.running;
  $("#wiki-clear").disabled = !memory.pages || state.work.running;
  drawWork();
};
window.mallo.on("go", async ({ wiki } = {}) => {
  view = "wiki";
  drawView();
  drawTopics();
  if (state) drawAsk();
  await loadWiki();
  if (wiki?.length === 1) goPage(wiki[0]);
  else if (wiki?.length) graph.light(wiki);
});
// 편집기에서 고치고 돌아오면 고친 글을 보여 준다
window.addEventListener("focus", () => view === "wiki" && loadWiki());

// ── 본체의 상태 ──
const drawGuest = () => {
  toggle($("#guest"), !!state.guest);
  $("#guest").textContent = state.guest ? `Claude 앱이 이 컴퓨터에서 일하는 중 · ${state.step || ""}` : "";
};
const onState = (next) => {
  const before = state;
  state = next;
  const key = `${next.topicsRev}|${!!next.ask}|${next.later.length}|${next.run?.topic ?? ""}|${next.guestRun?.topic ?? ""}`;
  if (key !== listKey) {
    listKey = key;
    loadTopics();
  }
  // 부탁이 시작되거나 끝나 지난 대화가 바뀌었으면 기록을 다시 읽는다. 하는 중인 부탁은 상태로 그린다.
  // 상태가 올 때마다 바뀐 칸만 고치고 기록 전체를 다시 그리지 않는다
  if (String(next.topicsRev) !== topicKey) {
    topicKey = String(next.topicsRev);
    loadTopic();
  } else drawLog();
  drawTopics();
  drawHead();
  drawInput();
  drawAsk();
  drawGuest();
  drawWikiState();
  if (before && before.memory.pages !== next.memory.pages) loadWiki();
};
window.mallo.on("state", onState);
call("ready").then((first) => {
  onState(first);
  loadWiki();
  drawView();
  text.focus();
});
