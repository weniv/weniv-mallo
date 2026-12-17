// 화면. 앱 본체가 보내 주는 state를 그대로 그리고, 누른 것을 본체에 알린다.
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const { call } = window.mallo;

const HOTKEY_NAME = (value) => value.replace("Control", "Ctrl").replace(/\+/g, " + ").replace("Space", "스페이스");

let state = null;
let showSettings = false;
let shownAsk = null;

const input = $("#input");
const grow = () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
};

const setText = (name, value) => $$(`[data-text="${name}"]`).forEach((node) => { node.textContent = value || ""; });
const toggle = (node, visible) => { node.hidden = !visible; };
const fillSelect = (select, options, value) => {
  const key = JSON.stringify(options);
  if (select.dataset.key !== key) {
    select.dataset.key = key;
    select.replaceChildren(...options.map(([id, name]) => new Option(name, id)));
  }
  if (document.activeElement !== select) select.value = value;
};

const drawMessages = () => {
  const list = $("#messages");
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  while (list.children.length > state.messages.length) list.lastChild.remove();
  state.messages.forEach((message, index) => {
    let item = list.children[index];
    if (!item) {
      item = document.createElement("li");
      list.append(item);
    }
    item.className = message.phone ? `${message.role} phone` : message.role;
    if (item.dataset.text !== message.text) {
      item.dataset.text = message.text;
      item.textContent = message.text;
      if (message.link) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "text-button";
        button.dataset.link = message.link;
        button.textContent = message.linkText;
        item.append(document.createElement("br"), button);
      }
    }
  });
  if (atEnd) list.scrollTop = list.scrollHeight;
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
      detail.className = /글|주소|보낼 곳|^사이트$/.test(name) ? "strong" : "";
      return [term, detail];
    }),
  );
  // 창이 뜨는 순간 잘못 누르지 않게 잠깐 기다린다
  $("#ask-yes").disabled = true;
  setTimeout(() => { $("#ask-yes").disabled = false; }, 500);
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
  const logo = document.createElement("img");
  logo.src = "chatgpt.svg";
  logo.alt = "";
  const link = document.createElement("button");
  link.type = "button";
  link.className = "text-button";
  link.dataset.link = "usage";
  link.textContent = "사용량 관리";
  plan.append(logo, "ChatGPT 요금제 사용 중", link);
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
    ...state.family.map(({ name, what, installed, size }) => {
      const row = Object.assign(document.createElement("li"), { className: "row" });
      const label = document.createElement("span");
      label.append(name, " ", Object.assign(document.createElement("span"), { className: "hint", textContent: what }));
      const button = Object.assign(document.createElement("button"), { type: "button", className: "button small", disabled: installed || state.busy, textContent: installed ? "설치됨" : `설치 (${Math.max(1, Math.round(size / 1048576))}MB)` });
      button.setAttribute("aria-label", installed ? `${name} 설치됨` : `${name} 설치하기`);
      button.addEventListener("click", () => call("family-install", name));
      row.append(label, button);
      return row;
    }),
  );
};

const drawPhone = () => {
  const { phone, settings } = state;
  const { pair } = phone;
  $("#phone-on").checked = settings.phone;
  $("#phone-awake").checked = settings.phoneAwake;
  toggle($("#phone-body"), settings.phone);
  setText("phoneLink", phone.link === "on" ? (phone.devices.length || pair ? "" : "연결한 휴대폰이 아직 없어요.") : phone.link === "refused" ? "서버가 연결을 받지 않아요. 잠시 뒤 다시 해요." : "서버에 연결하고 있어요…");
  setText("phoneError", phone.error);
  toggle($("#phone-start"), !pair);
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
    $("#phone-start").scrollIntoView({ block: "start" });
    $("#phone-scan").scrollIntoView({ block: "nearest" });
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
  drawPhone();
  drawLogins();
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
  fillSelect($("#hotkey"), state.hotkeys.map((value) => [value, HOTKEY_NAME(value)]), settings.hotkey);
  toggle($("#hotkey-error"), !state.hotkeyOk);
  $("#speak").checked = settings.speak;
  $("#auto-start").checked = state.autoStart;
  for (const button of $$("[data-claude-app]")) {
    const name = button.dataset.claudeApp;
    const installed = apps[`${name}Installed`];
    button.textContent = apps[name] ? "연결 빼기" : installed ? "연결하기" : "설치돼 있지 않아요";
    button.disabled = !installed && !apps[name];
  }
};

// 듣는 동안 입력 칸에 알아들은 글을 보여 준다. 적어 두던 글은 간직했다가 되돌린다
let draft = null;
let edit = "";
const drawLive = () => {
  const on = state.listening || state.hearing;
  if (on && draft === null) {
    draft = input.value;
    input.value = "";
    heardSize = 0;
  } else if (!on && draft !== null) {
    input.value = edit || draft;
    draft = null;
    edit = "";
  } else return;
  input.readOnly = on;
  grow();
};
/** size: 이 글을 만든 소리의 길이. 겹쳐 바꾸므로 늦게 온 옛 글로 되돌아가지 않게 한다 */
let heardSize = 0;
const showHeard = (text, size) => {
  if (draft === null || !text || size < heardSize) return;
  heardSize = size;
  input.value = text;
  grow();
  input.scrollTop = input.scrollHeight;
};

const draw = () => {
  if (!state) return;
  const connected = state[state.settings.ai].connected;
  toggle($("#settings"), showSettings);
  toggle($("#chat"), !showSettings);
  toggle($("#start"), !connected && !state.messages.length);
  toggle($("#empty"), connected && !state.messages.length);
  toggle($("#messages"), state.messages.length > 0);
  toggle($("#composer"), !state.ask && (connected || state.messages.length > 0));
  toggle($("#step"), !!state.step && !state.ask);
  toggle($("#stop"), state.busy);
  $("#step-text").textContent = state.step;
  $("#new-chat").disabled = state.busy || !state.messages.length;
  $("#send").disabled = state.busy || state.hearing;
  $("#mic").disabled = state.busy || state.hearing;
  $("#mic").classList.toggle("on", state.listening);
  $("#mic").setAttribute("aria-label", state.listening ? "그만 듣기" : "말하기");
  $("#input").placeholder = state.listening ? "듣고 있어요. 말하면 여기에 적혀요" : "부탁할 일을 적으세요";
  drawLive();
  setText("hotkey", HOTKEY_NAME(state.settings.hotkey));
  setText("chatgptError", state.chatgpt.error);
  $$('[data-action="chatgpt-connect"]').forEach((button) => {
    button.lastChild.textContent = state.chatgpt.signing ? "브라우저에서 로그인해 주세요" : "ChatGPT로 계속하기";
  });
  drawMessages();
  drawAsk();
  drawPlan(connected);
  drawSettings();
  const welcome = $("#welcome");
  if (state.welcome && !welcome.open) welcome.showModal();
  if (!state.welcome && welcome.open) welcome.close();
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
const listen = async (deviceId) => {
  window.voice.hush();
  try {
    await call("listening", true);
    await window.voice.start({
      deviceId,
      onLevel: (value) => { $("#level span").style.transform = `scaleX(${value})`; },
      onLive: async (pcm) => {
        const size = pcm.byteLength;
        showHeard(await call("voice-live", pcm).catch(() => ""), size);
      },
      onEnd: async (pcm, lastLoud) => {
        toggle($("#level"), false);
        if (pcm) await call("voice", pcm, lastLoud);
        else await call("listening", false);
      },
    });
    if (window.voice.active()) toggle($("#level"), true);
  } catch (error) {
    toggle($("#level"), false);
    const denied = error.name === "NotAllowedError";
    const problem = denied ? "마이크를 쓸 수 없어요. Windows 설정의 개인 정보 → 마이크에서 데스크톱 앱을 허용해 주세요." : error.name === "NotFoundError" ? "마이크가 없어요. 마이크를 연결하거나 글로 적어 주세요." : `마이크를 켜지 못했어요: ${error.message}`;
    call("listening", false, problem);
  }
};
window.mallo.on("listen-start", listen);
window.mallo.on("listen-stop", () => window.voice.stop());
window.mallo.on("speak", (text) => window.voice.speak(text));
window.mallo.on("state", (next) => {
  state = next;
  draw();
});

// ── 누르기 ──
const openSettings = (open) => {
  showSettings = open;
  if (open) {
    call("refresh-apps");
    loadMicrophones();
  }
  draw();
};
$("#composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || state.busy) return;
  input.value = "";
  grow();
  window.voice.hush();
  call("run", text);
});
input.addEventListener("input", grow);
// 듣는 동안 입력 칸을 누르면 듣기를 멈추고, 알아들은 글을 고칠 수 있게 둔다 (부탁으로 보내지 않는다)
input.addEventListener("pointerdown", () => {
  if (!state?.listening) return;
  edit = input.value;
  window.voice.cancel();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state?.listening) window.voice.cancel();
});
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});
$("#mic").addEventListener("click", () => call("listen"));
$("#stop").addEventListener("click", () => call("stop"));
$("#hide").addEventListener("click", () => call("hide"));
$("#new-chat").addEventListener("click", () => call("new-chat"));
$("#open-settings").addEventListener("click", () => openSettings(!showSettings));
$("#close-settings").addEventListener("click", () => openSettings(false));
$("#use-claude").addEventListener("click", () => {
  call("settings", { ai: "claude" });
  openSettings(true);
});
$("#ask-yes").addEventListener("click", () => state.ask && call("answer", state.ask.id, true));
$("#ask-no").addEventListener("click", () => state.ask && call("answer", state.ask.id, false));
$("#welcome-done").addEventListener("click", () => call("welcome-done"));
$("#claude-form").addEventListener("submit", (event) => {
  event.preventDefault();
  call("claude-key", $("#claude-key").value);
  $("#claude-key").value = "";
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
$("#hotkey").addEventListener("change", (event) => call("settings", { hotkey: event.target.value }));
$("#microphone").addEventListener("change", (event) => call("settings", { microphone: event.target.value }));
$("#phone-on").addEventListener("change", (event) => call("phone", "turn", event.target.checked));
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
