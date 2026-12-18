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

const AI = { chatgpt: "ChatGPT", claude: "Claude", local: "내 컴퓨터 AI", codex: "Codex", claudeCode: "Claude Code", desktop: "Claude 앱" };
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
  const found = await call("topics", { query });
  topics = found.topics;
  if (selected === null) selected = state?.run?.topic || found.current || 0;
  drawTopics();
  drawHead();
  drawInput();
};
const drawTopics = () => {
  const list = $("#topics");
  const rows = [];
  // 아직 부탁하지 않은 새 대화도 목록에 보인다
  const items = selected === 0 && !$("#query").value.trim() ? [{ id: 0, title: "새 대화", at: Date.now(), state: "draft" }, ...topics] : topics;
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
      node("em", {}, topic.id && AI[topic.via] ? node("span", { className: "via", textContent: AI[topic.via] }) : null, topic.id ? subOf(topic) : "부탁을 적으면 새 주제가 돼요"),
    );
    item.setAttribute("aria-current", String(view === "topic" && topic.id === selected));
    item.setAttribute("aria-label", `${topic.title}, ${STATES[topic.state] || ""}`);
    item.addEventListener("click", () => pick(topic.id));
    rows.push(node("li", {}, item));
  }
  list.replaceChildren(...rows);
  const none = !items.length;
  toggle($("#topics-none"), none);
  $("#topics-none").textContent = $("#query").value.trim() ? "찾는 대화가 없어요." : "아직 지난 대화가 없어요.";
};
const toggle = (item, visible) => {
  item.hidden = !visible;
};

const pick = (id) => {
  selected = id;
  view = "topic";
  shown = null;
  topicKey = "";
  editing(false);
  drawView();
  drawTopics();
  loadTopic();
  $("#text").focus();
};

// ── 한 주제의 기록 ──
const loadTopic = async () => {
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
  $("#title").textContent = selected ? shown?.title || topic?.title || "" : "새 대화";
  $("#ai-chip").textContent = AI[(selected && topic?.via) || state.settings.ai] || "";
  const live = ["running", "asking", "queued", "stopped", "failed"].includes(now);
  toggle($("#state-chip"), live);
  $("#state-chip").className = `chip ${now}`;
  $("#state-chip").textContent = now === "running" && state.run?.steps ? `${STATES.running} · ${state.run.steps.filter((step) => !step.startsWith(NOTE)).length}단계` : STATES[now] || "";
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
/** 목록에 짧게 보일 때는 마크다운 표시를 뺀다 */
const plainOf = (text) => String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>|]+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-url]");
  if (!link) return;
  event.preventDefault();
  call("open-url", link.dataset.url);
});
/** AI의 답: 왼쪽, 어느 AI가 했는지 이름을 붙인다 */
const answerBlock = (text, via, end = "") =>
  node("div", { className: "reply" }, node("div", { className: "who ai" }, AI[via] || "AI"), end === "stopped" || end === "failed" ? node("div", { className: `answer ${end}`, textContent: text }) : markdownNode(text, "answer"));
const viaNow = () => topicNow()?.via || state.settings.ai;

const pictures = (names) => {
  if (!names?.length) return null;
  const box = node("div", { className: "pictures" });
  for (const name of names) {
    const img = node("img", { alt: "붙인 그림" });
    call("image", name).then((url) => {
      if (url) img.src = url;
      else img.replaceWith(node("span", { className: "file", textContent: "그림 (지워졌어요)" }));
    });
    box.append(img);
  }
  return box;
};
const files = (list) => (list?.length ? node("div", { className: "files" }, ...list.map((file) => node("span", { className: "file", title: file, textContent: file.split(/[\\/]/).pop() }))) : null);

const turnBlock = (turn) =>
  node(
    "section",
    { className: "turn" },
    meLine(turn.user.replace(MORE, ""), turn.at),
    pictures(turn.images),
    ...(turn.steps || []).map((step) => stepLine(step)),
    answerBlock(turn.ai || "", turn.via || topicNow()?.via, turn.end),
    files(turn.files),
  );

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
  if (last?.role === "ai" && last.text) block.append(answerBlock(last.md || last.text, viaNow()));
  if (state.ask) {
    const { ask } = state;
    const yes = button(ask.yes, `button small ${ask.careful ? "danger" : "primary"}`);
    const no = button("안 하기");
    yes.addEventListener("click", () => call("answer", ask.id, true));
    no.addEventListener("click", () => call("answer", ask.id, false));
    const always = ask.always ? button(ask.always) : null;
    always?.addEventListener("click", () => call("answer", ask.id, "always"));
    block.append(
      node(
        "div",
        { className: "ask", role: "alertdialog", "aria-label": ask.title },
        node("b", { textContent: ask.title }),
        ask.reason ? node("p", { className: "hint", textContent: ask.reason }) : null,
        node("dl", {}, ...ask.rows.flatMap(({ name, value }) => [node("dt", { textContent: name }), node("dd", { textContent: value })])),
        node("div", { className: "buttons" }, no, always, yes),
      ),
    );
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
  return node("div", { className: "banner" }, node("span", {}, node("b", { textContent: "Claude 앱에서 맡긴 일이에요" }), node("small", { textContent: "부탁과 Claude의 답은 Claude 앱에서 봐요. 여기에는 weniv mallo가 한 일이 남아요." })), open);
};
const guestBlock = () => {
  const { steps } = state.guestRun;
  const block = node("section", { className: "turn live" }, meLine("Claude 앱에서 맡긴 일", state.guestRun.at));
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

const drawLog = () => {
  if (!state || !shown) return;
  const log = $("#log");
  const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
  const blocks = (shown.turns || []).map(turnBlock);
  if (state.run && state.run.topic === selected) blocks.push(liveBlock());
  if (state.guestRun && state.guestRun.topic === selected) blocks.push(guestBlock());
  if (selected && (topicNow()?.via === "desktop" || state.guestRun?.topic === selected)) blocks.unshift(desktopBanner());
  blocks.push(...laterBlocks());
  if (!blocks.length) {
    const ai = AI[state.settings.ai];
    log.replaceChildren(
      node(
        "div",
        { className: "empty" },
        node("b", { textContent: selected ? "기록이 없어요" : "무엇을 해 드릴까요?" }),
        node("span", { textContent: selected ? "" : `아래에 적고 Enter를 누르면 ${ai}${/[가-힣]$/.test(ai) ? "가" : "이"} 이 컴퓨터에서 일해요.` }),
      ),
    );
    return;
  }
  log.replaceChildren(...blocks);
  if (stick) log.scrollTop = log.scrollHeight;
};

// ── 이름 바꾸기·지우기·멈추기 ──
const editing = (on) => {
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
/** 지우는 것은 한 번 더 눌러야 한다 */
const sure = (item, ask, done) => {
  const name = item.textContent;
  let timer = null;
  const calm = () => {
    clearTimeout(timer);
    timer = null;
    item.textContent = name;
    iconize(item);
    item.classList.remove("danger");
  };
  item.addEventListener("click", async () => {
    if (!timer) {
      item.textContent = ask;
      iconize(item);
      item.classList.add("danger");
      timer = setTimeout(calm, 4000);
      return;
    }
    calm();
    await done();
  });
};
sure($("#remove-topic"), "한 번 더 누르면 지워요", async () => {
  if (await call("topic-remove", selected)) pick(0);
});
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
  searching = setTimeout(loadTopics, 200);
});

// ── 적기 ──
const text = $("#text");
const grow = () => {
  text.style.height = "";
  text.style.height = `${Math.min(text.scrollHeight, 160)}px`;
};
const modelsOf = (ai) => {
  const list = state[ai]?.models || [];
  const [, auto] = MODEL_KEY[ai];
  const rows = list.filter((model) => ai !== "local" || model.tools).map((model) => [model.id, model.name || model.id]);
  return auto ? [["", "알아서"], ...rows] : rows;
};
const modelName = (ai) => {
  const [key] = MODEL_KEY[ai];
  const value = ai === "local" ? state.local.model || state.settings.localModel : state.settings[key];
  return modelsOf(ai).find(([id]) => id === value)?.[1] || (value ? value : "알아서");
};
const drawInput = () => {
  if (!state) return;
  const ai = state.settings.ai;
  const ok = connected();
  const now = stateOf();
  const viaApp = ai === "claude" && !ok && (state.apps.desktop || state.apps.code);
  text.placeholder = !ok ? (viaApp ? "Claude 앱에서 부탁하거나, 왼쪽 아래 AI 고르기에서 Claude Code로 바꿔 주세요" : "왼쪽 아래에서 AI를 골라 연결해 주세요") : now === "running" || now === "asking" ? "이어서 적으면 하던 일에 바로 반영해요" : state.busy || state.guest ? "적어 두면 지금 하는 일 다음에 해요" : "무엇을 해 드릴까요?";
  text.disabled = !ok;
  $("#send").disabled = !ok;
  $("#add-image").disabled = !ok;
  $("#mic").disabled = !ok || state.hearing;
  $("#mic").classList.toggle("on", !!state.listening);
  $("#mic").setAttribute("aria-label", state.listening ? "그만 듣기" : "말하기");
  $("#model-name").textContent = ok ? `${AI[ai]} · ${modelName(ai)}` : `${AI[ai]} · 연결 안 됨`;
  $("#model").classList.toggle("off", !ok);
  $(".orb").className = `orb ${state.listening ? "listening" : now === "running" || now === "asking" ? "working" : ""}`;
  $("#input-hint").textContent = state.listening ? "듣고 있어요" : ok && attached.length ? `그림 ${attached.length}장을 함께 보내요` : "";
  if (!$("#model-menu").hidden) drawMenu();
};
/** AI와 모델 고르기: 연결된 AI는 모델을 고르고, 깔려 있지만 로그인하지 않은 것은 로그인한다 */
const drawMenu = () => {
  const menu = $("#model-menu");
  const rows = [];
  for (const ai of MENU_ORDER) {
    const target = state[ai];
    if (!target) continue;
    const here = target.connected;
    const canLogin = (ai === "codex" || ai === "claudeCode") && target.installed && !here;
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
      item.addEventListener("click", () => {
        call("settings", { ai, [key]: id });
        openMenu(false);
      });
      rows.push(item);
    }
  }
  if (!rows.length) rows.push(node("p", { className: "menu-group", textContent: "연결된 AI가 없어요. 위젯에서 연결해 주세요." }));
  menu.replaceChildren(...rows);
};
const openMenu = (on) => {
  toggle($("#model-menu"), on);
  $("#model").setAttribute("aria-expanded", String(on));
  if (on) {
    call("agent-refresh", "codex");
    call("agent-refresh", "claudeCode");
    drawMenu();
    $("#model-menu .menu-item")?.focus();
  }
};
$("#model").addEventListener("click", () => openMenu($("#model-menu").hidden));
document.addEventListener("click", (event) => {
  if (!$("#model-menu").hidden && !event.target.closest("#model-menu, #model")) openMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("#model-menu").hidden) {
    openMenu(false);
    $("#model").focus();
  }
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
  const result = await call("talk-send", { text: words, topic: selected, images });
  if (result?.topic) selected = result.topic;
  topicKey = "";
  await loadTopics();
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
    if (attached.length >= 6) break;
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
// 그래프의 점을 누르면: 위키 쪽은 내용을, 대화는 그 대화를, 파일은 만든 대화를 연다. 낱말은 이웃만 밝힌다
const graph = createGraph({
  el: $("#wiki-map"),
  calm: () => calmly.matches,
  onPick: (picked) => {
    if (!picked || picked.kind === "word") return goPage("", { keep: true });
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
  if (found) {
    const close = button("닫기", "button small", "close");
    close.addEventListener("click", () => goPage(""));
    card.replaceChildren(...pageRows(found, close));
    requestAnimationFrame(() => card.scrollIntoView({ block: "nearest", behavior: calmly.matches ? "auto" : "smooth" }));
  }
};
const loadWiki = async () => {
  [wikiPages, graphData] = await Promise.all([call("wiki"), call("wiki-graph")]);
  if (view === "wiki") graph.draw(graphData);
  $("#wiki-count").textContent = wikiPages.length ? `쪽 ${wikiPages.length}개` : "아직 비어 있어요";
  $("#map-about").textContent = "점 크기는 이어진 수예요. 마우스를 올리면 이웃만 밝아지고, 누르면 그 쪽이나 대화를 열어요. 휠로 키우고 끌어서 옮겨요.";
  $("#wiki-list").replaceChildren(...wikiPages.map((item) => node("li", {}, ...pageRows(item))));
  const open = $("#wiki-card .page-head b")?.textContent;
  if (!$("#wiki-card").hidden) {
    if (wikiPages.some((item) => item.title === open)) goPage(open);
    else toggle($("#wiki-card"), false);
  }
  toggle($("#wiki-none"), !wikiPages.length);
  $("#wiki-clear").disabled = !wikiPages.length;
};
$("#open-wiki").addEventListener("click", () => {
  view = view === "wiki" ? "topic" : "wiki";
  drawView();
  drawTopics();
  if (view === "wiki") loadWiki();
});
$("#wiki-tidy").addEventListener("click", () => call("wiki-tidy"));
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
  $("#wiki-tidy").disabled = memory.tidying;
};
window.mallo.on("go", async ({ wiki } = {}) => {
  view = "wiki";
  drawView();
  drawTopics();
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
  const key = `${next.topicsRev}|${!!next.ask}|${next.later.length}`;
  if (key !== listKey) {
    listKey = key;
    loadTopics();
  }
  // 부탁이 시작되거나 끝나 지난 대화가 바뀌었으면 기록을 다시 읽는다. 하는 중인 부탁은 상태로 그린다
  if (String(next.topicsRev) !== topicKey) {
    topicKey = String(next.topicsRev);
    loadTopic();
  } else drawLog();
  drawTopics();
  drawHead();
  drawInput();
  drawGuest();
  drawWikiState();
  if (before && before.memory.pages !== next.memory.pages) loadWiki();
};
window.mallo.on("state", onState);
call("ready").then((first) => {
  onState(first);
  loadWiki();
  drawView();
  if (!selected) loadTopic();
  text.focus();
});
