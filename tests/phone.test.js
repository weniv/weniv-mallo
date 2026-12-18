// 휴대폰에서 쓰기: 중계 서버를 이 컴퓨터 안에 진짜로 띄우고, 본체(phone.js)와 휴대폰 흉내를 붙여 본다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPhone, qrPath, FRESH } = require("../desktop/main/phone");
const { createLink } = require("../phone/public/link.js");
const { agree, b64, createSeal, derive, newPair, peerOf, random, unb64 } = require("../phone/public/seal.js");
const { createRelay, groupOf } = require("../phone/server.js");

const NONE = new Uint8Array(0);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, what = "기다리던 일") => {
  for (let count = 0; count < 300; count += 1) {
    const value = await check();
    if (value) return value;
    await sleep(10);
  }
  throw new Error(`${what}이 일어나지 않았다`);
};

const serve = async (t, options = {}) => {
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), "mallo-relay-"));
  const relay = createRelay({ dataDir, log: () => {}, ...options });
  await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
  t.after(() => relay.close());
  return { ...relay, dataDir, origin: `http://127.0.0.1:${relay.server.address().port}` };
};

/** 본체. 밖으로 보낸 글을 모두 모아 둔다 */
const host = (t, origin, options = {}) => {
  const done = [];
  const sent = [];
  let saved = options.saved || null;
  const screen = { messages: [], step: "", busy: false, ask: null, waiting: [], locked: false, ai: "ChatGPT" };
  const phone = createPhone({
    fetch: (url, init) => {
      sent.push(String(init?.body || ""));
      return fetch(url, init);
    },
    origin,
    hostName: "내컴퓨터",
    load: () => saved,
    save: (value) => { saved = structuredClone(value); },
    view: () => screen,
    act: {
      run: (item) => { done.push(["run", item.text]); screen.messages.push({ id: done.length, role: "user", text: item.text, rid: item.rid }); },
      late: (item) => done.push(["late", item.text]),
      tell: (text) => done.push(["tell", text]),
      answer: (id, ok) => done.push(["answer", id, ok]),
      stop: () => done.push(["stop"]),
      fresh: () => done.push(["fresh"]),
    },
    hear: options.hear || (async (pcm) => `소리 ${pcm.length}`),
    onChange: () => {},
    log: () => {},
    now: options.now,
  });
  t.after(() => phone.close());
  return { phone, done, sent, screen, saved: () => saved };
};

/** 휴대폰 흉내: QR의 주소만 보고 연결한다 */
const scan = async (t, origin, address) => {
  const value = new URL(address).hash.slice(3);
  const room = value.slice(0, 22);
  const qr = unb64(value.slice(22));
  const key = await derive(qr, NONE, "pair");
  const peer = await peerOf(key);
  const seal = createSeal({ key, room, peer: peer.id, side: "phone" });
  const mine = await newPair();
  const own = { room, code: "", key: null, ok: false, refused: false };
  let line = Promise.resolve();
  const link = createLink({
    fetch, origin, room, peer: peer.id, token: peer.token,
    onState: (state) => { if (state === "refused") own.refused = true; },
    onEvent: (event) => {
      if (event.e === "hello") seal.seal({ t: "pair", open: mine.open, name: "시험 휴대폰" }).then((data) => link.send(data));
      if (event.e !== "msg") return;
      line = line.then(async () => {
        const { body } = await seal.open(event.d);
        if (body.t === "open") ({ key: own.key, code: own.code } = await agree({ secret: mine.secret, other: body.open, qr, phoneOpen: mine.open, hostOpen: body.open }));
        if (body.t === "ok") own.ok = true;
      });
    },
  });
  t.after(() => link.stop());
  link.start();
  return own;
};
const enter = async (t, origin, { room, key }) => {
  const peer = await peerOf(key);
  const seal = createSeal({ key, room, peer: peer.id, side: "phone" });
  const own = { views: [], events: [], state: "", peer, seal };
  let line = Promise.resolve();
  own.link = createLink({
    fetch, origin, room, peer: peer.id, token: peer.token,
    onState: (state) => { own.state = state; },
    onEvent: (event) => {
      own.events.push(event);
      if (event.e === "msg") line = line.then(async () => { const opened = await seal.open(event.d); if (opened) own.views.push(opened.body); });
    },
  });
  own.say = async (body, { bytes, ...options } = {}) => own.link.send(await seal.seal({ at: Date.now(), ...body }, bytes), options);
  t.after(() => own.link.stop());
  own.link.start();
  await until(() => own.state === "on", "휴대폰 연결");
  return own;
};
const pairUp = async (t, origin, pc) => {
  await pc.phone.turn(true);
  await until(() => pc.phone.state.link === "on", "본체 연결");
  await pc.phone.startPair();
  const scanned = await scan(t, origin, pc.phone.state.pair.link);
  await until(() => pc.phone.state.pair?.step === "check" && scanned.code, "숫자");
  assert.equal(scanned.code, pc.phone.state.pair.code);
  assert.equal(pc.phone.state.pair.name, "시험 휴대폰");
  await pc.phone.acceptPair(scanned.code);
  await until(() => scanned.ok, "연결됨");
  return { scanned, device: await enter(t, origin, scanned) };
};

test("QR로 연결하고, 부탁하고, 화면을 보고, 물음에 답한다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  const { device } = await pairUp(t, relay.origin, pc);
  await device.say({ t: "hello", hello: "안녕" });
  const first = await until(() => device.views.find((view) => view.hello === "안녕"), "첫 화면");
  assert.equal(first.host, "내컴퓨터");
  await device.say({ t: "req", rid: "r1", text: "메일 정리해 줘" }, { keep: true });
  await until(() => pc.done.length, "부탁");
  assert.deepEqual(pc.done[0], ["run", "메일 정리해 줘"]);
  await until(() => device.views.some((view) => view.fresh.some((message) => message.rid === "r1")), "부탁이 화면에");
  pc.screen.ask = { id: 7, title: "보낼까요?", yes: "보내기", careful: false, reason: "", rows: [{ name: "보낼 글", value: "아주 비밀스러운 글" }] };
  pc.phone.changed();
  await until(() => device.views.some((view) => view.ask?.id === 7), "물음");
  await device.say({ t: "ans", id: 7, ok: true });
  await device.say({ t: "stop" });
  await until(() => pc.done.length === 3, "답");
  assert.deepEqual(pc.done.slice(1), [["answer", 7, true], ["stop"]]);
  // 바뀌지 않은 말은 다시 보내지 않는다
  assert.equal(device.views.flatMap((view) => view.fresh).filter((message) => message.rid === "r1").length, 1);
});

test("서버로 나간 것과 서버에 남은 것에 열쇠도 내용도 없다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  const { device, scanned } = await pairUp(t, relay.origin, pc);
  await device.say({ t: "hello", hello: "x" });
  pc.screen.messages.push({ id: 100, role: "ai", text: "계좌번호는 123-456" });
  pc.phone.changed();
  await until(() => device.views.some((view) => view.fresh.some((message) => message.id === 100)), "답");
  await sleep(1200);
  const traces = [...pc.sent, ...fs.readdirSync(path.join(relay.dataDir, "rooms")).map((name) => name + fs.readFileSync(path.join(relay.dataDir, "rooms", name), "utf8")), JSON.stringify([...relay.rooms.entries()].map(([name, room]) => [name, room.token, [...room.peers], room.kept]))].join("\n");
  for (const secret of ["계좌번호", "123-456", "내컴퓨터", "시험 휴대폰", b64(scanned.key), scanned.room, pc.saved().token, device.peer.token]) assert.ok(!traces.includes(secret), secret);
});

test("컴퓨터가 꺼져 있으면 맡아 두었다가 켜지면 한 번만 하고, 서버에서 지운다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  const { device } = await pairUp(t, relay.origin, pc);
  pc.phone.close();
  await until(() => device.events.some((event) => event.e === "host" && !event.on), "꺼짐 알림");
  const sent = await device.say({ t: "req", rid: "a", text: "켜지면 해 줘", later: true }, { keep: true });
  assert.equal(sent.live, false);
  const taken = await device.say({ t: "req", rid: "b", text: "이건 거둘게", later: true }, { keep: true });
  assert.deepEqual(await device.link.call("POST", "drop", { id: taken.id }), { dropped: true });
  await sleep(1200);
  // 맡은 부탁은 잠긴 채로도 파일에 적지 않는다
  const room = [...relay.rooms.values()][0];
  assert.equal(room.kept.length, 1);
  const files = fs.readdirSync(path.join(relay.dataDir, "rooms")).map((name) => fs.readFileSync(path.join(relay.dataDir, "rooms", name), "utf8"));
  assert.deepEqual(files.map((file) => Object.keys(JSON.parse(file)).sort()), [["met", "peers", "token", "used"]]);
  assert.ok(!files.join().includes(room.kept[0].d.slice(0, 24)));
  const back = host(t, relay.origin, { saved: pc.saved() });
  await back.phone.turn(true);
  await until(() => back.done.length, "맡긴 부탁");
  assert.deepEqual(back.done, [["run", "켜지면 해 줘"]]);
  await until(() => room.kept.length === 0, "지우기");
});

test("서버를 다시 켜도 연결은 남고, 옛 판이 적어 둔 봉투는 파일에서 지운다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  await pairUp(t, relay.origin, pc);
  pc.phone.close();
  relay.close();
  const [file] = fs.readdirSync(path.join(relay.dataDir, "rooms")).map((name) => path.join(relay.dataDir, "rooms", name));
  const old = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...old, kept: [{ id: "x", from: old.peers[0][0], d: "잠긴 봉투", at: Date.now() }] }));
  const again = await serve(t, { dataDir: relay.dataDir });
  await until(() => !fs.readFileSync(file, "utf8").includes("잠긴 봉투"), "옛 봉투 지우기");
  const back = host(t, again.origin, { saved: pc.saved() });
  await back.phone.turn(true);
  await until(() => [...again.rooms.values()][0].streams.get("host")?.size, "다시 잇기");
  assert.equal([...again.rooms.values()][0].peers.size, 1);
});

test("되풀이한 봉투와 붙들고 있다가 늦게 준 부탁은 하지 않는다", async (t) => {
  const relay = await serve(t);
  let skew = 0;
  const pc = host(t, relay.origin, { now: () => Date.now() + skew });
  const { device } = await pairUp(t, relay.origin, pc);
  const data = await device.seal.seal({ t: "req", rid: "x", text: "한 번만", at: Date.now() });
  await device.link.send(data);
  await device.link.send(data);
  await device.link.send(data);
  await device.say({ t: "stop" });
  await until(() => pc.done.some(([name]) => name === "stop"), "멈추기");
  assert.deepEqual(pc.done, [["run", "한 번만"], ["stop"]]);
  // 껐다 켜도 본 번호를 기억한다
  pc.phone.close();
  const back = host(t, relay.origin, { saved: pc.saved(), now: () => Date.now() + skew });
  await back.phone.turn(true);
  await until(() => back.phone.state.devices[0].online, "다시 연결");
  await device.link.send(data);
  skew = FRESH + 60_000;
  await device.say({ t: "req", rid: "y", text: "늦은 부탁" });
  await device.say({ t: "ans", id: 1, ok: true });
  await until(() => back.done.length, "늦은 부탁");
  await sleep(100);
  assert.deepEqual(back.done, [["late", "늦은 부탁"]]);
});

test("말소리는 컴퓨터가 글로 바꿔 부탁으로 한다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  const { device } = await pairUp(t, relay.origin, pc);
  await device.say({ t: "hello", hello: "x" });
  await device.say({ t: "v0", v: "s1" });
  for (let part = 0; part < 3; part += 1) await device.say({ t: "v", v: "s1" }, { bytes: new Uint8Array(16000).fill(part) });
  await until(() => device.views.some((view) => view.voice?.text.startsWith("소리")), "알아들은 글");
  await device.say({ t: "v1", v: "s1" });
  await until(() => pc.done.length, "말로 한 부탁");
  assert.deepEqual(pc.done, [["run", "소리 48000"]]);
  // 다 바꾼 글만 달라고 하면(hold) 부탁하지 않고 돌려준다
  await device.say({ t: "v0", v: "s3" });
  await device.say({ t: "v", v: "s3" }, { bytes: new Uint8Array(16000) });
  await device.say({ t: "v1", v: "s3", hold: true });
  await until(() => device.views.some((view) => view.voice?.id === "s3" && view.voice.ready && view.voice.text === "소리 16000"), "다 바꾼 글");
  assert.equal(pc.done.length, 1);
  await device.say({ t: "vx", v: "s3" });
  // 그만둔 말은 하지 않는다
  await device.say({ t: "v0", v: "s2" });
  await device.say({ t: "v", v: "s2" }, { bytes: new Uint8Array(16000) });
  await device.say({ t: "vx", v: "s2" });
  await device.say({ t: "v1", v: "s2" });
  await device.say({ t: "stop" });
  await until(() => pc.done.length === 2, "멈추기");
  assert.deepEqual(pc.done[1], ["stop"]);
});

test("같은 QR을 두 기기가 열면 둘 다 연결하지 않고, 본 숫자와 다르면 받지 않는다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  await pc.phone.turn(true);
  await until(() => pc.phone.state.link === "on", "본체 연결");
  await pc.phone.startPair();
  const address = pc.phone.state.pair.link;
  const mine = await scan(t, relay.origin, address);
  await until(() => mine.code, "숫자");
  await pc.phone.acceptPair(mine.code === "0000" ? "0001" : "0000");
  await pc.phone.acceptPair();
  assert.equal(pc.phone.state.devices.length, 0);
  // QR을 몰래 찍은 사람
  const thief = await scan(t, relay.origin, address);
  await until(() => !pc.phone.state.pair, "그만두기");
  await pc.phone.acceptPair(mine.code);
  assert.match(pc.phone.state.error, /다른 기기/);
  assert.equal(pc.phone.state.devices.length, 0);
  assert.equal(thief.ok || mine.ok, false);
});

test("같은 부탁을 다시 보내도 한 번만 하고, 맡긴 것은 하나로 남는다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  const { device } = await pairUp(t, relay.origin, pc);
  const rid = b64(random(16));
  for (let count = 0; count < 3; count += 1) await device.say({ t: "req", rid, text: "한 번만" }, { keep: true, id: rid });
  await device.say({ t: "hello", hello: "x" });
  await until(() => device.views.some((view) => view.got?.includes(rid)), "받았다는 표시");
  assert.deepEqual(pc.done, [["run", "한 번만"]]);
  pc.phone.close();
  await until(() => device.events.some((event) => event.e === "host" && !event.on), "꺼짐");
  const other = b64(random(16));
  for (let count = 0; count < 3; count += 1) await device.say({ t: "req", rid: other, text: "나중에", later: true }, { keep: true, id: other });
  const [room] = relay.rooms.values();
  assert.equal(room.kept.length, 1);
  assert.deepEqual(await device.link.call("POST", "drop", { id: other }), { dropped: true });
});

test("서버가 붙들고 있다가 늦게 준 말소리와, 켜져 있는데 꺼졌다고 하고 붙든 부탁은 하지 않는다", async (t) => {
  const relay = await serve(t);
  let skew = 0;
  const pc = host(t, relay.origin, { now: () => Date.now() + skew });
  const { device } = await pairUp(t, relay.origin, pc);
  await device.say({ t: "v0", v: "s" });
  await device.say({ t: "v", v: "s" }, { bytes: new Uint8Array(32000) });
  const held = [await device.seal.seal({ t: "v1", v: "s", at: Date.now() }), await device.seal.seal({ t: "req", rid: "h", text: "붙든 부탁", later: true, at: Date.now() + 5 })];
  await sleep(50);
  skew = FRESH + 60_000;
  for (const data of held) await device.link.send(data);
  await until(() => pc.done.length, "늦은 부탁");
  await sleep(100);
  assert.deepEqual(pc.done, [["late", "붙든 부탁"]]);
});

test("IPv6은 앞의 절반으로 묶고, 만들기만 한 방은 한 시간 뒤 지운다", async (t) => {
  assert.equal(groupOf("2001:db8:1:2:3:4:5:6"), groupOf("2001:0DB8:1:2::9"));
  assert.notEqual(groupOf("2001:db8:1:2::1"), groupOf("2001:db8:1:3::1"));
  assert.equal(groupOf("::ffff:10.0.0.1"), "10.0.0.1");
  assert.equal(groupOf("::1"), "0:0:0:0");
  let skew = 0;
  const relay = await serve(t, { now: () => Date.now() + skew });
  const response = await fetch(`${relay.origin}/v1/room`, { method: "PUT", headers: { authorization: `Bearer ${b64(random(32))}`, "x-mallo-room": b64(random(16)), "x-mallo-peer": "host" }, body: '{"peers":[]}' });
  assert.equal(response.status, 200);
  skew = 3700_000;
  relay.sweep();
  assert.equal(relay.rooms.size, 0);
});

test("연결을 끊은 휴대폰은 바로 나가고 다시 들어오지 못한다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  const { device, scanned } = await pairUp(t, relay.origin, pc);
  await pc.phone.remove(pc.phone.state.devices[0].id);
  await until(() => device.state !== "on", "끊김");
  await assert.rejects(() => device.say({ t: "req", text: "몰래" }), { status: 401 });
  // 다 쓴 QR도 다시 쓸 수 없다
  const address = `${relay.origin}/#p=${scanned.room}${b64(random(32))}`;
  const again = await scan(t, relay.origin, address);
  await until(() => again.refused, "거절");
  assert.deepEqual(pc.done, []);
  // 휴대폰이 먼저 끊을 수도 있다
  const other = await pairUp(t, relay.origin, { ...pc, phone: pc.phone });
  await other.device.say({ t: "bye" });
  await until(() => pc.phone.state.devices.length === 0, "휴대폰이 끊음");
});

test("끄면 서버에서 방을 지운다", async (t) => {
  const relay = await serve(t);
  const pc = host(t, relay.origin);
  await pairUp(t, relay.origin, pc);
  assert.equal(relay.rooms.size, 1);
  await pc.phone.turn(false);
  assert.equal(relay.rooms.size, 0);
  assert.equal(pc.phone.state.link, "off");
  // 다시 켜면 앞에 연결한 휴대폰을 그대로 쓴다
  await pc.phone.turn(true);
  await until(() => relay.rooms.size === 1 && pc.phone.state.devices[0].online !== undefined, "다시 켬");
  assert.equal(pc.phone.state.devices.length, 1);
});

test("봉투를 고치거나 다른 곳에 넣으면 열리지 않는다", async () => {
  const key = random(32);
  const room = b64(random(16));
  const peer = b64(random(16));
  const data = await createSeal({ key, room, peer, side: "phone" }).seal({ t: "stop" });
  const open = (options, value = data) => createSeal({ key, room, peer, side: "host", ...options }).open(value);
  assert.equal((await open({})).body.t, "stop");
  assert.equal(await open({ key: random(32) }), null);
  assert.equal(await open({ room: b64(random(16)) }), null);
  assert.equal(await open({ peer: b64(random(16)) }), null);
  assert.equal(await open({ side: "phone" }), null);
  const [n, iv, locked] = data.split(".");
  assert.equal(await open({}, `${Number(n) + 1}.${iv}.${locked}`), null);
  assert.equal(await open({}, "엉뚱한 글"), null);
});

test("서버는 모르는 사람·남의 일·너무 큰 것·너무 잦은 것을 받지 않는다", async (t) => {
  const relay = await serve(t, { limits: { body: 2000, kept: 2, newRooms: { rate: 2 / 3600, burst: 2 } } });
  const call = (method, where, { room, peer, token, body, ip = "1.1.1.1" }) =>
    fetch(`${relay.origin}/v1/${where}`, { method, headers: { authorization: `Bearer ${token}`, "x-mallo-room": room, "x-mallo-peer": peer, "x-forwarded-for": ip }, body: body && JSON.stringify(body) });
  const { hash } = require("../phone/public/seal.js");
  const room = b64(random(16));
  const token = b64(random(32));
  const phone = { id: b64(random(16)), token: b64(random(32)) };
  const other = { id: b64(random(16)), token: b64(random(32)) };
  const peers = [{ id: phone.id, hash: await hash(phone.token) }, { id: other.id, hash: await hash(other.token) }];
  assert.equal((await call("PUT", "room", { room, peer: "host", token, body: { peers } })).status, 200);
  const statuses = async (list) => Promise.all(list.map(async (item) => (await call(...item)).status));
  assert.deepEqual(
    await statuses([
      ["PUT", "room", { room, peer: "host", token: b64(random(32)), body: { peers: [] } }],
      ["POST", "send", { room, peer: phone.id, token: other.token, body: { d: "x" } }],
      ["POST", "ack", { room, peer: phone.id, token: phone.token, body: { ids: [] } }],
      ["DELETE", "room", { room, peer: phone.id, token: phone.token }],
      ["GET", "stream", { room: b64(random(16)), peer: phone.id, token: phone.token }],
      ["POST", "send", { room, peer: phone.id, token: phone.token, body: { d: "x".repeat(2001) } }],
      ["POST", "nothing", { room, peer: phone.id, token: phone.token }],
      ["POST", "constructor", { room, peer: phone.id, token: phone.token }],
      ["POST", "send", { room, peer: phone.id, token: phone.token, body: 5 }],
    ]),
    [401, 401, 403, 403, 401, 400, 404, 404, 400],
  );
  const mine = { room, peer: phone.id, token: phone.token, body: { d: "x", keep: true } };
  const first = await (await call("POST", "send", mine)).json();
  assert.equal((await call("POST", "send", mine)).status, 200);
  assert.equal((await call("POST", "send", mine)).status, 429);
  // 남이 맡긴 것은 거두지 못한다
  assert.deepEqual(await (await call("POST", "drop", { room, peer: other.id, token: other.token, body: { id: first.id } })).json(), { dropped: false });
  // 한 곳에서 방을 끝없이 만들지 못한다
  const make = (ip) => call("PUT", "room", { room: b64(random(16)), peer: "host", token, body: { peers: [] }, ip });
  assert.deepEqual([(await make("1.1.1.1")).status, (await make("1.1.1.1")).status, (await make("2.2.2.2")).status], [200, 429, 200]);
});

test("오래된 것은 서버가 스스로 지운다", async (t) => {
  let skew = 0;
  const relay = await serve(t, { now: () => Date.now() + skew });
  const pc = host(t, relay.origin);
  const { device } = await pairUp(t, relay.origin, pc);
  pc.phone.close();
  await until(() => device.events.some((event) => event.e === "host" && !event.on), "꺼짐");
  await device.say({ t: "req", text: "나중에", later: true }, { keep: true });
  const [room] = relay.rooms.values();
  assert.equal(room.kept.length, 1);
  skew = 13 * 3600_000;
  relay.sweep();
  assert.equal(room.kept.length, 0);
  assert.equal(relay.rooms.size, 1);
  skew = 100 * 86_400_000;
  relay.sweep();
  assert.equal(relay.rooms.size, 0);
  assert.deepEqual(fs.readdirSync(path.join(relay.dataDir, "rooms")), []);
});

test("휴대폰 화면 파일을 안전한 머리말과 함께 준다", async (t) => {
  const relay = await serve(t);
  const page = await fetch(`${relay.origin}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /default-src 'none'.*connect-src 'self'.*frame-ancestors 'none'/);
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  for (const [, file] of (await page.text()).matchAll(/(?:src|href)="(\/[^"]*)"/g)) assert.equal((await fetch(relay.origin + file)).status, 200, file);
  for (const file of ["/../server.js", "/%2e%2e/server.js", "/data", "/server.js"]) assert.equal((await fetch(relay.origin + file)).status, 404, file);
  for (const file of /SHELL = (\[.*?\]);/.exec(await (await fetch(`${relay.origin}/sw.js`)).text())[1].matchAll(/"([^"]+)"/g)) assert.equal((await fetch(relay.origin + file[1])).status, 200, file[1]);
});

test("QR 그림은 네모 자리만 적는다", () => {
  const { size, path: drawn } = qrPath(`https://mallo.wenivops.co.kr/#p=${"a".repeat(65)}`);
  assert.ok(size >= 37 && size <= 49, String(size));
  assert.match(drawn, /^(M\d+ \d+h1v1h-1z)+$/);
});
