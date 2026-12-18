// 화면. 앱 본체가 보내 주는 state를 그대로 그리고, 누른 것을 본체에 알린다.
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const { call } = window.mallo;

const HOTKEY_NAME = (value) => value.replace("Control", "Ctrl").replace(/\+/g, " + ").replace("Space", "스페이스");

let state = null;
let showSettings = false;
let showPast = false;
let claudeWays = false; // Claude 앱을 연결한 뒤 'API 키로 바로 쓰기' 화면을 펼쳤는지
let pastKind = "talk"; // 지난 대화 화면에서 보고 있는 것: talk · wiki
let shownAsk = null;
/** 펴 둔 상태. 쓰는 동안 펴고, 일을 시키면 알약만 남기고, 답이 오면 다시 편다 */
let open = false;
/** 알약도 접어 동그라미만 남긴 상태 */
let small = true;

const input = $("#input");
/** 글이나 안내 글이 길면 칸을 키운다. 숨어 있을 때 재면 높이가 0이 되므로 그때는 한 줄로 둔다 */
const grow = () => {
  input.style.height = "";
  // 최소화한 동그라미 안에서는 칸 폭이 거의 0이라 글이 한 자씩 꺾여 높이가 터무니없이 커진다. 재지 않는다
  if (document.body.classList.contains("small") || input.clientWidth < 120) return;
  if (input.clientHeight && input.scrollHeight > input.clientHeight) input.style.height = `${Math.min(input.scrollHeight, Math.round(window.innerHeight * 0.6))}px`;
};

const setText = (name, value) => $$(`[data-text="${name}"]`).forEach((node) => { node.textContent = value || ""; });
const toggle = (node, visible) => { node.hidden = !visible; };
const textButton = (text, name = "text-button") => Object.assign(document.createElement("button"), { type: "button", className: name, textContent: text });
const fillSelect = (select, options, value) => {
  const key = JSON.stringify(options);
  if (select.dataset.key !== key) {
    select.dataset.key = key;
    select.replaceChildren(...options.map(([id, name]) => new Option(name, id)));
  }
  if (document.activeElement !== select) select.value = value;
};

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
const drawMessages = () => {
  const list = $("#messages");
  const before = list.children.length;
  while (list.children.length > state.messages.length) list.lastChild.remove();
  state.messages.forEach((message, index) => {
    let item = list.children[index];
    if (!item) {
      item = document.createElement("li");
      list.append(item);
    }
    item.className = message.phone ? `${message.role} phone` : message.role;
    const key = `${message.text}\n${(message.wiki || []).join()}`;
    if (item.dataset.text !== key) {
      item.dataset.text = key;
      item.textContent = message.text;
      if (message.link) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "text-button";
        button.dataset.link = message.link;
        button.textContent = message.linkText;
        item.append(document.createElement("br"), button);
      }
      if (message.wiki) {
        const from = Object.assign(document.createElement("button"), { type: "button", className: "text-button from-wiki", textContent: `참고한 위키: ${message.wiki.join(", ")}` });
        from.addEventListener("click", () => {
          pastKind = "wiki";
          openPast(true).then(() => (message.wiki.length === 1 ? goPage(message.wiki[0]) : graph.light(message.wiki)));
        });
        item.append(document.createElement("br"), from);
      }
    }
  });
  if (state.messages.length > before && state.messages.at(-1)?.role === "user") stick = true;
  if (stick) toEnd();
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
  if (!ask || shownAsk === ask.id) return;
  shownAsk = ask.id;
  const { title, yes, careful } = ask;
  $("#ask").classList.toggle("careful", careful);
  $("#ask-title").textContent = title;
  $("#ask-reason").textContent = ask.reason;
  $("#ask-yes").textContent = yes;
  $("#ask-yes").className = `button ${careful ? "danger" : "primary"}`;
  $("#ask-rows").replaceChildren(
    ...ask.rows.flatMap(({ name, value }) => {
      const term = document.createElement("dt");
      term.textContent = name;
      const detail = document.createElement("dd");
      detail.textContent = value;
      detail.className = /글|주소|보낼 곳|받는 사람|^사이트$/.test(name) ? "strong" : "";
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
  setTimeout(() => { $("#ask-yes").disabled = false; }, 500);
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
    plan.textContent = "Claude API 사용 중";
    return;
  }
  if (state.settings.ai === "local") {
    plan.textContent = "내 컴퓨터의 AI 사용 중";
    return;
  }
  const link = document.createElement("button");
  link.type = "button";
  link.className = "text-button";
  link.dataset.link = "usage";
  link.textContent = "사용량 관리";
  plan.append("ChatGPT 요금제 사용 중", link);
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
      const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "지우기" });
      button.setAttribute("aria-label", `${site} 로그인 정보 지우기`);
      button.addEventListener("click", () => call("login-remove", site));
      row.append(name, button);
      return row;
    }),
  );
};

const drawFamily = () => {
  const list = $("#family");
  const key = JSON.stringify([state.family, state.busy]);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(
    ...state.family.map(({ name, what, installed, size, version, latest, update }) => {
      const row = Object.assign(document.createElement("li"), { className: "row" });
      const label = document.createElement("span");
      label.append(name, " ", Object.assign(document.createElement("span"), { className: "hint", textContent: update ? `${what} · ${version} → ${latest}` : what }));
      const button = Object.assign(document.createElement("button"), { type: "button", className: "button small", disabled: (installed && !update) || state.busy, textContent: update ? "업데이트" : installed ? "설치됨" : `설치 (${Math.max(1, Math.round(size / 1048576))}MB)` });
      button.setAttribute("aria-label", update ? `${name} ${latest}로 업데이트하기` : installed ? `${name} 설치됨` : `${name} 설치하기`);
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
      const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "연결 끊기" });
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
  $("#wiki-tidy").disabled = state.memory.tidying;
  toggle($("#past-talk"), pastKind === "talk");
  toggle($("#past-wiki"), pastKind === "wiki");
  $$("[data-past]").forEach((button) => button.setAttribute("aria-checked", String(button.dataset.past === pastKind)));
  drawPhone();
  drawLogins();
  drawSkills();
  drawFamily();
  setText("familyStep", state.familyStep);
  setText("loginError", state.loginError);
  const { settings, chatgpt, claude, apps } = state;
  $$("[data-ai]").forEach((button) => button.setAttribute("aria-checked", String(button.dataset.ai === settings.ai)));
  $$("[data-for]").forEach((node) => toggle(node, node.dataset.for === settings.ai));
  $$("[data-when]").forEach((node) => {
    const [name, want] = node.dataset.when.split("-");
    toggle(node, state[name].connected === (want === "on"));
  });
  setText("chatgptEmail", chatgpt.email);
  setText("claudeError", claude.error);
  setText("appsMessage", apps.message);
  setText("version", state.version);
  fillSelect($("#chatgpt-model"), [["", "알아서 고르기"], ...chatgpt.models.map((model) => [model.id, model.name])], settings.chatgptModel);
  fillSelect($("#claude-model"), claude.models.map((model) => [model.id, model.name]), settings.claudeModel);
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

const draw = () => {
  if (!state) return;
  const before = sheetHeight();
  const connected = state[state.settings.ai].connected;
  const atWork = state.busy || state.guest;
  const asking = !!state.ask;
  const sheet = open || asking;
  document.body.classList.toggle("small", small && !sheet && !state.listening && !state.hearing);
  if (document.body.classList.contains("small")) input.style.height = "";
  document.body.classList.toggle("working", atWork || state.hearing);
  document.body.classList.toggle("down", state.side === "down");
  document.body.classList.toggle("flip", state.flip);
  document.body.style.setProperty("--glass", String(1 - state.settings.clear / 100));
  toggle($("#sheet"), sheet);
  $("#sheet").classList.toggle("only-ask", asking && !open);
  toggle($("#settings"), showSettings && !asking);
  toggle($("#past"), showPast && !asking);
  toggle($("#chat"), !(showSettings || showPast) || asking);
  const starting = !connected && !state.messages.length;
  toggle($("#start"), starting && state.settings.ai === "chatgpt");
  // Claude 앱(Desktop·Code)을 연결했으면 부탁은 그 앱에서 한다. 위젯에는 어디서 부탁하는지 보여 준다
  const viaApp = state.settings.ai === "claude" && (state.apps.desktop || state.apps.code);
  if (!viaApp || state.settings.ai !== "claude") claudeWays = false;
  toggle($("#start-claude"), starting && state.settings.ai === "claude" && (!viaApp || claudeWays));
  toggle($("#start-app"), starting && viaApp && !claudeWays);
  $$("#start-app [data-app]").forEach((node) => toggle(node, !!state.apps[node.dataset.app]));
  toggle($("#start-local"), starting && state.settings.ai === "local");
  toggle($("#empty"), connected && !state.messages.length);
  toggle($("#messages"), state.messages.length > 0);
  const stepping = (!!state.step || atWork) && !state.listening;
  toggle($("#step"), stepping);
  if (!stepping && input.hidden) backToInput = document.hasFocus() && [document.body, $("#ask")].includes(document.activeElement);
  toggle(input, !stepping);
  toggle($("#stop"), atWork);
  toggle($("#mic"), !atWork);
  toggle($("#send"), !atWork);
  toggle($("#enter"), state.listening);
  toggle($("#meter"), state.listening);
  if (!state.listening) document.body.style.setProperty("--level", "0");
  $("#step-text").textContent = asking ? "허락을 기다리고 있어요" : state.step || "일하고 있어요";
  input.disabled = !connected;
  $("#new-chat").disabled = state.busy || !state.messages.length;
  $("#send").disabled = state.hearing || !connected;
  $("#mic").disabled = state.hearing || !connected;
  $("#mic").classList.toggle("on", state.listening);
  $("#mic").setAttribute("aria-label", state.listening ? "그만 듣기" : "말하기");
  $("#input").placeholder = state.listening ? "듣고 있어요. 다 말하면" : connected ? "무엇을 해 드릴까요?" : state.settings.ai === "claude" && (state.apps.desktop || state.apps.code) ? "Claude 앱에서 부탁해 주세요" : "먼저 AI를 연결해 주세요";
  drawLive();
  grow();
  setText("hotkey", HOTKEY_NAME(state.settings.hotkey));
  setText("chatgptError", state.chatgpt.error);
  $$('[data-action="chatgpt-connect"]').forEach((button) => {
    button.lastChild.textContent = state.chatgpt.signing ? "브라우저에서 로그인해 주세요" : "ChatGPT로 계속하기";
  });
  drawJobs(state.jobs.filter(Boolean));
  drawMessages();
  drawAsk();
  drawPlan(connected);
  drawSettings();
  const welcome = $("#welcome");
  if (state.welcome && !welcome.open) welcome.showModal();
  if (!state.welcome && welcome.open) welcome.close();
  if (pointer.x >= 0) aim();
  if (backToInput && !input.disabled && !showSettings && !showPast) input.focus();
  backToInput = false;
  $("#orb").setAttribute("aria-expanded", String(!document.body.classList.contains("small")));
  const view = [sheet, asking, showSettings, showPast, pastKind].join();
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
  if (!text || state.busy) return;
  input.value = "";
  grow();
  window.voice.hush();
  void call("run", text).then((took) => {
    if (took !== false || input.value) return;
    input.value = text;
    grow();
  });
};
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
        if (text) write(text);
        if (document.hasFocus()) input.focus();
        if (go && (text || !pcm)) send();
      },
    });
  } catch (error) {
    const denied = error.name === "NotAllowedError";
    const problem = denied ? "마이크를 쓸 수 없어요. Windows 설정의 개인 정보 → 마이크에서 데스크톱 앱을 허용해 주세요." : error.name === "NotFoundError" ? "마이크가 없어요. 마이크를 연결하거나 글로 적어 주세요." : `마이크를 켜지 못했어요: ${error.message}`;
    call("listening", false, problem);
  }
};
window.mallo.on("listen-start", listen);
window.mallo.on("listen-stop", () => window.voice.stop());
window.mallo.on("speak", (text) => window.voice.speak(text));
window.mallo.on("state", (next) => {
  const before = state;
  state = next;
  if (showPast && before && (before.memory.turns !== next.memory.turns || before.memory.pages !== next.memory.pages || before.memory.tidying !== next.memory.tidying)) loadPast();
  // 일이 시작되면 시트를 접어 화면과 커서가 보이게 하고, 끝나면 답을 펴서 보여 준다
  if (before && !showSettings && !showPast) {
    const last = next.messages[next.messages.length - 1];
    const was = before.messages[before.messages.length - 1];
    if (!before.busy && next.busy) open = false;
    else if (!next.busy && !next.guest && last && last.role !== "user" && (before.busy || last.id !== was?.id)) open = true;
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
  showSettings = false;
  showPast = false;
  small = true;
  draw();
};
window.addEventListener("blur", () => {
  // 답을 펴 둔 채 다른 창을 누르면 접는다. 설정은 브라우저에 다녀올 일이 많아 그대로 둔다
  if (!showSettings && !showPast && state && state[state.settings.ai].connected && !state.ask) open = false;
  rest();
  draw();
});
input.addEventListener("focus", () => {
  if (!state?.messages.length) open = true;
  wake();
});
$("#widget").addEventListener("pointerleave", rest);
$("#step").addEventListener("click", () => {
  open = !open;
  draw();
});
$("#fold").addEventListener("click", shrink);

// 빈 자리의 마우스는 뒤의 창으로 보낸다. 본체가 빈 자리의 움직임도 알려 준다
const setHot = (next) => {
  if (hot === next) return;
  hot = next;
  call("hot", next);
};
const pointer = { x: -1, y: -1 };
const aim = () => setHot(!!document.elementFromPoint(pointer.x, pointer.y)?.closest(".sheet, .pill, dialog"));
document.addEventListener("mousemove", ({ clientX, clientY }) => {
  Object.assign(pointer, { x: clientX, y: clientY });
  aim();
});
const leave = () => {
  Object.assign(pointer, { x: -1, y: -1 });
  setHot(false);
  rest();
};
document.documentElement.addEventListener("mouseleave", leave);
window.mallo.on("cool", leave);

// 동그라미를 끌면 위젯을 옮기고, 그냥 누르면 줄이고 편다
let dragging = null;
$("#orb").addEventListener("pointerdown", (event) => {
  if (event.button) return;
  dragging = { x: event.screenX, y: event.screenY, moved: false };
  $("#orb").setPointerCapture(event.pointerId);
});
$("#orb").addEventListener("pointermove", (event) => {
  if (!dragging || dragging.moved || Math.hypot(event.screenX - dragging.x, event.screenY - dragging.y) < 5) return;
  dragging.moved = true;
  call("drag", true);
});
const drop = () => {
  if (dragging?.moved) call("drag", false);
};
$("#orb").addEventListener("pointercancel", () => {
  drop();
  dragging = null;
});
$("#orb").addEventListener("click", () => {
  const { moved } = dragging || {};
  drop();
  dragging = null;
  if (moved) return;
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
  if (open) showPast = false;
  if (open) {
    call("refresh-apps");
    loadMicrophones();
  }
  draw();
};

// ── 지난 대화와 위키 ──
let pastLast = null;
let pastTurn = 0;
const DAY = { month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false };
const loadTalk = async (more = false) => {
  const turn = (pastTurn += 1);
  const query = $("#past-query").value.trim();
  const found = await call("past", { query, before: more ? pastLast : 0 });
  if (turn !== pastTurn) return;
  const before = sheetHeight();
  const rows = found.turns.map(({ id, at, user, ai, files = [] }) => {
    const row = document.createElement("li");
    const head = document.createElement("p");
    head.className = "row";
    const when = Object.assign(document.createElement("time"), { textContent: new Date(at).toLocaleString("ko-KR", DAY) });
    const remove = textButton("지우기");
    remove.setAttribute("aria-label", `${when.textContent} 대화 지우기`);
    remove.addEventListener("click", async () => {
      await call("past-remove", id);
      row.remove();
      if (!$("#past-list").children.length) loadTalk();
    });
    head.append(when, remove);
    row.append(head, Object.assign(document.createElement("p"), { className: "said", textContent: user }), Object.assign(document.createElement("p"), { className: "done", textContent: ai }));
    for (const file of files) row.append(Object.assign(document.createElement("p"), { className: "hint", textContent: file }));
    return row;
  });
  if (more) $("#past-list").append(...rows);
  else $("#past-list").replaceChildren(...rows);
  if (found.turns.length) pastLast = found.turns[found.turns.length - 1].id;
  const none = !$("#past-list").children.length;
  $("#past-none").textContent = query ? "찾는 대화가 없어요." : "아직 지난 대화가 없어요.";
  toggle($("#past-none"), none);
  toggle($("#past-more"), found.more);
  toggle($("#past-clear-row"), !none || !!query);
  if (!query && !more) slide(before);
};
/** 글 속의 [[쪽 이름]]은 누르면 그 쪽으로 간다 */
const linked = (text, titles) =>
  text.split(/(\[\[[^\]]+\]\])/).map((part) => {
    const name = /^\[\[([^\]|#]+)/.exec(part)?.[1].trim();
    if (!name) return part;
    if (!titles.includes(name)) return name;
    const button = textButton(name);
    button.addEventListener("click", () => goPage(name));
    return button;
  });
const graph = createGraph({ svg: $("#wiki-map"), onPick: (title) => goPage(title), calm: () => calmly.matches });
let wikiPages = [];
/** 그래프에서 고른 쪽을 그래프 바로 아래에 보여 준다 */
const goPage = (title) => {
  const card = $("#wiki-card");
  const before = sheetHeight();
  const found = wikiPages.find((item) => item.title === title);
  graph.pick(found ? title : "");
  toggle(card, !!found);
  if (found) {
    const close = textButton("닫기");
    close.addEventListener("click", () => goPage(""));
    card.replaceChildren(...pageRows(found, close));
    showInView(card);
  }
  slide(before);
};
const pageRows = ({ title, text }, ...more) => {
  const head = Object.assign(document.createElement("p"), { className: "row" });
  const buttons = document.createElement("span");
  const edit = textButton("고치기");
  const remove = textButton("지우기");
  edit.setAttribute("aria-label", `${title} 고치기`);
  remove.setAttribute("aria-label", `${title} 지우기`);
  edit.addEventListener("click", () => call("wiki-open", title));
  remove.addEventListener("click", async () => {
    await call("wiki-remove", title);
    loadWiki();
  });
  buttons.append(edit, remove, ...more);
  head.append(Object.assign(document.createElement("b"), { textContent: title }), buttons);
  const body = Object.assign(document.createElement("p"), { className: "done" });
  body.append(...linked(text.trim(), wikiPages.map((page) => page.title)));
  return [head, body];
};
const loadWiki = async () => {
  wikiPages = await call("wiki");
  const before = sheetHeight();
  graph.draw(wikiPages);
  $("#map-about").textContent = wikiPages.length ? "점은 AI가 적어 둔 쪽이에요. 누르면 내용이 나오고, 끌면 움직여요." : "아직 적어 둔 것이 없어요. 부탁이 쌓이면 이런 내용을 골라 적고 서로 이어요.";
  $("#wiki-list").replaceChildren(...wikiPages.map((item) => {
    const row = document.createElement("li");
    row.append(...pageRows(item));
    return row;
  }));
  const shown = $("#wiki-card b")?.textContent;
  if (!$("#wiki-card").hidden) {
    if (wikiPages.some((item) => item.title === shown)) goPage(shown);
    else toggle($("#wiki-card"), false);
  }
  toggle($("#wiki-none"), !wikiPages.length);
  toggle($("#wiki-clear-row"), wikiPages.length > 0);
  slide(before);
};
// 그래프는 어느 쪽을 보든 맨 위에 있다
const loadPast = () => Promise.all([loadWiki(), pastKind === "talk" && loadTalk()]);
const openPast = (value) => {
  showPast = value;
  if (value) showSettings = false;
  else goPage("");
  draw();
  if (value) $("#past").scrollTop = 0;
  return value ? loadPast() : Promise.resolve();
};
$("#open-past").addEventListener("click", () => openPast(!showPast));
$("#see-past").addEventListener("click", () => openPast(true));
$("#close-past").addEventListener("click", () => openPast(false));
$("#past-query").addEventListener("input", () => loadTalk());
$("#past-more").addEventListener("click", () => loadTalk(true));
$("#wiki-tidy").addEventListener("click", () => call("wiki-tidy"));
$("#jobs-auto").addEventListener("change", (event) => call("settings", { jobsAuto: event.target.checked }));
for (const field of $$(".job")) field.addEventListener("change", () => call("settings", { jobsMine: $$(".job").map((item) => item.value.trim()).join("\n") }));
$("#remember").addEventListener("change", (event) => call("settings", { remember: event.target.checked }));
for (const button of $$("[data-past]")) button.addEventListener("click", () => {
  pastKind = button.dataset.past;
  draw();
  loadPast();
});
// 한꺼번에 지우는 것은 한 번 더 눌러야 한다
for (const button of $$("[data-sure]")) {
  const name = button.textContent;
  let sure = null;
  const calm = () => {
    clearTimeout(sure);
    sure = null;
    button.textContent = name;
  };
  button.addEventListener("click", async () => {
    if (!sure) {
      button.textContent = "한 번 더 누르면 모두 지워요";
      sure = setTimeout(calm, 4000);
      return;
    }
    calm();
    await call(button.dataset.sure);
    loadPast();
  });
}
// 편집기에서 고치고 돌아오면 고친 글을 보여 준다
window.addEventListener("focus", () => showPast && loadPast());
$("#composer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.listening) {
    sendAfter = true;
    window.voice.stop();
    return;
  }
  if (!state.hearing) send();
});
input.addEventListener("input", grow);
// 듣는 동안 입력 칸을 누르면 듣기를 멈추고, 알아들은 글을 고칠 수 있게 둔다. 평소에는 대화를 편다
input.addEventListener("pointerdown", () => {
  if (state?.listening) window.voice.cancel();
  else if (!open) {
    open = true;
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
  else if (showPast) openPast(false);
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
$("#claude-ways").addEventListener("click", () => {
  claudeWays = true;
  draw();
});
$("#use-claude").addEventListener("click", () => {
  call("refresh-apps");
  call("settings", { ai: "claude" });
});
$("#ask-rows").addEventListener("scroll", drawMore);
$("#ask-more").addEventListener("click", () => $("#ask-rows").scrollBy({ top: $("#ask-rows").clientHeight - 24, behavior: "smooth" }));
$("#ask-yes").addEventListener("click", () => state.ask && call("answer", state.ask.id, true));
$("#ask-no").addEventListener("click", () => state.ask && call("answer", state.ask.id, false));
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
  if (pairSoon) showInView($("#phone-body"));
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
  const { link, call: name, ai, action, claudeApp } = button.dataset;
  if (link) call("open-link", link);
  else if (name) call(name);
  else if (ai) call("settings", { ai });
  else if (claudeApp) call("claude-app", claudeApp, !state.apps[claudeApp]);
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
