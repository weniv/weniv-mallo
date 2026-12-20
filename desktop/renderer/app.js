// 화면. 앱 본체가 보내 주는 state를 그대로 그리고, 누른 것을 본체에 알린다.
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const { call } = window.mallo;

/** Codex는 ChatGPT 쪽, Claude Code는 Claude 쪽에 둔다 */
const FAMILY = { codex: "chatgpt", claudeCode: "claude" };
const familyOf = (ai) => FAMILY[ai] || ai;
const AGENT_NAMES = { codex: "Codex", claudeCode: "Claude Code" };
const AGENTS_LIST = ["codex", "claudeCode"];
const AI_NAMES = { chatgpt: "ChatGPT 요금제", claude: "Claude API 키", local: "내 컴퓨터 AI", codex: "Codex (ChatGPT 요금제)", claudeCode: "Claude Code (Claude 구독)" };
const HOTKEY_NAME = (value) => value.replace("Control", "Ctrl").replace(/\+/g, " + ").replace("Space", "스페이스");

let state = null;
let showSettings = false;
let claudeWays = false; // Claude 앱을 연결한 뒤 'API 키로 바로 쓰기' 화면을 펼쳤는지
let shownAsk = null;
let browse = null; // 설정의 AI 탭에서 둘러보는 묶음. 비어 있으면 지금 쓰는 AI의 묶음
let justLinked = false; // 방금 이 화면에서 Claude 앱 연결을 눌렀다
let folding = false; // 접기 단추가 입력 막대에 글쇠를 옮기는 중
let freeToldHere = false; // '묻지 않고 바로 해요' 알림을 방금 눌러 닫았다(본체 답이 오기 전에도 닫아 둔다)
let freeShown = false; // 이 알림을 위해 시트를 한 번 폈다
/** 펴 둔 상태. 쓰는 동안 펴고, 일을 시키면 알약만 남기고, 답이 오면 다시 편다 */
let open = false;
/** 알약도 접어 동그라미만 남긴 상태 */
let small = true;
/** 일하는 동안 사용자가 직접 편 것. 다른 창을 눌러도 접지 않는다 */
let pinned = false;

const input = $("#input");
/** 글이나 안내 글이 길면 칸을 키운다. 숨어 있을 때 재면 높이가 0이 되므로 그때는 한 줄로 둔다 */
const grow = () => {
  input.style.height = "";
  // 최소화한 동그라미 안에서는 칸 폭이 거의 0이라 글이 한 자씩 꺾여 높이가 터무니없이 커진다. 재지 않는다
  if (document.body.classList.contains("small") || input.clientWidth < 120) return;
  // 시트를 덮지 않게 시트 높이의 30%까지만 키운다(그 위로는 칸 안에서 스크롤). 시트가 닫혀 있으면 다섯 줄쯤
  const room = $("#sheet").hidden ? 132 : Math.max(96, Math.round($("#sheet").clientHeight * 0.3));
  if (input.clientHeight && input.scrollHeight > input.clientHeight) input.style.height = `${Math.min(input.scrollHeight, room)}px`;
};

const setText = (name, value) => $$(`[data-text="${name}"]`).forEach((node) => { node.textContent = value || ""; });
const toggle = (node, visible) => { node.hidden = !visible; };
const textButton = (text, name = "button small") => Object.assign(document.createElement("button"), { type: "button", className: name, textContent: text });
const fillSelect = (select, options, value) => {
  const key = JSON.stringify(options);
  if (select.dataset.key !== key) {
    select.dataset.key = key;
    select.replaceChildren(...options.map(([id, name]) => new Option(name, id)));
  }
  if (document.activeElement !== select) select.value = value;
};

// 답은 대화 창과 같은 규칙의 마크다운으로 그린다(marked, GFM).
// 답 속 HTML은 그대로 글자로 보이고, 그림은 불러오지 않으며, 주소는 눌러야 브라우저에서 연다
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const markdown = window.marked
  ? new window.marked.Marked({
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
  })
  : null;
const drawMarkdown = (box, text) => {
  try {
    box.innerHTML = markdown ? markdown.parse(String(text || "")) : "";
    if (!markdown) throw new Error("no marked");
  } catch {
    box.textContent = text;
  }
};
document.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-url]");
  if (!link) return;
  event.preventDefault();
  call("open-url", link.dataset.url);
});

/** 첫 화면에 올린 부탁 */
const drawJobs = (jobs) => {
  const list = $(".examples");
  const key = JSON.stringify(jobs);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(...jobs.map((text) => {
    const row = document.createElement("li");
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: text });
    button.dataset.example = "";
    row.append(button);
    return row;
  }));
};
/**
 * 대화는 늘 마지막 답이 보이게 둔다. 사용자가 위로 올려 읽는 중일 때만 그 자리에 둔다.
 * 창을 펴거나(높이 0에서 커질 때) 새로 부탁하면 다시 맨 아래로 간다
 */
let stick = true;
let listHeight = 0;
const toEnd = () => {
  const list = $("#messages");
  list.scrollTop = list.scrollHeight;
};
$("#messages").addEventListener("scroll", () => {
  const list = $("#messages");
  if (list.clientHeight) stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
}, { passive: true });
new ResizeObserver(() => {
  const list = $("#messages");
  if (!listHeight && list.clientHeight) stick = true;
  listHeight = list.clientHeight;
  if (stick) toEnd();
}).observe($("#messages"));
/** 자라는 답을 통째로 다시 해석하는 사이 (ms). 새 글은 30ms마다 오지만 그때마다 하면 긴 답일수록 느려진다 */
const REDRAW = 120;
let drawnAt = 0;
let redraw = null;
/** 대화가 화면에 보일 때만 그린다. 접어 둔 동안의 것은 펼 때 한 번에 그린다 */
const seesMessages = () => open && (!showSettings || (!!state.ask && !state.talkOpen)) && state.messages.length > 0;
const drawMessages = () => {
  clearTimeout(redraw);
  redraw = null;
  if (!seesMessages()) return;
  const list = $("#messages");
  const before = list.children.length;
  // 오래된 것이 앞에서 밀려 나가면(200개가 넘을 때) 남은 줄을 다시 그리지 않고 밀려난 줄만 뗀다. 한 칸씩 밀릴 때마다 모두 다시 그리면 긴 답(표·코드)이 쌓인 화면이 계속 메모리를 먹는다
  const first = state.messages[0]?.id;
  while (first !== undefined && list.firstChild && Number(list.firstChild.dataset.id) < first) list.firstChild.remove();
  while (list.children.length > state.messages.length) list.lastChild.remove();
  state.messages.forEach((message, index) => {
    let item = list.children[index];
    if (!item) {
      item = document.createElement("li");
      list.append(item);
    }
    const asMd = message.role === "ai" && !!message.md;
    item.className = [message.role, message.phone ? "phone" : "", asMd ? "md" : ""].filter(Boolean).join(" ");
    const key = `${message.id}|${asMd ? "md:" : ""}${asMd ? message.md : message.text}\n${(message.wiki || []).join()}`;
    if (item.dataset.text !== key) {
      // 쓰는 중인 답은 조금씩 모아 그린다. 다 쓴 답은 바로 그린다
      const rest = REDRAW - (performance.now() - drawnAt);
      if (asMd && state.busy && index === state.messages.length - 1 && item.dataset.id === String(message.id) && rest > 0) {
        redraw = setTimeout(drawMessages, rest);
        return;
      }
      if (asMd) drawnAt = performance.now();
      item.dataset.text = key;
      item.dataset.id = message.id;
      if (asMd) drawMarkdown(item, message.md);
      else item.textContent = message.text;
      if (message.link) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button small";
        button.dataset.link = message.link;
        button.textContent = message.linkText;
        item.append(document.createElement("br"), button);
      }
      if (message.wiki) {
        const from = Object.assign(document.createElement("button"), { type: "button", className: "button small from-wiki", textContent: `참고한 위키: ${message.wiki.join(", ")}` });
        from.addEventListener("click", () => {
          call("open-talk", { wiki: message.wiki });
        });
        item.append(document.createElement("br"), from);
      }
    }
  });
  if (state.messages.length > before && state.messages.at(-1)?.role === "user") stick = true;
  if (stick) toEnd();
};

/** 지금 하는 일과 지금까지 한 일. 시트를 폈을 때만 보이고, 묻는 동안에는 물음에 자리를 내준다 */
let clock = null;
const drawClock = () => {
  const at = (state.run || state.guestRun)?.at;
  const seconds = at ? Math.max(0, Math.floor((Date.now() - at) / 1000)) : 0;
  $("#progress-time").textContent = !at ? "" : seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
};
const drawProgress = (stepText) => {
  const seen = open && !showSettings && !state.ask && (state.busy || state.guest);
  toggle($("#progress"), seen);
  clearInterval(clock);
  clock = null;
  if (!seen) return;
  $("#progress-step").textContent = stepText;
  drawClock();
  clock = setInterval(drawClock, 1000);
  const list = $("#progress-steps");
  // 지금 하는 일은 위에 크게 적혀 있으니 목록에는 끝낸 일만 남긴다
  const all = (state.guest ? state.guestRun : state.run)?.steps || [];
  const steps = all.at(-1) === stepText ? all.slice(0, -1) : all;
  toggle(list, steps.length > 0);
  const key = JSON.stringify(steps);
  if (list.dataset.key === key) return;
  // 사용자가 위로 올려 읽는 중이면 그 자리에 둔다
  const end = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
  list.dataset.key = key;
  list.replaceChildren(...steps.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
  if (end) list.scrollTop = list.scrollHeight;
};
/** 화면을 읽어 주는 프로그램에 알린다. 몇 초째 기다린다는 말처럼 자주 바뀌는 것은 빼고, 바뀐 것만 한 번 */
let wasBusy = false;
const tell = (stepText) => {
  const said = $("#said");
  let text = said.textContent;
  if (state.talkOpen) text = "";
  else if (state.ask) text = stepText;
  else if (state.busy || state.guest) text = /기다리는 중이에요/.test(stepText) ? text : stepText;
  else if (wasBusy) {
    const last = state.messages.at(-1);
    text = last?.role === "ai" ? "답이 도착했어요" : last?.text || ""; // 멈췄거나 끝내지 못했으면 그 까닭
  }
  wasBusy = state.busy;
  if (said.textContent !== text) said.textContent = text;
};

/** 물음의 글이 길어 아래에 더 있으면 알린다 */
const drawMore = () => {
  const rows = $("#ask-rows");
  const more = rows.scrollHeight - rows.clientHeight - rows.scrollTop > 6;
  rows.classList.toggle("more", more);
  $("#ask-more").classList.toggle("seen", !more);
};

const drawAsk = () => {
  const { ask } = state;
  toggle($("#ask"), !!ask);
  toggle($("#ask-say"), !!ask?.say && ["awake", "answer"].includes(state.ears));
  if (!ask || shownAsk === ask.id) return;
  shownAsk = ask.id;
  const { title, yes, careful } = ask;
  $("#ask").classList.toggle("careful", careful);
  $("#ask-title").textContent = title;
  $("#ask-reason").textContent = ask.reason;
  $("#ask-yes").textContent = yes;
  $("#ask-say").textContent = !ask.say ? "" : `말로 하려면 “${ask.say}” 또는 “하지 마”`;
  $("#ask-always").textContent = ask.always === "이 일은 계속 허락" ? "이 종류의 일은 앞으로 묻지 않기" : ask.always || "";
  toggle($("#ask-always"), !!ask.always);
  $("#ask .ask-buttons").classList.toggle("three", !!ask.always);
  $("#ask-yes").className = `button ${careful ? "danger" : "primary"}`;
  $("#ask-rows").replaceChildren(
    ...ask.rows.flatMap(({ name, value }) => {
      const term = document.createElement("dt");
      term.textContent = name;
      const detail = document.createElement("dd");
      // 도구에 넘기는 값(JSON)은 개발자 말이라 접어 둔다
      if (/^\s*[{[]/.test(String(value)) && String(value).length > 60) {
        const fold = document.createElement("details");
        fold.append(Object.assign(document.createElement("summary"), { textContent: "자세히 보기" }), Object.assign(document.createElement("pre"), { textContent: value }));
        detail.append(fold);
      } else {
        detail.textContent = value;
        detail.className = /글|주소|보낼 곳|받는 사람|^사이트$/.test(name) ? "strong" : "";
      }
      return [term, detail];
    }),
  );
  $("#ask-rows").scrollTop = 0;
  // 창이 펼쳐진 다음에 잰다
  requestAnimationFrame(() => {
    toggle($("#ask-more"), $("#ask-rows").scrollHeight > $("#ask-rows").clientHeight + 6);
    drawMore();
  });
  // 창이 뜨는 순간 잘못 누르지 않게 잠깐 기다린다
  $("#ask-yes").disabled = true;
  $("#ask-always").disabled = true;
  setTimeout(() => { $("#ask-yes").disabled = false; $("#ask-always").disabled = false; }, 500);
  // 글쇠로 쓰는 사람과 화면을 읽어 주는 프로그램이 물음에 바로 닿게 한다. 잘못 허락하지 않게 단추가 아니라 물음에 둔다
  if (document.hasFocus()) $("#ask").focus();
};

const drawPlan = (connected) => {
  const plan = $("#plan");
  const key = `${state.settings.ai}|${connected}`;
  if (plan.dataset.key === key) return;
  plan.dataset.key = key;
  plan.replaceChildren();
  if (!connected) return;
  if (state.settings.ai === "claude") {
    plan.textContent = "Claude API 키 사용 중 · 쓴 만큼 Anthropic이 청구해요";
    return;
  }
  if (state.settings.ai === "local") {
    plan.textContent = "내 컴퓨터의 AI 사용 중";
    return;
  }
  if (state.settings.ai === "claudeCode") {
    plan.textContent = "Claude Code 사용 중 · Claude 구독";
    return;
  }
  if (state.settings.ai === "codex") {
    plan.textContent = "Codex 사용 중 · ChatGPT 요금제";
    return;
  }
  const link = document.createElement("button");
  link.type = "button";
  link.className = "button small";
  link.dataset.link = "usage";
  link.textContent = "사용량 관리";
  plan.append("ChatGPT 요금제 사용 중", link);
};

/** Codex·Claude Code 단추: 상태에 따라 글을 바꾼다 */
const drawAgents = () => {
  for (const name of ["codex", "claudeCode"]) {
    const agent = state[name];
    const using = state.settings.ai === name && agent.connected;
    setText(`${name}Error`, agent.error);
    setText(`${name}State`, !agent.installed ? "이 컴퓨터에 없어요" : agent.connected ? "로그인돼 있어요" : "로그인이 필요해요");
    for (const button of $$(`[data-agent="${name}"]`)) {
      const label = button.lastChild?.nodeType === Node.TEXT_NODE ? button.lastChild : button.appendChild(document.createTextNode(""));
      if (button.classList.contains("chatgpt-button")) label.textContent = agent.signing ? "브라우저에서 로그인해 주세요" : `${AGENT_NAMES[name]}로 계속하기`;
      else if (button.closest(".other-ways")) label.textContent = agent.signing ? `${AGENT_NAMES[name]} 로그인 그만두기` : agent.installed === false ? `${AGENT_NAMES[name]} · 깔려 있지 않아요 (설치 안내)` : `${AGENT_NAMES[name]}로`;
      else {
        label.textContent = agent.signing ? "로그인 그만두기" : !agent.installed ? "설치하기" : using ? "쓰는 중" : agent.connected ? "이것으로 쓰기" : "로그인하고 쓰기";
        button.disabled = using && !agent.signing;
      }
    }
  }
  setText("agentNote", AGENTS_LIST.some((name) => state[name].signing) ? "브라우저에서 로그인해 주세요. 끝나면 이 창으로 돌아와요." : "");
  // Codex·Claude Code를 골랐는데 로그인이 안 됐으면 첫 화면에 로그인 안내를 보인다
  const name = state.settings.ai;
  if (!AGENT_NAMES[name]) return;
  const agent = state[name];
  $("#agent-title").textContent = `${AGENT_NAMES[name]}로 계속하기`;
  $("#agent-about").textContent = !agent.installed
    ? `이 컴퓨터에 ${AGENT_NAMES[name]}가 깔려 있지 않아요. 설치 안내를 보고 설치한 뒤 [설치했어요, 다시 확인]을 눌러 주세요.`
    : name === "codex"
      ? "Codex가 ChatGPT 계정으로 브라우저에서 직접 로그인해요. weniv mallo는 비밀번호를 보지 않아요."
      : "Claude Code가 Claude 계정으로 브라우저에서 직접 로그인해요. weniv mallo는 비밀번호를 보지 않아요.";
  $("#agent-login").textContent = agent.signing ? "브라우저에서 로그인해 주세요 (취소)" : !agent.installed ? "설치 안내 열기" : "로그인하기";
  toggle($("#agent-recheck"), !agent.installed && !agent.signing);
  $("#agent-error").textContent = agent.error || "";
};

const drawSkills = () => {
  setText("skillMessage", state.skillMessage);
  const list = $("#skills");
  const key = JSON.stringify(state.skills);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(...state.skills.map(({ name, description, on }) => {
    const row = document.createElement("li");
    row.className = "skill";
    const label = document.createElement("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: on });
    box.setAttribute("aria-label", `${name} 쓰기`);
    box.addEventListener("change", () => call("skill-turn", name, box.checked));
    const words = document.createElement("span");
    words.append(Object.assign(document.createElement("b"), { textContent: name }), Object.assign(document.createElement("small"), { textContent: description, title: description }));
    label.append(box, words);
    const edit = textButton("고치기");
    edit.addEventListener("click", () => call("skill-open", name));
    const remove = textButton("지우기");
    remove.addEventListener("click", () => call("skill-remove", name));
    row.append(label, edit, remove);
    return row;
  }));
};
const drawLogins = () => {
  const list = $("#logins");
  const key = JSON.stringify(state.logins);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(
    ...state.logins.map(({ site, id }) => {
      const row = document.createElement("li");
      row.className = "row";
      const name = document.createElement("span");
      const account = Object.assign(document.createElement("span"), { className: "hint", textContent: id });
      name.append(site, " ", account);
      const button = Object.assign(document.createElement("button"), { type: "button", className: "button small", textContent: "지우기" });
      button.setAttribute("aria-label", `${site} 로그인 정보 지우기`);
      button.addEventListener("click", () => call("login-remove", site));
      row.append(name, button);
      return row;
    }),
  );
};

/** 0.4.0.0 → 0.4.0 처럼 끝의 .0을 덜어 x.y.z로 보인다 */
const plain3 = (version) => String(version || "").replace(/^(\d+\.\d+\.\d+)(\.0+)+$/, "$1");
const drawFamily = () => {
  const list = $("#family");
  const key = JSON.stringify([state.family, state.busy]);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(
    ...state.family.map(({ name, what, installed, size, version, latest, update }) => {
      const row = Object.assign(document.createElement("li"), { className: "row" });
      const label = document.createElement("span");
      label.append(name, " ", Object.assign(document.createElement("span"), { className: "hint", textContent: update ? `${what} · ${plain3(version)} → ${plain3(latest)}` : what }));
      // 설치돼 있고 새 판도 없으면 누를 것이 없으니 단추 대신 표시만 둔다
      if (installed && !update) {
        const done = Object.assign(document.createElement("span"), { className: "status-chip", textContent: "설치됨" });
        done.prepend(Object.assign(document.createElementNS("http://www.w3.org/2000/svg", "svg"), { innerHTML: '<path d="M5 10.5l3.2 3L15 6.5" />' }));
        done.firstChild.setAttribute("viewBox", "0 0 20 20");
        done.firstChild.setAttribute("aria-hidden", "true");
        row.append(label, done);
        return row;
      }
      const button = Object.assign(document.createElement("button"), { type: "button", className: update ? "button small primary" : "button small", disabled: state.busy, textContent: update ? "업데이트" : `설치 (${Math.max(1, Math.round(size / 1048576))}MB)` });
      button.setAttribute("aria-label", update ? `${name} ${latest}로 업데이트하기` : `${name} 설치하기`);
      button.addEventListener("click", () => call("family-install", name));
      row.append(label, button);
      return row;
    }),
  );
};

let pairSoon = false; // 방금 켰다. 서버에 닿으면 바로 QR을 보여 준다
const showInView = (node) => requestAnimationFrame(() => node.scrollIntoView({ block: "nearest", behavior: calmly.matches ? "auto" : "smooth" }));
const drawPhone = () => {
  const { phone, settings } = state;
  const { pair } = phone;
  if (pairSoon && phone.link === "on") {
    pairSoon = false;
    if (!pair && !phone.devices.length) call("phone", "pair");
  }
  $("#phone-on").checked = settings.phone;
  $("#phone-awake").checked = settings.phoneAwake;
  toggle($("#phone-body"), settings.phone);
  setText("phoneLink", phone.link === "on" ? (phone.devices.length || pair ? "" : "연결한 휴대폰이 아직 없어요.") : phone.link === "refused" ? "서버가 연결을 받지 않아요. 잠시 뒤 다시 해요." : "서버에 연결하고 있어요…");
  setText("phoneError", phone.error);
  toggle($("#phone-start"), !pair);
  $("#phone-start").textContent = phone.devices.length ? "다른 휴대폰 연결하기" : "휴대폰 연결하기";
  const ready = phone.devices.length > 0 && !pair;
  if (ready && $("#phone-how").hidden && showSettings && phone.link === "on") showInView($("#phone-how"));
  toggle($("#phone-how"), ready);
  $("#phone-start").disabled = phone.link !== "on";
  toggle($("#phone-scan"), pair?.step === "scan");
  toggle($("#phone-check"), pair?.step === "check");
  setText("phoneCode", pair?.code);
  setText("phoneName", pair?.name);
  const qr = $("#phone-qr");
  if (pair) $("#phone-fold").open = true;
  if (pair?.step === "scan" && qr.dataset.until !== String(pair.until)) {
    qr.dataset.until = String(pair.until);
    qr.setAttribute("viewBox", `-3 -3 ${pair.qr.size + 6} ${pair.qr.size + 6}`);
    qr.querySelector("path").setAttribute("d", pair.qr.path);
    showInView($("#phone-scan"));
  }
  const list = $("#phones");
  const key = JSON.stringify(phone.devices);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(
    ...phone.devices.map(({ id, name, online }) => {
      const row = Object.assign(document.createElement("li"), { className: "row" });
      const label = document.createElement("span");
      label.append(name, " ", Object.assign(document.createElement("span"), { className: "hint", textContent: online ? "지금 보고 있어요" : "연결해 둠" }));
      const button = Object.assign(document.createElement("button"), { type: "button", className: "button small", textContent: "연결 끊기" });
      button.setAttribute("aria-label", `${name} 연결 끊기`);
      button.addEventListener("click", () => call("phone", "remove", id));
      row.append(label, button);
      return row;
    }),
  );
};

const drawSettings = () => {
  $("#remember").checked = state.settings.remember;
  $("#jobs-auto").checked = state.settings.jobsAuto && state.settings.remember;
  $("#jobs-auto").disabled = !state.settings.remember;
  const mine = state.settings.jobsMine.split("\n");
  $$(".job").forEach((field, index) => {
    if (document.activeElement !== field) field.value = mine[index] || "";
    field.placeholder = mine[index] ? "" : state.jobs[index] || "자주 하는 부탁을 적으세요";
  });
  setText("memoryCount", `지난 대화 ${state.memory.turns}개 · 위키 ${state.memory.pages}쪽`);
  setText("memoryMessage", state.memory.tidying ? "정리하고 있어요…" : state.memory.message);
  drawPhone();
  drawLogins();
  drawSkills();
  drawFamily();
  setText("familyStep", state.familyStep);
  setText("loginError", state.loginError);
  const { settings, chatgpt, claude, apps } = state;
  // 탭은 둘러보기만 한다. 쓰는 AI는 [이것으로 쓰기]를 눌러야 바뀐다
  const looking = browse || familyOf(settings.ai);
  setText("nowAi", state[settings.ai]?.connected ? AI_NAMES[settings.ai] : "아직 없어요");
  $$("[data-browse]").forEach((button) => button.setAttribute("aria-checked", String(button.dataset.browse === looking)));
  $$("[data-for]").forEach((node) => toggle(node, node.dataset.for === looking));
  $$("[data-now]").forEach((node) => toggle(node, node.dataset.now === settings.ai && !!state[settings.ai]?.connected));
  $$("[data-use]").forEach((button) => toggle(button, button.dataset.use !== settings.ai && !!state[button.dataset.use]?.connected));
  drawAgents();
  $$("[data-when]").forEach((node) => {
    const [name, want] = node.dataset.when.split("-");
    toggle(node, state[name].connected === (want === "on"));
  });
  setText("chatgptEmail", chatgpt.email);
  setText("claudeError", claude.error);
  setText("appsMessage", apps.message);
  setText("version", plain3(state.version));
  fillSelect($("#chatgpt-model"), [["", "알아서 고르기"], ...chatgpt.models.map((model) => [model.id, model.name])], settings.chatgptModel);
  fillSelect($("#claude-model"), claude.models.map((model) => [model.id, model.name]), settings.claudeModel);
  fillSelect($("#codex-model"), [["", "알아서 고르기"], ...state.codex.models.map((model) => [model.id, model.name])], settings.codexModel);
  fillSelect($("#claude-code-model"), [["", "알아서 고르기"], ...state.claudeCode.models.map((model) => [model.id, model.name])], settings.claudeCodeModel);
  const { local } = state;
  setText("localState", local.looking ? "찾고 있어요…" : local.error);
  for (const select of $$(".local-model")) {
    fillSelect(select, local.models.map((model) => [model.id, model.tools ? model.name : `${model.name} - 도구를 쓸 수 없어요`]), local.model);
    [...select.options].forEach((option, index) => { option.disabled = !local.models[index].tools; });
  }
  for (const field of $$(".local-form input")) if (document.activeElement !== field) field.value = settings.localUrl;
  fillSelect($("#hotkey"), state.hotkeys.map((value) => [value, HOTKEY_NAME(value)]), settings.hotkey);
  toggle($("#hotkey-error"), !state.hotkeyOk);
  $("#speak").checked = settings.speak;
  $("#hands-free").checked = settings.handsFree;
  $$(".agent-free").forEach((box) => { box.checked = settings.agentFree; });
  $("#size").value = settings.size || "medium";
  $("#show-cursors").checked = settings.cursors;
  if (document.activeElement !== $("#clear")) $("#clear").value = settings.clear;
  $("#clear-value").textContent = `${$("#clear").value}%`;
  $("#auto-start").checked = state.autoStart;
  for (const button of $$("[data-claude-app]")) {
    const name = button.dataset.claudeApp;
    const installed = apps[`${name}Installed`];
    button.textContent = apps[name] ? "연결 빼기" : installed ? "연결하기" : "설치돼 있지 않아요";
    button.disabled = !installed && !apps[name];
  }
};

// 듣는 동안 입력 칸에 알아들은 글을 보여 준다. 적어 두던 글이 있으면 그 뒤에 잇는다
let kept = ""; // 듣기 전에 적혀 있던 글
let heardSize = 0;
let hearing = false;
const drawLive = () => {
  const on = state.listening || state.hearing;
  if (on && !hearing) {
    kept = input.value.trim();
    heardSize = 0;
  }
  hearing = on;
  input.readOnly = on;
};
const write = (text) => {
  input.value = [kept, text].filter(Boolean).join(" ");
  grow();
  input.scrollTop = input.scrollHeight;
};
/** size: 이 글을 만든 소리의 길이. 겹쳐 바꾸므로 늦게 온 옛 글로 되돌아가지 않게 한다 */
const showHeard = (text, size) => {
  if (!state.listening || !text || size < heardSize) return;
  heardSize = size;
  write(text);
};

// 설정·지난 대화로 넘어가면 시트의 높이가 달라진다. 아래는 그대로 두고 위쪽이 미끄러지듯 오르내리게 한다
const calmly = window.matchMedia("(prefers-reduced-motion: reduce)");
const sheetNode = $("#sheet");
const sheetHeight = () => (sheetNode.hidden ? 0 : sheetNode.getBoundingClientRect().height);
let sliding = null;
let backToInput = false; // 일이 끝나면 글쇠의 자리를 입력 칸으로 돌려놓는다
let lastView = "";
const slide = (from) => {
  sliding?.cancel();
  sliding = null;
  const to = sheetHeight();
  if (!from || !to || Math.abs(from - to) < 4 || calmly.matches) return;
  sliding = sheetNode.animate([{ height: `${from}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }], { duration: 280, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  sliding.onfinish = () => { sliding = null; };
};

const viaAppNow = () => state.settings.ai === "claude" && (state.apps.desktop || state.apps.code);
/** Codex·Claude Code를 처음 쓰는데 '묻지 않고 바로 해요'가 켜져 있으면 한 번 알린다 */
const needFreeTold = () => !!state && ["codex", "claudeCode"].includes(state.settings.ai) && state[state.settings.ai].connected && state.settings.agentFree && !state.settings.freeTold && !freeToldHere;
const draw = () => {
  if (!state) return;
  const before = sheetHeight();
  const connected = state[state.settings.ai].connected;
  const atWork = state.busy || state.guest;
  // 대화 창이 떠 있으면 묻는 것은 대화 창에서 답한다
  const asking = !!state.ask && !state.talkOpen;
  const sheet = open || asking;
  // 일하는 중에는 동그라미 상태여도 입력 막대 크기로 펴서 단계 글과 멈추기를 보인다(시트는 펴지 않는다). 대화 창이 열려 있으면 그쪽에서 본다
  const showWork = atWork && !state.talkOpen;
  document.body.classList.toggle("small", small && !sheet && !state.listening && !state.hearing && !showWork && state.ears !== "awake");
  if (document.body.classList.contains("small")) input.style.height = "";
  // 도는 고리는 실제로 일하는 동안만. Claude 앱의 다음 부탁을 기다릴 때는 돌리지 않는다
  document.body.classList.toggle("working", state.busy || state.hearing);
  document.body.classList.toggle("down", state.side === "down");
  document.body.classList.toggle("flip", state.flip);
  document.body.classList.toggle("reading", state.settings.reading);
  $("#reading").setAttribute("aria-pressed", String(state.settings.reading));
  // 창은 동그라미를 가운데 둔 넉넉한 크기이고, 시트는 그 안의 이 칸에 그린다
  for (const name of ["top", "right", "bottom", "left"]) document.body.style.setProperty(`--${name}`, `${state.box[name]}px`);
  document.body.style.setProperty("--glass", String(1 - state.settings.clear / 100));
  toggle($("#sheet"), sheet);
  $("#sheet").classList.toggle("only-ask", asking && !open);
  toggle($("#settings"), showSettings && !asking);
  toggle($("#chat"), !showSettings || asking);
  const starting = !connected && !state.messages.length;
  // 쓰던 구독의 요금 안내는 첫 화면에서만. 방금 연결을 눌렀을 때만 '다시 켜기' 안내를 보인다
  if (!viaAppNow()) justLinked = false;
  toggle($("#start"), starting && state.settings.ai === "chatgpt");
  // Claude 앱(Desktop·Code)을 연결했으면 부탁은 그 앱에서 한다. 위젯에는 어디서 부탁하는지 보여 준다
  const viaApp = state.settings.ai === "claude" && (state.apps.desktop || state.apps.code);
  if (!viaApp || state.settings.ai !== "claude") claudeWays = false;
  toggle($("#start-claude"), starting && state.settings.ai === "claude" && (!viaApp || claudeWays));
  toggle($("#start-app"), starting && viaApp && !claudeWays);
  $$("#start-app [data-app]").forEach((node) => toggle(node, !!state.apps[node.dataset.app] && justLinked));
  $("#claude-back").lastChild.textContent = claudeWays ? "돌아가기" : "AI 다시 고르기";
  toggle($("#start-local"), starting && state.settings.ai === "local");
  toggle($("#start-agent"), starting && !!AGENT_NAMES[state.settings.ai]);
  toggle($("#empty"), connected && !state.messages.length);
  toggle($("#how-keys"), !state.settings.handsFree);
  toggle($("#how-voice"), state.settings.handsFree);
  toggle($("#messages"), state.messages.length > 0);
  // 쓰는 중인 답은 글자가 늘 때마다 읽지 않고 다 쓴 뒤에 읽게 한다
  $("#messages").setAttribute("aria-busy", String(state.busy));
  const told = needFreeTold() && !showSettings && !asking;
  toggle($("#free-told"), told);
  if (told) $("#free-told-text").textContent = `${AGENT_NAMES[state.settings.ai]}는 명령 실행과 파일 고치기를 묻지 않고 바로 해요. 보내기·지우기처럼 화면에서 하는 위험한 일은 그래도 물어요.`;
  // 일하는 중에도 입력 칸을 둔다: 적은 말은 같은 주제에 바로 들어간다(대화 창과 같다). 허락을 기다리거나 Claude 앱이 하는 일은 입력 대신 단계 글만 보인다
  const typing = state.busy && !!state.run && !state.guest && !state.ask && !state.listening;
  const stepping = (!!state.step || atWork) && !state.listening && !typing;
  toggle($("#step"), stepping);
  if (!stepping && input.hidden) backToInput = document.hasFocus() && [document.body, $("#ask")].includes(document.activeElement);
  toggle(input, !stepping);
  toggle($("#stop"), atWork);
  const unfold = $("#unfold");
  if (!showWork && document.activeElement === unfold) backToInput = true;
  toggle(unfold, showWork);
  unfold.setAttribute("aria-expanded", String(open));
  unfold.title = open ? "진행 상황 접기" : "진행 상황 펼치기";
  toggle($("#mic"), !atWork);
  toggle($("#send"), !atWork);
  toggle($("#enter"), state.listening);
  const hears = state.ears === "awake" || state.ears === "answer";
  toggle($("#meter"), state.listening || hears);
  if (!state.listening && !state.ears) document.body.style.setProperty("--level", "0");
  const waiting = state.guest && !state.busy;
  const stepText = state.ask && hears && !state.talkOpen ? "듣고 있어요. 말로 대답해 주세요" : state.ask ? (state.talkOpen ? "대화 창에서 허락을 기다려요" : "허락을 기다리고 있어요") : waiting ? "Claude 앱의 다음 부탁을 기다려요" : state.step || "일하고 있어요";
  $("#step-text").textContent = stepText;
  $("#step").title = `${stepText} (누르면 대화 보기)`;
  $("#orb").title = atWork ? "일하는 중이에요. 막대의 멈추기 단추로 멈춰요" : "누르면 펴거나 최소화해요. 끌면 옮겨요";
  input.disabled = !connected;
  $("#new-chat").disabled = state.busy || !state.messages.length;
  $("#send").disabled = state.hearing || !connected;
  $("#mic").disabled = state.hearing || !connected;
  $("#mic").classList.toggle("on", state.listening || hears);
  $("#mic").setAttribute("aria-label", state.listening || hears ? "그만 듣기" : "말하기");
  $("#input").placeholder = typing ? (open && !showSettings ? (state.ears ? "더 시킬 말이 있으면 말하거나 적어 주세요" : "더 시킬 말이 있으면 적어 주세요") : stepText) : state.listening ? "듣고 있어요. 다 말하면" : state.heard ? `“${state.heard}”` : state.ears === "awake" ? "듣고 있어요. 말해 주세요" : state.ears === "asleep" ? "“말로야” 하고 불러 주세요" : connected ? "무엇을 해 드릴까요?" : state.settings.ai === "claude" && (state.apps.desktop || state.apps.code) ? "Desktop·Claude Code에서 부탁해요" : "먼저 AI를 연결해 주세요";
  drawLive();
  grow();
  setText("hotkey", HOTKEY_NAME(state.settings.hotkey));
  setText("chatgptError", state.chatgpt.error);
  $$('[data-action="chatgpt-connect"]').forEach((button) => {
    button.lastChild.textContent = state.chatgpt.signing ? "브라우저에서 로그인해 주세요" : "ChatGPT로 계속하기";
  });
  drawJobs(state.jobs.filter(Boolean));
  drawMessages();
  drawProgress(stepText);
  tell(stepText);
  drawAsk();
  drawPlan(connected);
  drawSettings();
  const welcome = $("#welcome");
  if (state.welcome && !welcome.open) welcome.showModal();
  if (!state.welcome && welcome.open) welcome.close();
  if (pointer.x >= 0) aim();
  if (backToInput && !input.disabled && !showSettings) input.focus();
  backToInput = false;
  $("#orb").setAttribute("aria-expanded", String(!document.body.classList.contains("small")));
  const view = [sheet, asking, showSettings].join();
  if (view !== lastView) slide(before);
  lastView = view;
};

const loadMicrophones = async () => {
  try {
    const list = await window.voice.microphones();
    fillSelect($("#microphone"), [["", "Windows 기본 마이크"], ...list.map((device, index) => [device.deviceId, device.label || `마이크 ${index + 1}`])], state.settings.microphone);
  } catch {
    // 마이크가 없다
  }
};

// ── 듣기 ──
// 말이 멎었다고 일을 시작하지 않는다. 알아들은 글을 입력 칸에 두고, 사용자가 Enter나 화살표를 눌러야 시작한다
let sendAfter = false;
const submit = () => $("#composer").requestSubmit();
const send = () => {
  const text = input.value.trim();
  if (!text || (state.busy && (!state.run || state.guest || state.ask))) return;
  input.value = "";
  grow();
  // 설정을 연 채로 부탁해도 대화와 답이 보이게 설정을 닫는다
  if (showSettings) openSettings(false);
  window.voice.hush();
  const byVoice = spoken;
  spoken = false;
  void call("run", text, byVoice).then((took) => {
    if (took !== false || input.value) return;
    input.value = text;
    grow();
  });
};
const micProblem = (error) => (error.name === "NotAllowedError" ? "마이크를 쓸 수 없어요. Windows 설정의 개인 정보 → 마이크에서 데스크톱 앱을 허용해 주세요." : error.name === "NotFoundError" ? "마이크가 없어요. 마이크를 연결하거나 글로 적어 주세요." : `마이크를 켜지 못했어요: ${error.message}`);
let spoken = false; // 입력 칸의 글이 말로 적은 것인지. 그러면 일하다 묻는 것에도 말로 대답할 수 있다
const listen = async (deviceId) => {
  window.voice.hush();
  sendAfter = false;
  input.focus();
  try {
    await call("listening", true);
    await window.voice.start({
      deviceId,
      onLevel: (value) => document.body.style.setProperty("--level", String(value)),
      onLive: async (pcm) => {
        const size = pcm.byteLength;
        showHeard(await call("voice-live", pcm).catch(() => ""), size);
      },
      onEnd: async (pcm, lastLoud) => {
        const go = sendAfter;
        sendAfter = false;
        const text = pcm ? await call("voice", pcm, lastLoud) : "";
        if (!pcm) await call("listening", false);
        if (text) {
          write(text);
          spoken = true;
        }
        if (document.hasFocus()) input.focus();
        if (go && (text || !pcm)) send();
      },
    });
  } catch (error) {
    call("listening", false, micProblem(error));
  }
};
window.mallo.on("listen-start", listen);
window.mallo.on("listen-stop", () => window.voice.stop());
window.mallo.on("speak", (line) => {
  if (typeof line === "string") window.voice.speak(line);
  else window.voice.speak(line.text, () => line.tell && !window.voice.speaking() && call("spoke"));
});
window.mallo.on("hush", () => window.voice.hush());
// "펼쳐 줘", "접어 줘"
window.mallo.on("view", (want) => {
  open = pinned = want === "unfold";
  showSettings = false;
  wake();
});
// 말로만 쓰기: 본체가 귀를 열고 닫으라고 한다. 소리는 토막으로 잘라 본체에 넘기고, 무엇을 할지는 본체가 정한다
window.mallo.on("ears", async ({ on, deviceId }) => {
  if (!on) {
    window.voice.listenOff();
    if (!state?.listening) document.body.style.setProperty("--level", "0");
    return;
  }
  try {
    await window.voice.listenOn({
      deviceId,
      onLevel: (value) => document.body.style.setProperty("--level", String(value)),
      onTalking: (active) => call("ears-talking", active),
      onSegment: (pcm, began) => call("ears-heard", pcm, began),
    });
  } catch (error) {
    call("ears-failed", micProblem(error));
  }
});
window.mallo.on("state", (next) => {
  const before = state;
  state = next;
  if (before && before.settings.ai !== next.settings.ai) browse = null;
  // 일이 시작되면 시트를 접어 화면과 커서가 보이게 하고, 끝나면 답을 펴서 보여 준다
  if (before && !showSettings && next.via !== "talk" && !next.talkOpen) {
    const last = next.messages[next.messages.length - 1];
    const was = before.messages[before.messages.length - 1];
    // 크게 보기를 켜 뒀으면 접지 않고 진행을 보여 준다
    if (!before.busy && next.busy) open = pinned = next.settings.reading;
    else if (!next.busy && !next.guest && last && last.role !== "user" && (before.busy || last.id !== was?.id)) open = true;
  }
  if (needFreeTold() && !freeShown && !next.talkOpen && !next.busy) {
    freeShown = true;
    open = true;
  }
  rest();
  draw();
});
// 본체가 위젯을 불러냈다
window.mallo.on("shown", () => {
  open = true;
  wake();
});

// ── 펴기·접기 ──
let resting = null;
/** 다른 곳을 쓰는 동안 하는 일이 없으면 동그라미로 작아진다 */
let hot = false; // 마우스가 위젯의 보이는 곳 위에 있는지
const rest = () => {
  clearTimeout(resting);
  resting = setTimeout(() => {
    if (open || document.hasFocus() || input.value.trim() || hot || state?.busy || state?.guest) return;
    small = true;
    draw();
  }, 4000);
};
const wake = () => {
  small = false;
  rest();
  draw();
};
/** 동그라미로 줄인다 */
const shrink = () => {
  open = false;
  pinned = false;
  showSettings = false;
  small = true;
  draw();
};
window.addEventListener("blur", () => {
  // 답을 펴 둔 채 다른 창을 누르면 접는다. 설정은 브라우저에 다녀올 일이 많아 그대로 둔다
  // 일하는 동안 직접 편 진행 상황과 '크게 보기'는 사용자가 접을 때까지 둔다
  const keep = state?.settings.reading || (pinned && (state?.busy || state?.guest));
  if (!keep && !showSettings && state && state[state.settings.ai].connected && !state.ask) open = false;
  rest();
  draw();
});
input.addEventListener("focus", () => {
  if (!folding && !state?.messages.length) open = true;
  wake();
});
$("#widget").addEventListener("pointerleave", rest);
const unfoldSheet = () => {
  open = !open;
  pinned = open;
  draw();
};
$("#step").addEventListener("click", unfoldSheet);
$("#unfold").addEventListener("click", unfoldSheet);
$("#reading").addEventListener("click", () => call("settings", { reading: !state.settings.reading }));
// 접기 단추는 위(대화·설정)만 접고 입력 막대는 남긴다. 막대만 남았을 때 한 번 더 누르면 동그라미로 접는다
$("#fold").addEventListener("click", () => {
  if (!open && !showSettings) return shrink();
  open = false;
  pinned = false;
  showSettings = false;
  small = false;
  draw();
  // 빈 대화에서 입력 칸에 글쇠가 가면 시트가 다시 펴지므로, 접는 중에는 그 규칙을 건너뛴다
  folding = true;
  input.focus();
  folding = false;
});

// 빈 자리의 마우스는 뒤의 창으로 보낸다. 본체가 빈 자리의 움직임도 알려 준다
const setHot = (next) => {
  if (hot === next) return;
  hot = next;
  call("hot", next);
};
const pointer = { x: -1, y: -1 };
/** 동그라미를 끄는 중. 끄는 동안에는 창이 마우스를 놓지 않는다 (놓으면 뗐다는 신호가 오지 않아 창이 마우스를 계속 따라다닌다) */
let dragging = null;
const aim = () => dragging || setHot(!!document.elementFromPoint(pointer.x, pointer.y)?.closest(".sheet, .pill, dialog"));
document.addEventListener("mousemove", ({ clientX, clientY, buttons }) => {
  if (dragging && !(buttons & 1)) endDrag();
  Object.assign(pointer, { x: clientX, y: clientY });
  aim();
});
const leave = () => {
  if (dragging) return;
  Object.assign(pointer, { x: -1, y: -1 });
  setHot(false);
  rest();
};
document.documentElement.addEventListener("mouseleave", leave);
window.mallo.on("cool", leave);

// 동그라미를 끌면 위젯을 옮기고, 그냥 누르면 줄이고 편다
let dragged = false;
function endDrag() {
  if (!dragging) return;
  const { moved } = dragging;
  dragging = null;
  if (!moved) return;
  dragged = true;
  call("drag", false);
  aim();
}
$("#orb").addEventListener("pointerdown", (event) => {
  endDrag();
  dragged = false;
  if (event.button) return;
  dragging = { x: event.screenX, y: event.screenY, moved: false };
  $("#orb").setPointerCapture(event.pointerId);
});
$("#orb").addEventListener("pointermove", (event) => {
  if (dragging && !(event.buttons & 1)) return endDrag();
  if (!dragging || dragging.moved || Math.hypot(event.screenX - dragging.x, event.screenY - dragging.y) < 5) return;
  dragging.moved = true;
  call("drag", true);
});
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) $("#orb").addEventListener(name, endDrag);
window.addEventListener("blur", endDrag);
$("#orb").addEventListener("click", ({ detail }) => {
  endDrag();
  // 끌고 나서 오는 누르기는 옮긴 것이다 (detail이 0이면 글쇠로 누른 것)
  if (dragged && detail) return;
  if (!document.body.classList.contains("small")) shrink();
  else {
    open = true;
    wake();
    if (!input.disabled && !input.hidden) input.focus();
  }
});

// ── 누르기 ──
const openSettings = (open) => {
  showSettings = open;
  browse = null;
  if (open) {
    call("refresh-apps");
    loadMicrophones();
  }
  draw();
};

// ── 대화 창 ──
// 지난 대화와 위키는 따로 뜨는 대화 창(talk.html)에서 본다
$("#open-past").addEventListener("click", () => call("open-talk"));
$("#see-past").addEventListener("click", () => call("open-talk"));
$("#jobs-auto").addEventListener("change", (event) => call("settings", { jobsAuto: event.target.checked }));
for (const field of $$(".job")) field.addEventListener("change", () => call("settings", { jobsMine: $$(".job").map((item) => item.value.trim()).join("\n") }));
$("#remember").addEventListener("change", (event) => call("settings", { remember: event.target.checked }));
$("#composer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.listening) {
    sendAfter = true;
    window.voice.stop();
    return;
  }
  if (!state.hearing) send();
});
input.addEventListener("input", () => {
  if (!input.value.trim()) spoken = false;
  grow();
});
// 듣는 동안 입력 칸을 누르면 듣기를 멈추고, 알아들은 글을 고칠 수 있게 둔다. 평소에는 대화를 편다
input.addEventListener("pointerdown", () => {
  if (state?.listening) window.voice.cancel();
  else if (!open) {
    open = true;
    pinned = !!state?.busy;
    wake();
  }
});
document.addEventListener("keydown", (event) => {
  // 마이크 단추를 누른 뒤에도 Enter는 '다 말했다'는 뜻이다
  if (event.key === "Enter" && state?.listening && !event.target.closest("button")) {
    event.preventDefault();
    submit();
  }
  // 고르는 단추 묶음은 화살표로도 옮긴다
  const radio = /^Arrow/.test(event.key) && event.target.closest('[role="radio"]');
  if (radio) {
    const list = [...radio.parentElement.children];
    const next = list[(list.indexOf(radio) + (/Left|Up/.test(event.key) ? -1 : 1) + list.length) % list.length];
    event.preventDefault();
    next.focus();
    next.click();
  }
  // 한글을 쓰다가 누른 Esc는 글자를 고치는 것이다
  if (event.key !== "Escape" || event.isComposing) return;
  if (state?.listening) {
    window.voice.cancel();
    write("");
  } else if (state?.ask) return;
  else if (showSettings) openSettings(false);
  else shrink();
});
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !state?.listening) {
    event.preventDefault();
    submit();
  }
});
$(".pill").addEventListener("transitionend", grow);
$("#mic").addEventListener("click", () => call("listen"));
$("#stop").addEventListener("click", () => call("stop"));
$("#hide").addEventListener("click", () => call("hide"));
$("#new-chat").addEventListener("click", () => call("new-chat"));
$("#open-settings").addEventListener("click", () => openSettings(!showSettings));
$("#close-settings").addEventListener("click", () => openSettings(false));
// API 키 화면을 펼쳐 들어왔으면 연결 안내로, 아니면 AI 고르기로 돌아간다
$("#claude-back").addEventListener("click", () => {
  if (claudeWays) {
    claudeWays = false;
    draw();
  } else call("settings", { ai: "chatgpt" });
});
$("#claude-ways").addEventListener("click", () => {
  claudeWays = true;
  draw();
});
$("#use-claude").addEventListener("click", () => {
  call("refresh-apps");
  call("settings", { ai: "claude" });
});
$("#agent-login").addEventListener("click", () => {
  const name = state.settings.ai;
  if (state[name].signing) call("agent-cancel", name);
  else if (!state[name].installed) call("open-link", name === "codex" ? "codex" : "claudeCode");
  else call("agent-use", name);
});
$("#ask-rows").addEventListener("scroll", drawMore);
$("#ask-more").addEventListener("click", () => $("#ask-rows").scrollBy({ top: $("#ask-rows").clientHeight - 24, behavior: "smooth" }));
// 화면 안의 스크립트가 꾸며 낸 클릭은 허락으로 보내지 않는다
$("#ask-yes").addEventListener("click", (event) => event.isTrusted && state.ask && call("answer", state.ask.id, true));
$("#ask-no").addEventListener("click", () => state.ask && call("answer", state.ask.id, false));
$("#ask-always").addEventListener("click", (event) => event.isTrusted && state.ask && call("answer", state.ask.id, "always"));
$("#free-ok").addEventListener("click", () => {
  freeToldHere = true;
  call("settings", { freeTold: true });
  draw();
});
$("#free-ask").addEventListener("click", () => {
  freeToldHere = true;
  call("settings", { agentFree: false, freeTold: true });
  draw();
});
$("#agent-recheck").addEventListener("click", () => call("agent-use", state.settings.ai));
$("#welcome-done").addEventListener("click", () => call("welcome-done"));
for (const form of $$(".claude-form")) form.addEventListener("submit", (event) => {
  event.preventDefault();
  const field = form.querySelector("input");
  call("claude-key", field.value);
  field.value = "";
});
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const saved = await call("login-add", { site: $("#login-site").value, id: $("#login-id").value, password: $("#login-password").value });
  if (saved) form.reset();
  else $("#login-password").value = "";
});
$("#claude-remove").addEventListener("click", () => call("claude-key", ""));
$("#chatgpt-model").addEventListener("change", (event) => call("settings", { chatgptModel: event.target.value }));
$("#codex-model").addEventListener("change", (event) => call("settings", { codexModel: event.target.value }));
$("#claude-code-model").addEventListener("change", (event) => call("settings", { claudeCodeModel: event.target.value }));
$("#claude-model").addEventListener("change", (event) => call("settings", { claudeModel: event.target.value }));
for (const select of $$(".local-model")) select.addEventListener("change", () => call("settings", { localModel: select.value }));
for (const form of $$(".local-form")) form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await call("settings", { localUrl: form.querySelector("input").value.trim() });
  call("find-local");
});
$("#hotkey").addEventListener("change", (event) => call("settings", { hotkey: event.target.value }));
$("#microphone").addEventListener("change", (event) => call("settings", { microphone: event.target.value }));
$("#phone-on").addEventListener("change", (event) => {
  pairSoon = event.target.checked;
  call("phone", "turn", event.target.checked);
  if (pairSoon) {
    $("#phone-fold").open = true;
    showInView($("#phone-body"));
  }
});
$("#phone-awake").addEventListener("change", (event) => call("settings", { phoneAwake: event.target.checked }));
$("#phone-start").addEventListener("click", () => call("phone", "pair"));
$("#phone-cancel").addEventListener("click", () => call("phone", "cancel"));
$("#phone-no").addEventListener("click", () => call("phone", "cancel"));
$("#phone-yes").addEventListener("click", () => call("phone", "accept", $("#phone-check .code").textContent));
$("#phone-copy").addEventListener("click", async (event) => {
  await call("phone", "copy");
  event.target.textContent = "복사했어요";
  setTimeout(() => { event.target.textContent = "연결 주소 복사"; }, 1500);
});
$("#speak").addEventListener("change", (event) => call("settings", { speak: event.target.checked }));
$("#hands-free").addEventListener("change", (event) => call("settings", { handsFree: event.target.checked }));
$$(".agent-free").forEach((box) => box.addEventListener("change", (event) => call("settings", { agentFree: event.target.checked })));
$("#size").addEventListener("change", (event) => call("settings", { size: event.target.value }));
$("#show-cursors").addEventListener("change", (event) => call("settings", { cursors: event.target.checked }));
let clearing = null;
$("#clear").addEventListener("input", (event) => {
  clearTimeout(clearing);
  clearing = setTimeout(() => call("settings", { clear: Number(event.target.value) }), 60);
});
$("#auto-start").addEventListener("change", (event) => call("auto-start", event.target.checked));
$("#clear-logs").addEventListener("click", async (event) => {
  await call("clear-logs");
  event.target.textContent = "지웠어요";
  setTimeout(() => { event.target.textContent = "지우기"; }, 1500);
});
$("#traffic").addEventListener("toggle", async (event) => {
  if (!event.target.open) return;
  const list = await call("traffic");
  const rows = list.reverse().map((item) => {
    const row = document.createElement("li");
    row.textContent = `${new Date(item.at).toLocaleTimeString("ko-KR")} ${item.host}${item.path} ${item.bytes > 0 ? `${Math.max(1, Math.round(item.bytes / 1024))}KB` : ""}${item.times > 1 ? ` (${item.times}번)` : ""}`;
    return row;
  });
  if (!rows.length) rows.push(Object.assign(document.createElement("li"), { textContent: "아직 없어요." }));
  event.target.querySelector("ol").replaceChildren(...rows);
});
document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const { link, call: name, ai, action, claudeApp, agent, browse: tab, use } = button.dataset;
  if (tab) {
    // 둘러보기만 한다. 쓰는 AI는 바꾸지 않는다
    browse = tab;
    draw();
  } else if (use) call("settings", { ai: use });
  else if (agent) {
    if (state[agent].signing) call("agent-cancel", agent);
    else if (!state[agent].installed && !button.classList.contains("chatgpt-button")) call("open-link", agent === "codex" ? "codex" : "claudeCode");
    else call("agent-use", agent);
  } else if (link) call("open-link", link);
  else if (name) call(name);
  else if (ai) call("settings", { ai });
  else if (claudeApp) {
    if (!state.apps[claudeApp]) justLinked = true;
    call("claude-app", claudeApp, !state.apps[claudeApp]);
  }
  else if (action === "chatgpt-connect") call(state.chatgpt.signing ? "chatgpt-cancel" : "chatgpt-connect");
  else if (action) call(action);
  else if ("example" in button.dataset) {
    input.value = button.textContent;
    grow();
    input.focus();
  }
});

call("ready").then((first) => {
  state = first;
  draw();
});
