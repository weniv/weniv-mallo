// 휴대폰에서 쓰기: 내 휴대폰이 이 컴퓨터의 리모컨이 된다. 켜기 전에는 아무 데도 연결하지 않는다.
//
//   휴대폰 ── 잠긴 봉투 ──▶ 중계 서버(phone/server.js) ── 잠긴 봉투 ──▶ 이 컴퓨터
//
// 봉투를 여는 열쇠는 휴대폰과 이 컴퓨터에만 있다(phone/public/seal.js). 열쇠는 Windows 암호화로 잠가 둔다(store.js).
// 휴대폰이 할 수 있는 일은 이 컴퓨터의 작은 창에서 할 수 있는 일(부탁, 말하기, 멈추기, 물음에 답하기, 새 대화)뿐이다. 설정은 바꾸지 못한다.
const qrcode = require("qrcode-generator");
const { createLink } = require("../../phone/public/link.js");
const { agree, b64, createSeal, derive, hash, newPair, peerOf, random } = require("../../phone/public/seal.js");

const PAIR_FOR = 5 * 60_000;
const FRESH = 2 * 60_000; // 이보다 늦게 온 부탁은 하지 않는다 (누가 붙들고 있다가 나중에 건넸을 수 있다)
const LATER = 12 * 3600_000; // 컴퓨터가 꺼진 줄 알고 맡긴 부탁은 이만큼
const GAP = 400; // 화면을 보내는 사이
const SHOWN = 60; // 휴대폰에 보일 말의 수
const VOICE_LIMIT = 16000 * 2 * 65;
const MAX_DEVICES = 4;

const qrPath = (text) => {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let path = "";
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  return { size, path };
};

/**
 * @param {{
 *   fetch: typeof fetch, origin: string, hostName: string,
 *   load: () => object | null, save: (value: object) => void,
 *   view: () => object,                                     지금 화면 (말·하는 일·물음)
 *   act: { run, stop, answer, fresh },                      휴대폰이 부탁하는 일
 *   hear: (pcm: Buffer, signal: AbortSignal) => Promise<string>, warm: () => void,
 *   onChange: () => void, log: (entry: object) => void, now?: () => number,
 * }} options
 */
const createPhone = ({ fetch, origin, hostName, load, save, view, act, hear, warm = () => {}, onChange, log, now = Date.now }) => {
  const kept = load() || { room: b64(random(16)), token: b64(random(32)), devices: [] };
  const state = { on: false, link: "off", devices: [], pair: null, error: "" };
  const live = new Map(); // 기기마다: { seal, shown, hello, voice, line }
  let link = null;
  let pair = null;
  let online = new Set();
  let timer = null;
  let lastPush = 0;
  let since = 0; // 지금 줄이 이어진 때

  const keep = () => {
    for (const device of kept.devices) {
      const own = live.get(device.id);
      if (own) Object.assign(device, { sent: own.seal.sent, seen: own.seal.seen });
    }
    save(kept);
  };
  const refresh = () => {
    state.devices = kept.devices.map(({ id, name, at }) => ({ id, name, at, online: online.has(id) }));
    state.pair = pair && { step: pair.step, qr: pair.qr, link: pair.link, until: pair.until, code: pair.code, name: pair.name };
    onChange();
  };
  const ownOf = (device) => {
    let own = live.get(device.id);
    if (!own) {
      own = { seal: createSeal({ key: Buffer.from(device.key, "base64url"), room: kept.room, peer: device.id, side: "host", sent: device.sent, seen: device.seen }), shown: new Map(), hello: null, voice: null, line: Promise.resolve() };
      live.set(device.id, own);
    }
    return own;
  };

  // ── 서버에 알리기 ──
  const announce = async (call) => {
    const peers = await Promise.all(kept.devices.map(async ({ id, key }) => ({ id, hash: await hash((await peerOf(Buffer.from(key, "base64url"))).token) })));
    if (pair) peers.push({ id: pair.peer.id, hash: await hash(pair.peer.token), until: pair.until });
    await call("PUT", "room", { peers });
  };
  const connect = () => {
    link = createLink({
      fetch,
      origin,
      room: kept.room,
      peer: "host",
      token: kept.token,
      prepare: announce,
      onEvent,
      onState: (value) => {
        state.link = value;
        if (value === "on") {
          state.error = "";
          since = now();
        }
        else online = new Set();
        refresh();
      },
    });
    link.start();
  };

  // ── 보내기 ──
  const post = (id, seal, body) =>
    seal
      .seal(body)
      .then((data) => link?.send(data, { to: id }))
      .catch((error) => log({ type: "phone-send-failed", status: error.status || 0 }));

  const snapshot = (own, device) => {
    const { messages, voice, ...rest } = view();
    const list = messages.slice(-SHOWN);
    const fresh = [];
    for (const { id, role, text, rid, phone } of list) {
      const short = text.length > 6000 ? `${text.slice(0, 6000)}…` : text;
      if (own.shown.get(id) === short) continue;
      own.shown.set(id, short);
      fresh.push({ id, role, text: short, rid, phone });
    }
    const ids = list.map((message) => message.id);
    for (const id of own.shown.keys()) if (!ids.includes(id)) own.shown.delete(id);
    const body = { t: "view", now: now(), host: hostName, ids, fresh, ...rest, voice: own.voice ? { id: own.voice.id, text: own.voice.text, ready: !!own.voice.ready } : null, got: device.rids || [] };
    if (own.hello) body.hello = own.hello;
    own.hello = null;
    return body;
  };
  const push = () => {
    timer = null;
    lastPush = now();
    for (const device of kept.devices) {
      if (!online.has(device.id)) continue;
      const own = ownOf(device);
      // 앞의 것을 다 보낸 뒤에 다음 것을 (느린 줄에 쌓이지 않게)
      if (own.sending) {
        own.again = true;
        continue;
      }
      own.sending = post(device.id, own.seal, snapshot(own, device)).finally(() => {
        own.sending = null;
        if (own.again) {
          own.again = false;
          changed();
        }
      });
    }
  };
  const changed = () => {
    if (!state.on || timer || !online.size) return;
    timer = setTimeout(push, Math.max(0, GAP - (now() - lastPush)));
  };

  // ── 휴대폰이 말할 때 ──
  const dropVoice = (own) => {
    own.voice?.abort.abort();
    own.voice = null;
  };
  const hearLive = (own) => {
    const { voice } = own;
    if (!voice || voice.busy || voice.done || voice.size - voice.heard < 16000) return;
    voice.busy = true;
    voice.heard = voice.size;
    hear(Buffer.concat(voice.parts), voice.abort.signal)
      .then((text) => {
        if (own.voice !== voice || voice.done || !text) return;
        voice.text = text;
        changed();
      })
      .catch(() => {})
      .finally(() => {
        voice.busy = false;
        hearLive(own);
      });
  };
  /** hold: 부탁하지 않고 다 바꾼 글만 돌려준다 (휴대폰에서 보고 보내기를 누른다). 옛 휴대폰 화면은 hold 없이 보낸다 */
  const endVoice = async (own, device, hold) => {
    const { voice } = own;
    voice.done = true;
    let text = "";
    let problem = "";
    try {
      text = await hear(Buffer.concat(voice.parts), voice.abort.signal);
    } catch (error) {
      problem = error.message;
    }
    if (own.voice !== voice) return;
    if (text && hold) {
      Object.assign(voice, { text, ready: true, parts: [] });
      changed();
      return;
    }
    own.voice = null;
    if (text) act.run({ text, device: device.name });
    else act.tell(problem || "말소리를 알아듣지 못했어요. 다시 말해 주세요.", problem ? "error" : "note");
    changed();
  };

  // ── 받기 ──
  // 서버가 붙들고 있다가 늦게 준 것을 하지 않는다. 꺼진 것을 알고 맡긴 부탁은, 그 뒤에 이 줄이 이어졌을 때만 늦어도 받는다
  const isFresh = ({ at, later }) => {
    const age = now() - Number(at || 0);
    return age > -FRESH && age < (later === true && at < since ? LATER : FRESH);
  };
  const does = {
    hello(device, own, { hello }) {
      own.shown.clear();
      own.hello = String(hello).slice(0, 40);
      online.add(device.id);
    },
    req(device, own, body) {
      const text = String(body.text || "").trim().slice(0, 4000);
      const rid = String(body.rid || "").slice(0, 40);
      // 휴대폰이 다시 보낸 같은 부탁은 한 번만 한다
      if (!text || (device.rids || []).includes(rid)) return;
      device.rids = [...(device.rids || []), rid].slice(-30);
      keep();
      if (isFresh(body)) act.run({ text, rid, device: device.name });
      else act.late({ text, rid });
    },
    ans: (device, own, { id, ok }) => act.answer(id, ok === true),
    stop: () => act.stop(),
    fresh: () => act.fresh(),
    v0(device, own, { v }) {
      dropVoice(own);
      if (view().busy) return;
      own.voice = { id: String(v).slice(0, 40), parts: [], size: 0, heard: 0, text: "", busy: false, done: false, abort: new AbortController() };
      warm();
    },
    v(device, own, { v }, bytes) {
      if (own.voice?.id !== v || own.voice.done) return;
      if (own.voice.size + bytes.length > VOICE_LIMIT) return;
      own.voice.parts.push(Buffer.from(bytes));
      own.voice.size += bytes.length;
      hearLive(own);
    },
    v1(device, own, { v, hold }) {
      if (own.voice?.id === v && !own.voice.done) endVoice(own, device, hold === true);
    },
    vx: (device, own) => dropVoice(own),
    /** 휴대폰에서 연결을 끊었다 */
    bye: (device) => void api.remove(device.id),
  };
  const take = async (device, data) => {
    const own = ownOf(device);
    const opened = await own.seal.open(data);
    if (!opened || !Object.hasOwn(does, opened.body.t)) return;
    const { t } = opened.body;
    // 때가 지난 것은 하지 않는다. 늦게 온 부탁은 req가 알려 준다
    if (!["hello", "req"].includes(t) && !isFresh(opened.body)) return;
    // 본 번호를 먼저 적는다. 앱이 갑자기 꺼져도 같은 것을 두 번 하지 않는다
    if (t !== "v" && t !== "req") keep();
    does[t](device, own, opened.body, opened.bytes);
    changed();
  };
  const onEvent = (event) => {
    if (event.e === "hello" || event.e === "peers") {
      online = new Set(event.peers);
      refresh();
      changed();
      return;
    }
    if (event.e !== "msg") return;
    const device = kept.devices.find((item) => item.id === event.from);
    if (device) {
      const own = ownOf(device);
      own.line = own.line.then(() => take(device, event.d)).catch((error) => log({ type: "phone-error", message: error.message }));
    } else if (pair && event.from === pair.peer.id) {
      const own = pair;
      own.line = own.line.then(() => meet(own, event.d)).catch((error) => log({ type: "phone-error", message: error.message }));
    }
    // 받았으니 서버에서 지운다
    if (event.id) link.call("POST", "ack", { ids: [event.id] }).catch(() => {});
  };

  // ── 연결하기 ──
  const dropPair = () => {
    clearTimeout(pair?.timer);
    pair = null;
  };
  /** 휴대폰이 QR을 읽고 공개 열쇠를 보냈다 */
  const meet = async (own, data) => {
    const opened = await own.seal.open(data);
    if (!opened || opened.body.t !== "pair" || pair !== own || own.step === "done") return;
    if (own.step === "check") {
      // 줄이 끊겼다 이어진 같은 휴대폰에는 같은 답을 준다. 다른 기기면 누가 진짜인지 알 수 없으니 그만둔다
      if (opened.body.open === own.theirs) await post(own.peer.id, own.seal, own.answer);
      else await api.cancelPair("이 QR을 다른 기기나 화면에서도 열었어요. 다시 눌러 새 QR로 연결해 주세요.");
      return;
    }
    const mine = await newPair();
    const { key, code } = await agree({ secret: mine.secret, other: opened.body.open, qr: own.qrSecret, phoneOpen: opened.body.open, hostOpen: mine.open });
    Object.assign(own, { key, code, name: String(opened.body.name || "휴대폰").slice(0, 30), step: "check", theirs: opened.body.open, answer: { t: "open", open: mine.open, host: hostName } });
    await post(own.peer.id, own.seal, own.answer);
    refresh();
  };

  const api = {
    state,
    changed,
    /** 켜고 끄기. 끄면 서버에 맡겨 둔 것까지 모두 지운다 */
    async turn(on) {
      if (on === state.on) return;
      state.on = on;
      state.error = "";
      if (on) connect();
      else {
        dropPair();
        for (const own of live.values()) dropVoice(own);
        online = new Set();
        const old = link;
        link = null;
        await old?.call("DELETE", "room").catch(() => {});
        old?.stop();
        state.link = "off";
        clearTimeout(timer);
        timer = null;
        keep();
      }
      refresh();
    },
    again: () => link?.again(),
    async startPair() {
      if (!state.on) return;
      dropPair();
      state.error = "";
      if (kept.devices.length >= MAX_DEVICES) {
        state.error = `휴대폰은 ${MAX_DEVICES}대까지 연결할 수 있어요. 쓰지 않는 휴대폰의 연결을 끊어 주세요.`;
        refresh();
        return;
      }
      const qrSecret = random(32);
      const key = await derive(qrSecret, new Uint8Array(0), "pair");
      const peer = await peerOf(key);
      const address = `${origin}/#p=${kept.room}${b64(qrSecret)}`;
      const own = { step: "scan", qrSecret, peer, seal: createSeal({ key, room: kept.room, peer: peer.id, side: "host" }), until: now() + PAIR_FOR, qr: qrPath(address), link: address, code: "", name: "", line: Promise.resolve() };
      own.timer = setTimeout(() => pair === own && api.cancelPair("연결 시간이 지났어요. 다시 눌러 주세요."), PAIR_FOR);
      pair = own;
      try {
        await announce(link.call);
      } catch (error) {
        if (pair === own) dropPair();
        state.error = error.status ? error.message : "서버에 연결하지 못했어요. 인터넷을 확인해 주세요.";
      }
      refresh();
    },
    /** 두 화면의 숫자가 같은 것을 보고 사용자가 이 컴퓨터에서 누른다 */
    async acceptPair(code) {
      const own = pair;
      if (own?.step !== "check" || code !== own.code) return;
      own.step = "done";
      const { id } = await peerOf(own.key);
      kept.devices.push({ id, name: own.name, key: Buffer.from(own.key).toString("base64url"), at: now(), sent: 0, seen: 0 });
      keep();
      try {
        // 기기를 먼저 알린 뒤에 됐다고 말해야 휴대폰이 바로 들어올 수 있다
        await announce(link.call);
        await post(own.peer.id, own.seal, { t: "ok" });
        dropPair();
        await announce(link.call);
        log({ type: "phone-paired" });
      } catch (error) {
        dropPair();
        state.error = error.message;
      }
      refresh();
    },
    async cancelPair(reason = "") {
      if (!pair) return;
      dropPair();
      state.error = reason;
      refresh();
      await announce(link.call).catch(() => {});
    },
    async remove(id) {
      kept.devices = kept.devices.filter((device) => device.id !== id);
      const own = live.get(id);
      if (own) dropVoice(own);
      live.delete(id);
      online.delete(id);
      keep();
      refresh();
      log({ type: "phone-removed" });
      if (state.on) await announce(link.call).catch(() => {});
    },
    close() {
      keep();
      dropPair();
      clearTimeout(timer);
      link?.stop();
      link = null;
    },
  };
  refresh();
  return api;
};

module.exports = { createPhone, qrPath, FRESH, LATER, MAX_DEVICES };
