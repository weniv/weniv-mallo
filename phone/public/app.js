// 휴대폰 화면. 내 컴퓨터가 보내 주는 모습을 그리고, 부탁·목소리·답을 잠가서 보낸다.
// 휴대폰에 두는 것: 이 기기의 열쇠, 컴퓨터 이름, 아직 전하지 못한 부탁. 오간 대화는 두지 않는다.
const $ = (selector) => document.querySelector(selector);
const { agree, b64, createSeal, derive, newPair, peerOf, random, unb64 } = globalThis.Seal;
const { createLink } = globalThis.Link;
const ORIGIN = location.origin;
const STORE = "mallo";
const NONE = new Uint8Array(0);
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const STANDALONE = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
// 메신저 안에서 열린 화면은 닫으면 열쇠가 사라진다
const INSIDE = /KAKAOTALK|Instagram|FBAN|FBAV|Line\/|NAVER\(inapp/i.test(navigator.userAgent);

const show = (node, visible) => { node.hidden = !visible; };
const screen = (name) => ["intro", "pairing", "chat"].forEach((id) => show($(`#${id}`), id === name));
const save = (value) => localStorage.setItem(STORE, JSON.stringify(value));
const load = () => {
  try {
    const value = JSON.parse(localStorage.getItem(STORE));
    return value?.room && value.key ? value : null;
  } catch {
    return null;
  }
};
const phoneName = async () => {
  if (/iPad/.test(navigator.userAgent) || (IOS && /Macintosh/.test(navigator.userAgent))) return "iPad";
  if (IOS) return "iPhone";
  const model = (await navigator.userAgentData?.getHighEntropyValues?.(["model"]).catch(() => null))?.model;
  if (model) return model;
  return /Android/.test(navigator.userAgent) ? "안드로이드 휴대폰" : "다른 브라우저";
};

// ── 연결하기 ──
const intro = (message = "") => {
  screen("intro");
  $("#intro-notice").textContent = message;
  show($("#intro-notice"), !!message);
};
const pairing = (title, text, code = "") => {
  screen("pairing");
  $("#pairing-title").textContent = title;
  $("#pairing-text").textContent = text;
  $("#pairing-code").textContent = code;
  show($("#pairing-code"), !!code);
};

/** 컴퓨터가 이 열쇠를 받아들였나 */
const admitted = async (room, key) => {
  const { id, token } = await peerOf(key);
  const answer = await fetch(`${ORIGIN}/v1/drop`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-mallo-room": room, "x-mallo-peer": id, "content-type": "application/json" }, body: "{}" }).catch(() => null);
  return !!answer?.ok;
};

const pair = async (value) => {
  const room = value.slice(0, 22);
  const qr = unb64(value.slice(22));
  const key = await derive(qr, NONE, "pair");
  const peer = await peerOf(key);
  const seal = createSeal({ key, room, peer: peer.id, side: "phone" });
  const mine = await newPair();
  const name = await phoneName();
  let device = null;
  let host = "";
  let line = Promise.resolve();
  pairing("컴퓨터에 연결하고 있어요", "잠시만 기다려 주세요.");

  let finished = false;
  const done = async () => {
    if (finished) return;
    finished = true;
    link.stop();
    const { id } = await peerOf(device);
    save({ room, id, key: b64(device), host, sent: 0, skew: 0, pending: [] });
    history.replaceState(null, "", "/");
    navigator.storage?.persist?.();
    open(load());
    if (!STANDALONE) guideInstall();
  };
  const link = createLink({
    fetch: (...args) => fetch(...args),
    origin: ORIGIN,
    room,
    peer: peer.id,
    token: peer.token,
    onState: async (state) => {
      if (state !== "refused" || finished) return;
      link.stop();
      // 됐다는 말을 놓쳤을 수 있으니 기기로 들어가 본다
      if (device && (await admitted(room, device))) return done();
      history.replaceState(null, "", "/");
      intro("이 QR은 더 쓸 수 없어요. 컴퓨터에서 '휴대폰 연결하기'를 다시 눌러 주세요.");
    },
    onEvent: (event) => {
      if (event.e === "hello") {
        if (event.host) seal.seal({ t: "pair", open: mine.open, name }).then((data) => link.send(data)).catch(() => {});
        else pairing("컴퓨터를 기다리고 있어요", "컴퓨터에 weniv mallo가 켜져 있는지 확인해 주세요.");
      } else if (event.e === "host" && event.on) link.again();
      else if (event.e === "msg") {
        line = line.then(async () => {
          const opened = await seal.open(event.d);
          if (opened?.body.t === "open") {
            host = String(opened.body.host || "내 컴퓨터");
            const made = await agree({ secret: mine.secret, other: opened.body.open, qr, phoneOpen: mine.open, hostOpen: opened.body.open });
            device = made.key;
            pairing("이 숫자를 컴퓨터에서 확인해 주세요", `${host} 화면에도 같은 숫자가 보이면, 컴퓨터에서 '같아요, 연결하기'를 눌러 주세요.`, made.code);
          } else if (opened?.body.t === "ok" && device) await done();
        });
      }
    },
  });
  link.start();
};

// ── 쓰기 ──
let app = null;
const open = (own) => {
  const seal = createSeal({ key: unb64(own.key), room: own.room, peer: own.id, side: "phone", sent: own.sent });
  app = { own, seal, link: null, linked: "off", host: false, hello: "", view: null, messages: new Map(), ids: [], answered: 0, problem: "", hearing: null, line: Promise.resolve(), out: Promise.resolve() };
  screen("chat");
  $("#host").textContent = own.host;
  windows?.postMessage("mine");
  const here = app;
  peerOf(unb64(own.key)).then(({ token }) => {
    here.link = createLink({
      fetch: fetch.bind(globalThis),
      origin: ORIGIN,
      room: own.room,
      peer: own.id,
      token,
      onState: (state) => {
        here.linked = state;
        if (state !== "on") here.host = false;
        draw();
      },
      onEvent: (event) => {
        if (event.e === "hello") here.host = event.host;
        else if (event.e === "host") here.host = event.on;
        else if (event.e === "msg") here.line = here.line.then(() => receive(here, event.d)).catch(() => {});
        if (event.e !== "msg") {
          if (here.host) greet(here);
          draw();
        }
      },
    });
    here.link.start();
  });
  draw();
};
// 한 휴대폰에서 창을 여러 개 열면 마지막에 본 창만 잇는다. 저장한 것을 서로 덮지 않게 한다
const windows = globalThis.BroadcastChannel ? new BroadcastChannel("mallo") : null;
windows?.addEventListener("message", () => {
  if (!app) return;
  app.link?.stop();
  app.linked = "parked";
  app.host = false;
  draw();
});
const takeOver = () => {
  if (app?.linked !== "parked") return;
  app = null;
  start();
};
addEventListener("pointerdown", takeOver);
const remember = () => save({ ...app.own, sent: app.seal.sent });
/** 잠가서 보낸다. 차례가 바뀌지 않게 하나씩 */
const send = (body, { bytes, keep, id } = {}) => {
  const here = app;
  const turn = here.out.then(async () => {
    const data = await here.seal.seal({ ...body, at: Date.now() + here.own.skew }, bytes);
    if (body.t !== "v") remember();
    return here.link.send(data, { keep, id });
  });
  here.out = turn.catch(() => {});
  return turn;
};
const greet = (here) => {
  here.hello = b64(random(12));
  here.ready = false;
  send({ t: "hello", hello: here.hello }).catch(() => {});
};

const receive = async (here, data) => {
  const opened = await here.seal.open(data);
  if (opened?.body.t !== "view" || here !== app) return;
  const { body } = opened;
  // 처음 것은 내가 방금 한 인사에 답한 것이어야 한다 (서버가 옛 봉투를 다시 주는 것을 막는다)
  if (body.hello === here.hello) {
    here.ready = true;
    here.messages.clear();
    here.helloAt = Date.now();
  }
  if (!here.ready) return;
  here.own.skew = body.now - Date.now();
  here.own.host = body.host;
  for (const message of body.fresh) here.messages.set(message.id, message);
  here.ids = body.ids;
  for (const id of [...here.messages.keys()]) if (!body.ids.includes(id)) here.messages.delete(id);
  here.view = body;
  const arrived = new Set([...body.got, ...body.fresh.map((message) => message.rid), ...body.waiting.map((item) => item.rid)]);
  const left = here.own.pending.filter((item) => !arrived.has(item.rid));
  if (left.length !== here.own.pending.length) {
    here.own.pending = left;
    remember();
  }
  // 꺼져 있을 때 맡긴 부탁이 아직 안 갔으면(서버가 다시 켜지면 사라진다) 다시 맡긴다. 같은 부탁은 컴퓨터가 한 번만 한다
  if (body.hello === here.hello && here.checked !== here.hello) {
    here.checked = here.hello; // 컴퓨터와 새로 이어질 때마다 한 번
    for (const item of left) {
      if (!item.later) continue;
      if (Date.now() - item.at < 12 * 3600_000) deliver(item);
      else item.failed = "컴퓨터에 전하지 못했어요.";
    }
  }
  if (here.hearing?.sent && !body.voice) {
    // 알아듣지 못했거나, 옛 판 컴퓨터가 바로 시작했다. 적어 두던 글만 남긴다
    here.hearing.text = "";
    draw();
    here.hearing = null;
  } else if (here.hearing && body.voice?.id === here.hearing.id) {
    const own = here.hearing;
    own.text = body.voice.text;
    if (body.voice.ready) {
      draw();
      here.hearing = null;
      send({ t: "vx", v: own.id }).catch(() => {});
      draw();
      // 말하다가 보내기를 눌렀으면 다 바꾼 글로 보낸다. 아니면 보고 고칠 수 있게 둔다
      if (own.go) $("#composer").requestSubmit();
      return;
    }
  }
  draw();
};

const request = (text) => {
  const item = { rid: b64(random(16)), text, at: Date.now(), later: !app.host };
  app.own.pending.push(item);
  deliver(item);
};
const deliver = (item) => {
  const here = app;
  Object.assign(item, { at: Date.now(), later: !here.host, failed: false });
  draw();
  send({ t: "req", rid: item.rid, text: item.text, later: item.later }, { keep: true, id: item.rid })
    .catch((error) => { item.failed = error.status === 429 ? error.message : true; })
    .finally(() => {
      if (here !== app) return;
      remember();
      draw();
    });
  // 켜져 있다고 했는데 답이 없으면 알려 준다
  setTimeout(draw, 12_500);
};
const takeBack = async (item) => {
  app.own.pending = app.own.pending.filter((other) => other !== item);
  remember();
  draw();
  await app.link.call("POST", "drop", { id: item.rid }).catch(() => {});
};

const leave = async () => {
  await send({ t: "bye" }).catch(() => {});
  app.link.stop();
  app = null;
  localStorage.removeItem(STORE);
  intro("연결을 끊었어요.");
};

// ── 그리기 ──
const input = $("#input");
const grow = () => {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
};
const line = (text, className) => Object.assign(document.createElement("li"), { className, textContent: text });
const small = (text, handler) => {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: text });
  button.addEventListener("click", handler);
  return button;
};

let drawn = "";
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
const drawMessages = () => {
  const { own, view } = app;
  const list = $("#messages");
  const pending = own.pending.map((item) => {
    const quiet = !item.later && Date.now() - item.at > 12_000;
    const state = item.failed ? (typeof item.failed === "string" ? item.failed : "보내지 못했어요.") : quiet && app.host ? "컴퓨터가 답하지 않아요." : item.later || !app.host ? "컴퓨터가 켜지면 할게요." : "보내고 있어요";
    return { item, state, retry: !!item.failed || (quiet && app.host) };
  });
  const rows = app.ids.map((id) => app.messages.get(id)).filter(Boolean);
  const key = JSON.stringify([rows, pending, view?.waiting]);
  if (key === drawn) return;
  drawn = key;
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  list.replaceChildren(
    ...rows.map((message) => line(message.text, message.role)),
    ...(view?.waiting || []).flatMap((item) => [line(item.text, "user"), line("앞의 일이 끝나면 할게요.", "note right")]),
    ...pending.flatMap(({ item, state, retry }) => {
      const foot = line(state, `note right${item.failed ? " error" : ""}`);
      if (retry) foot.append(small("다시 보내기", () => deliver(item)));
      if (retry || item.later) foot.append(small("거두기", () => takeBack(item)));
      return [line(item.text, "user"), foot];
    }),
  );
  if (atEnd) list.scrollTop = list.scrollHeight;
};

let shownAsk = null;
/** 물음의 글이 길어 아래에 더 있으면 알린다 */
const drawMore = () => {
  const rows = $("#ask-rows");
  const more = rows.scrollHeight - rows.clientHeight - rows.scrollTop > 6;
  rows.classList.toggle("more", more);
  $("#ask-more").classList.toggle("seen", !more);
};

const drawAsk = (ask) => {
  show($("#ask"), !!ask);
  if (!ask || shownAsk === ask.id) return;
  shownAsk = ask.id;
  $("#ask").classList.toggle("careful", ask.careful);
  $("#ask-title").textContent = ask.title;
  $("#ask-reason").textContent = ask.reason;
  $("#ask-yes").textContent = ask.yes;
  $("#ask-yes").className = `button ${ask.careful ? "danger" : "primary"}`;
  $("#ask-rows").replaceChildren(
    ...ask.rows.flatMap(({ name, value }) => {
      const term = Object.assign(document.createElement("dt"), { textContent: name });
      const detail = Object.assign(document.createElement("dd"), { textContent: value, className: /글|주소|보낼 곳|받는 사람|^사이트$/.test(name) ? "strong" : "" });
      return [term, detail];
    }),
  );
  // 다른 곳을 누르려다 잘못 누르지 않게 잠깐 기다린다
  $("#ask-rows").scrollTop = 0;
  requestAnimationFrame(() => {
    show($("#ask-more"), $("#ask-rows").scrollHeight > $("#ask-rows").clientHeight + 6);
    drawMore();
  });
  $("#ask-yes").disabled = true;
  setTimeout(() => { $("#ask-yes").disabled = false; }, 700);
  navigator.vibrate?.(60);
};

let draft = null; // 말하기 전에 적혀 있던 글
const draw = () => {
  if (!app) return;
  const { linked, host, hearing, own } = app;
  const view = host && app.ready ? app.view : null;
  const online = linked === "on" && host;
  $("#host").textContent = own.host;
  $("#dot").className = `dot${online ? " on" : ""}`;
  $("#host-state").textContent = linked === "refused" ? "연결 끊김" : linked === "parked" ? "다른 창에서 쓰는 중" : linked !== "on" ? "연결하는 중" : host ? "켜져 있어요" : "꺼져 있어요";

  const ask = view?.ask && view.ask.id !== app.answered ? view.ask : null;
  const listening = hearing && !hearing.sent;
  const busy = !!view?.busy;
  let notice = "";
  if (linked === "refused") notice = "컴퓨터가 이 휴대폰의 연결을 끊었거나 '휴대폰에서 쓰기'를 껐어요. 컴퓨터의 weniv mallo 설정을 확인해 주세요.";
  else if (linked === "parked") notice = "다른 창에서 weniv mallo를 쓰고 있어요. 여기서 쓰려면 화면을 누르세요.";
  else if (linked === "on" && !host) notice = "컴퓨터가 꺼져 있거나 weniv mallo가 꺼져 있어요. 지금 부탁하면 12시간 안에 켜졌을 때 해요.";
  else if (view && !view.ai) notice = "컴퓨터의 weniv mallo에서 쓸 AI를 먼저 연결해 주세요.";
  else if (view?.locked) notice = "컴퓨터 화면이 잠겨 있어요. 마우스와 키보드를 쓰는 일은 하지 못할 수 있어요.";
  $("#notice").textContent = app.problem || notice;
  show($("#notice"), !!(app.problem || notice));

  drawMessages();
  const any = $("#messages").children.length > 0;
  show($("#messages"), any);
  show($("#empty"), !any);
  if (Array.isArray(view?.jobs) && view.jobs.length) drawJobs(view.jobs.map(String));
  drawAsk(ask);
  const step = hearing?.sent ? "말을 글로 바꾸고 있어요" : view?.step || (busy ? "하고 있어요" : "");
  show($("#step"), !ask && !!step);
  $("#step-text").textContent = step;
  show($("#stop"), busy);
  show($("#composer"), !ask);
  $("#send").disabled = busy || !!hearing?.sent || linked === "refused" || linked === "parked";
  $("#mic").disabled = !listening && (busy || !!hearing || !online || !view?.ai);
  $("#mic").classList.toggle("on", !!listening);
  $("#mic").setAttribute("aria-label", listening ? "그만 듣기" : "말하기");
  show($("#level"), !!listening);
  input.placeholder = listening ? "듣고 있어요. 다 말하고 보내기를 누르세요" : "부탁할 일을 적으세요";
  // 듣는 동안 알아들은 글을 적어 두던 글 뒤에 보여 준다. 끝나도 그대로 두어 고치거나 보낼 수 있게 한다
  if (hearing) {
    if (draft === null) draft = input.value.trim();
    input.readOnly = true;
    input.value = [draft, hearing.text].filter(Boolean).join(" ");
    input.scrollTop = input.scrollHeight;
    grow();
  } else if (draft !== null) {
    input.readOnly = false;
    draft = null;
    grow();
  }
  $("#menu-new").disabled = !online || busy;
};

// ── 말하기 ──
const listen = async () => {
  const here = app;
  const id = b64(random(9));
  const own = { id, text: "", sent: false, go: false };
  here.hearing = own;
  here.problem = "";
  draw();
  const drop = () => {
    if (here.hearing === own) here.hearing = null;
    draw();
  };
  send({ t: "v0", v: id }).catch(() => globalThis.voice.cancel());
  try {
    await globalThis.voice.start({
      onLevel: (value) => { $("#level span").style.transform = `scaleX(${value})`; },
      onPart: (bytes) => send({ t: "v", v: id }, { bytes }).catch(() => {}),
      onEnd: (heard, quietly) => {
        if (!heard) {
          if (quietly) here.problem = "말소리가 들리지 않았어요. 마이크를 누르고 다시 말해 주세요.";
          send({ t: "vx", v: id }).catch(() => {});
          drop();
          return;
        }
        send({ t: "v1", v: id, hold: true })
          .then(() => {
            own.sent = true;
            setTimeout(drop, 30_000);
            draw();
          })
          .catch(() => {
            here.problem = "소리를 보내지 못했어요. 다시 말해 주세요.";
            drop();
          });
      },
    });
  } catch (error) {
    here.problem = error.name === "NotAllowedError" ? "마이크를 쓸 수 없어요. 브라우저 설정에서 이 사이트의 마이크를 허용해 주세요." : "마이크를 켜지 못했어요. 글로 적어 주세요.";
    send({ t: "vx", v: id }).catch(() => {});
    drop();
  }
};

// ── 홈 화면에 추가 ──
let installer = null;
/** 열면서 첫 단추에 테두리가 생기지 않게, 초점은 창에 둔다 */
const openSheet = (sheet) => {
  if (!sheet.open) sheet.showModal();
  sheet.focus();
};
const guideInstall = () => {
  show($("#install-now"), !!installer);
  show($("#install-ios"), !installer && IOS);
  show($("#install-ios-note"), !installer && IOS);
  show($("#install-other"), !installer && !IOS);
  // iPhone의 홈 화면 앱은 브라우저와 저장하는 곳이 달라 열쇠를 주소의 # 뒤로 건넨다 (서버로 가지 않는다)
  if (IOS && !STANDALONE && app) history.replaceState(null, "", `/#d=${b64(new TextEncoder().encode(JSON.stringify({ room: app.own.room, id: app.own.id, key: app.own.key, host: app.own.host })))}`);
  openSheet($("#install"));
};
addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installer = event;
  if ($("#install").open) guideInstall();
});
addEventListener("appinstalled", () => $("#install").close());
$("#install").addEventListener("close", () => history.replaceState(null, "", "/"));
$("#install-now").addEventListener("click", async () => {
  const event = installer;
  installer = null;
  await event?.prompt();
  $("#install").close();
});
$("#install-close").addEventListener("click", () => $("#install").close());

// ── 누르기 ──
$("#paste").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = /#([pd]=[\w-]+)/.exec($("#paste-input").value)?.[1];
  $("#paste-input").value = "";
  if (!value) return intro("연결 주소가 아니에요. 컴퓨터에서 '연결 주소 복사'를 누른 뒤 붙여 넣어 주세요.");
  location.hash = value;
  start();
});
$("#composer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (app.hearing && !app.hearing.sent) {
    app.hearing.go = true;
    globalThis.voice.stop();
    return;
  }
  const text = input.value.trim();
  if (!text || $("#send").disabled) return;
  input.value = "";
  app.problem = "";
  grow();
  request(text);
  $("#messages").scrollTop = $("#messages").scrollHeight;
});
input.addEventListener("input", grow);
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("#composer").requestSubmit();
  }
});
// 듣는 동안 입력 칸을 누르면 듣기를 멈추고, 알아들은 글을 고칠 수 있게 둔다
input.addEventListener("pointerdown", () => {
  if (!app?.hearing || app.hearing.sent) return;
  globalThis.voice.cancel();
});
$("#mic").addEventListener("click", () => (app.hearing ? globalThis.voice.stop() : listen()));
$("#stop").addEventListener("click", () => send({ t: "stop" }).catch(() => {}));
const answer = (ok) => {
  const id = app.view?.ask?.id;
  if (!id) return;
  app.answered = id;
  draw();
  send({ t: "ans", id, ok }).catch(() => {
    app.answered = 0;
    app.problem = "답을 보내지 못했어요. 다시 눌러 주세요.";
    draw();
  });
};
$("#ask-rows").addEventListener("scroll", drawMore);
$("#ask-more").addEventListener("click", () => $("#ask-rows").scrollBy({ top: $("#ask-rows").clientHeight - 24, behavior: "smooth" }));
$("#ask-yes").addEventListener("click", () => answer(true));
$("#ask-no").addEventListener("click", () => answer(false));
$("#open-menu").addEventListener("click", () => {
  show($("#menu-install"), !STANDALONE);
  $("#menu-leave").textContent = "이 휴대폰의 연결 끊기";
  openSheet($("#menu"));
});
$("#menu-close").addEventListener("click", () => $("#menu").close());
$("#menu-new").addEventListener("click", () => {
  send({ t: "fresh" }).catch(() => {});
  $("#menu").close();
});
$("#menu-install").addEventListener("click", () => {
  $("#menu").close();
  guideInstall();
});
$("#menu-leave").addEventListener("click", (event) => {
  // 잘못 누르지 않게 한 번 더 묻는다
  if (event.target.textContent !== "정말 끊을까요? 다시 쓰려면 QR이 필요해요") {
    event.target.textContent = "정말 끊을까요? 다시 쓰려면 QR이 필요해요";
    return;
  }
  $("#menu").close();
  leave();
});
for (const sheet of document.querySelectorAll("dialog")) sheet.addEventListener("click", (event) => event.target === sheet && sheet.close());
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-example]");
  if (!button) return;
  input.value = button.textContent;
  grow();
  input.focus();
});

// 휴대폰은 화면이 꺼지면 줄을 끊는다. 다시 보면 바로 잇는다
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    globalThis.voice.cancel();
  } else if (app?.linked === "parked") takeOver();
  else if (app && (app.linked !== "on" || Date.now() - hiddenAt > 5000)) app.link?.again();
});
addEventListener("online", () => app?.link?.again());

const start = () => {
  const [, kind, value] = /^#([pd])=([\w-]+)$/.exec(location.hash) || [];
  if (kind && INSIDE) return intro("메신저 안에서는 연결이 남지 않아요. 오른쪽 위(또는 아래)의 메뉴에서 '다른 브라우저로 열기'를 눌러 주세요.");
  if (kind === "p" && value.length === 65) {
    app?.link?.stop();
    app = null;
    return pair(value);
  }
  if (kind === "d") {
    try {
      const given = JSON.parse(new TextDecoder().decode(unb64(value)));
      if (!load() && given.room && given.key) save({ ...given, sent: 0, skew: 0, pending: [] });
    } catch {
      // 읽을 수 없는 주소다
    }
    history.replaceState(null, "", "/");
  }
  const own = load();
  return own ? open(own) : intro();
};

// iPhone은 매니페스트가 없어야 홈 화면 앱이 지금 주소(# 뒤의 열쇠까지)로 열린다
if (!IOS) document.head.append(Object.assign(document.createElement("link"), { rel: "manifest", href: "/manifest.webmanifest" }));
const worker = "/sw.js";
navigator.serviceWorker?.register(globalThis.trustedTypes ? trustedTypes.createPolicy("mallo", { createScriptURL: (url) => (url === worker ? url : "") }).createScriptURL(worker) : worker).catch(() => {});
addEventListener("hashchange", () => /^#p=/.test(location.hash) && start());
start();
