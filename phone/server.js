// 중계 서버: 휴대폰과 컴퓨터 사이에서 잠긴 봉투를 건네준다. 남의 꾸러미 없이 Node.js만으로 돈다.
//
// 서버가 아는 것: 방 번호의 지문, 출입증의 지문, 봉투의 크기와 오간 때, 접속 주소. 봉투를 여는 열쇠는 없다.
// 파일에 적는 것: 방과 기기의 지문, 마지막으로 쓴 때.
// 잠깐 들고 있는 것: 컴퓨터가 꺼져 있을 때 온 잠긴 봉투. 메모리에만 두고 파일에는 적지 않는다 (받으면 지우고, 받지 않아도 12시간 뒤 지운다. 서버를 다시 켜면 사라진다).
// 남기지 않는 것: 오간 봉투, 방 번호, 접속 기록(이 프로그램은 적지 않는다. 앞단 웹 서버의 기록은 README에 적었다).
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const LIMITS = {
  body: 256 * 1024, // 봉투 하나
  peers: 6, // 방 하나의 기기 (연결하는 중인 자리 포함)
  kept: 20, // 컴퓨터가 꺼져 있을 때 맡아 두는 봉투
  keptBytes: 128 * 1024, // 방 하나 (휴대폰에서 적는 부탁은 한 번에 4000자까지)
  keptTotal: 64 * 1024 * 1024, // 모든 방을 더해
  keptFor: 12 * 3600_000,
  pairFor: 10 * 60_000,
  idleRoom: 90 * 86_400_000, // 오래 쓰지 않은 방은 지운다 (컴퓨터가 다시 이으면 새로 생긴다)
  loneRoom: 86_400_000, // 이은 휴대폰이 없는 방
  emptyRoom: 3600_000, // 만들기만 하고 한 번도 잇지 않은 방
  rooms: 50_000,
  newRooms: { rate: 3 / 3600, burst: 30 }, // 접속 주소마다 새로 만들 수 있는 방. 한 곳에서 자리를 다 채우지 못하게 한다
  streamsPerPeer: 3,
  streamsPerIp: 60,
  flow: { rate: 300 * 1024, burst: 2 * 1024 * 1024 }, // 방마다 초당 보낼 수 있는 양
  calls: { rate: 30, burst: 300 }, // 접속 주소마다 초당 부를 수 있는 횟수
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const SAFE = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types mallo",
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "permissions-policy": "microphone=(self), camera=(), geolocation=()",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};
const ID = /^[\w-]{22}$/; // 16바이트
const KEY = /^[\w-]{43}$/; // 32바이트

const sha = (value) => crypto.createHash("sha256").update(value).digest("base64url");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const fail = (status, message) => Object.assign(new Error(message), { status });

/** 접속 주소. IPv6은 한 집이 여러 주소를 쓰므로 앞의 절반(/64)으로 묶는다 */
const groupOf = (address) => {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!ip.includes(":")) return ip;
  const [front, back] = ip.split("::").map((half) => half.split(":").filter(Boolean));
  const all = back ? [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back] : front;
  return all.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "").toLowerCase()).join(":");
};

/** 물통: 초당 rate만큼 차고, burst까지 모인다 */
const createBuckets = ({ rate, burst }, now) => {
  const all = new Map();
  return {
    take(name, amount) {
      const at = now();
      const own = all.get(name) || { left: burst, at };
      own.left = Math.min(burst, own.left + ((at - own.at) / 1000) * rate);
      own.at = at;
      all.set(name, own);
      if (own.left < amount) return false;
      own.left -= amount;
      return true;
    },
    sweep() {
      for (const [name, own] of all) if (((now() - own.at) / 1000) * rate > burst) all.delete(name);
    },
  };
};

const createRelay = ({ dataDir, publicDir = path.join(__dirname, "public"), limits = {}, now = Date.now, log = console.log }) => {
  const max = { ...LIMITS, ...limits };
  const folder = path.join(dataDir, "rooms");
  fs.mkdirSync(folder, { recursive: true });
  const rooms = new Map();
  const dirty = new Set();
  const flow = createBuckets(max.flow, now);
  const calls = createBuckets(max.calls, now);
  const births = createBuckets(max.newRooms, now);
  const ipStreams = new Map();
  let keptTotal = 0;

  // ── 파일 ──
  const fileOf = (name) => path.join(folder, `${name}.json`);
  const save = (name) => {
    const room = rooms.get(name);
    if (!room) return fs.rmSync(fileOf(name), { force: true });
    const temp = `${fileOf(name)}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ token: room.token, peers: [...room.peers], used: room.used, met: room.met }), { mode: 0o600 });
    fs.renameSync(temp, fileOf(name));
  };
  const flush = () => {
    for (const name of dirty) {
      try {
        save(name);
      } catch (error) {
        log(`방을 적지 못했어요: ${error.code}`);
      }
    }
    dirty.clear();
  };
  for (const file of fs.readdirSync(folder)) {
    if (!file.endsWith(".json")) {
      fs.rmSync(path.join(folder, file), { force: true }); // 적다 만 것
      continue;
    }
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(folder, file), "utf8"));
      rooms.set(file.slice(0, -5), { token: saved.token, peers: new Map(saved.peers), kept: [], used: saved.used, met: saved.met, streams: new Map() });
      if (saved.kept) dirty.add(file.slice(0, -5)); // 옛 판이 적어 둔 봉투를 파일에서 지운다
    } catch {
      fs.rmSync(path.join(folder, file), { force: true });
    }
  }

  // ── 줄 ──
  const write = (res, event) => {
    // 받지 못하고 쌓이기만 하는 줄은 끊는다. 다시 이으면 된다
    if (res.writableLength > 1024 * 1024) return res.destroy();
    return res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const tell = (room, peer, event) => {
    const list = room.streams.get(peer);
    if (!list?.size) return false;
    for (const res of list) write(res, event);
    return true;
  };
  const online = (room) => [...room.peers.keys()].filter((id) => room.streams.get(id)?.size);
  const close = (room, peer) => {
    for (const res of room.streams.get(peer) || []) res.end();
  };
  const sizeOf = (kept) => kept.reduce((sum, item) => sum + item.d.length, 0);
  const keep = (room, kept) => {
    keptTotal += sizeOf(kept) - sizeOf(room.kept);
    room.kept = kept;
  };
  const removePeer = (room, id) => {
    room.peers.delete(id);
    keep(room, room.kept.filter((item) => item.from !== id));
    close(room, id);
  };
  const sweep = () => {
    for (const [name, room] of rooms) {
      const before = room.peers.size;
      keep(room, room.kept.filter((item) => now() - item.at < max.keptFor));
      for (const [id, peer] of room.peers) if (peer.until && peer.until < now()) removePeer(room, id);
      if (room.streams.get("host")?.size) room.used = now();
      else if (now() - room.used > (!room.met ? max.emptyRoom : room.peers.size ? max.idleRoom : max.loneRoom)) {
        for (const id of room.peers.keys()) close(room, id);
        keep(room, []);
        rooms.delete(name);
        dirty.add(name);
        continue;
      }
      if (before !== room.peers.size) dirty.add(name);
    }
    for (const bucket of [flow, calls, births]) bucket.sweep();
    flush();
  };
  const beat = () => {
    for (const room of rooms.values()) for (const list of room.streams.values()) for (const res of list) res.write(": \n\n");
  };

  // ── 부탁 ──
  const readBody = (req) =>
    new Promise((resolve, reject) => {
      const parts = [];
      let size = 0;
      req.on("data", (part) => {
        size += part.length;
        if (size > max.body + 4096) {
          reject(fail(413, "너무 커요."));
          req.destroy();
        } else parts.push(part);
      });
      req.on("end", () => {
        try {
          const body = size ? JSON.parse(Buffer.concat(parts)) : {};
          if (body && typeof body === "object") return resolve(body);
        } catch {
          // 아래에서 알린다
        }
        reject(fail(400, "읽을 수 없어요."));
      });
      req.on("error", reject);
    });

  const whoIs = (req) => {
    const id = String(req.headers["x-mallo-room"] || "");
    const peer = String(req.headers["x-mallo-peer"] || "");
    const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization || "")?.[1];
    if (!ID.test(id) || !token || !(peer === "host" || ID.test(peer))) throw fail(401, "연결할 수 없어요.");
    const name = sha(id);
    return { name, peer, tokenHash: sha(token), room: rooms.get(name) };
  };
  const enter = (req) => {
    const who = whoIs(req);
    const known = who.peer === "host" ? who.room?.token : who.room?.peers.get(who.peer)?.hash;
    if (!known || !same(known, who.tokenHash)) throw fail(401, "연결할 수 없어요.");
    return who;
  };
  const only = (who, side) => {
    if ((who.peer === "host") !== (side === "host")) throw fail(403, "할 수 없는 일이에요.");
  };

  const routes = {
    /** 컴퓨터가 방을 열고 기기 목록을 알린다. 목록에서 빠진 기기는 바로 끊는다 */
    async "PUT room"(req, ip) {
      const who = whoIs(req);
      only(who, "host");
      const body = await readBody(req);
      let room = rooms.get(who.name);
      if (room && !same(room.token, who.tokenHash)) throw fail(401, "연결할 수 없어요.");
      const peers = Array.isArray(body.peers) ? body.peers : [];
      if (peers.length > max.peers || !peers.every((peer) => ID.test(peer?.id) && KEY.test(peer?.hash))) throw fail(400, "읽을 수 없어요.");
      if (!room) {
        if (rooms.size >= max.rooms || !births.take(ip, 1)) throw fail(429, "잠시 뒤에 다시 해 주세요.");
        room = { token: who.tokenHash, peers: new Map(), kept: [], used: now(), streams: new Map() };
        rooms.set(who.name, room);
      }
      for (const id of [...room.peers.keys()]) if (!peers.some((peer) => peer.id === id)) removePeer(room, id);
      for (const { id, hash, until } of peers) room.peers.set(id, until ? { hash, until: Math.min(Number(until) || 0, now() + max.pairFor) } : { hash });
      room.used = now();
      dirty.add(who.name);
      return {};
    },
    async "DELETE room"(req) {
      const who = enter(req);
      only(who, "host");
      for (const id of [...who.room.streams.keys()]) close(who.room, id);
      keep(who.room, []);
      rooms.delete(who.name);
      dirty.add(who.name);
      return {};
    },
    /** 맡기는 부탁에는 기기가 번호(id)를 붙인다. 같은 번호로 다시 맡기면 앞의 것을 바꾼다 */
    async "POST send"(req) {
      const who = enter(req);
      const body = await readBody(req);
      if (typeof body.d !== "string" || !body.d || body.d.length > max.body) throw fail(400, "읽을 수 없어요.");
      if (!flow.take(who.name, body.d.length)) throw fail(429, "너무 많이 보냈어요. 잠시 뒤에 다시 해 주세요.");
      const { room } = who;
      if (who.peer === "host") {
        if (!room.peers.has(body.to)) throw fail(404, "없는 기기예요.");
        return { live: tell(room, body.to, { e: "msg", d: body.d }) };
      }
      // 기기가 보내는 것은 컴퓨터로만 간다. keep은 컴퓨터가 받았다고 할 때까지 맡아 둔다
      const item = { id: ID.test(body.id) ? body.id : crypto.randomBytes(16).toString("base64url"), from: who.peer, d: body.d, at: now() };
      if (body.keep === true) {
        const others = room.kept.filter((kept) => kept.id !== item.id);
        if (others.length !== room.kept.length && room.kept.some((kept) => kept.id === item.id && kept.from !== who.peer)) throw fail(400, "읽을 수 없어요.");
        const mine = others.filter((kept) => kept.from === who.peer);
        if (mine.length >= max.kept || sizeOf(others) + body.d.length > max.keptBytes || keptTotal + body.d.length > max.keptTotal) throw fail(429, "맡아 둔 부탁이 너무 많아요.");
        keep(room, [...others, item]);
      }
      return { id: item.id, live: tell(room, "host", { e: "msg", id: body.keep === true ? item.id : undefined, from: who.peer, d: body.d }) };
    },
    /** 컴퓨터가 받았다고 하면 지운다 */
    async "POST ack"(req) {
      const who = enter(req);
      only(who, "host");
      const { ids } = await readBody(req);
      if (Array.isArray(ids)) keep(who.room, who.room.kept.filter((item) => !ids.includes(item.id)));
      return {};
    },
    /** 기기가 맡긴 부탁을 거둔다 */
    async "POST drop"(req) {
      const who = enter(req);
      only(who, "phone");
      const { id } = await readBody(req);
      const before = who.room.kept.length;
      keep(who.room, who.room.kept.filter((item) => item.id !== id || item.from !== who.peer));
      return { dropped: who.room.kept.length < before };
    },
  };

  const stream = (req, res, ip) => {
    const who = enter(req);
    const { room, peer } = who;
    if ((ipStreams.get(ip) || 0) >= max.streamsPerIp) throw fail(429, "연결이 너무 많아요.");
    ipStreams.set(ip, (ipStreams.get(ip) || 0) + 1);
    const list = room.streams.get(peer) || new Set();
    room.streams.set(peer, list);
    // 컴퓨터는 한 줄만. 새 줄이 오면 앞의 줄은 끊긴 것으로 본다
    while (list.size >= (peer === "host" ? 1 : max.streamsPerPeer)) {
      const [oldest] = list;
      list.delete(oldest);
      oldest.end();
    }
    list.add(res);
    res.writeHead(200, { ...SAFE, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" });
    const { socket } = res;
    socket?.setNoDelay(true);
    if (peer === "host") {
      room.used = now();
      if (!room.met) {
        room.met = true;
        dirty.add(who.name);
      }
      write(res, { e: "hello", peers: online(room) });
      for (const item of room.kept) write(res, { e: "msg", id: item.id, from: item.from, d: item.d });
      for (const id of room.peers.keys()) tell(room, id, { e: "host", on: true });
    } else {
      write(res, { e: "hello", host: !!room.streams.get("host")?.size });
      tell(room, "host", { e: "peers", peers: online(room) });
    }
    res.on("close", () => {
      const left = ipStreams.get(ip) - 1;
      if (left) ipStreams.set(ip, left);
      else ipStreams.delete(ip);
      list.delete(res);
      if (list.size) return;
      if (peer === "host") for (const id of room.peers.keys()) tell(room, id, { e: "host", on: false });
      else tell(room, "host", { e: "peers", peers: online(room) });
    });
  };

  // ── 휴대폰 화면 파일 ──
  const pages = new Map();
  const load = (dir, prefix) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.isDirectory()) load(path.join(dir, item.name), `${prefix}${item.name}/`);
      else {
        const body = fs.readFileSync(path.join(dir, item.name));
        pages.set(prefix + item.name, { body, type: TYPES[path.extname(item.name)] || "application/octet-stream", tag: `"${sha(body)}"` });
      }
    }
  };
  if (fs.existsSync(publicDir)) load(publicDir, "/");
  const page = (req, res, pathname) => {
    const found = pages.get(pathname === "/" ? "/index.html" : pathname);
    if (!found) throw fail(404, "없는 주소예요.");
    const headers = { ...SAFE, "content-type": found.type, "cache-control": "no-cache", etag: found.tag };
    if (req.headers["if-none-match"] === found.tag) return res.writeHead(304, headers).end();
    res.writeHead(200, { ...headers, "content-length": found.body.length });
    res.end(req.method === "HEAD" ? undefined : found.body);
  };

  const server = http.createServer(async (req, res) => {
    res.on("error", () => {});
    try {
      const { pathname } = new URL(req.url, "http://relay");
      // 앞단(Traefik)이 맨 뒤에 적은 주소가 실제 접속 주소다
      const ip = groupOf(String(req.headers["x-forwarded-for"] || "").split(",").pop().trim() || String(req.socket.remoteAddress));
      if (pathname === "/healthz") return res.writeHead(200).end("ok");
      if (!calls.take(ip, 1)) throw fail(429, "잠시 뒤에 다시 해 주세요.");
      if (pathname === "/v1/stream" && req.method === "GET") return stream(req, res, ip);
      if (pathname.startsWith("/v1/")) {
        const route = Object.hasOwn(routes, `${req.method} ${pathname.slice(4)}`) && routes[`${req.method} ${pathname.slice(4)}`];
        if (!route) throw fail(404, "없는 주소예요.");
        const answer = await route(req, ip);
        res.writeHead(200, { ...SAFE, "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify(answer));
      }
      if (req.method !== "GET" && req.method !== "HEAD") throw fail(405, "할 수 없는 일이에요.");
      return page(req, res, pathname);
    } catch (error) {
      if (!error.status) log(`문제가 생겼어요: ${error.code || error.name}`);
      if (res.headersSent) return res.end();
      res.writeHead(error.status || 500, { ...SAFE, "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ error: error.status ? error.message : "문제가 생겼어요." }));
    }
  });
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 80_000;
  server.requestTimeout = 60_000;
  server.maxConnections = 10_000;
  sweep();
  const timers = [setInterval(beat, 20_000), setInterval(sweep, 30_000), setInterval(flush, 1000)];
  return {
    server,
    sweep,
    rooms,
    close() {
      timers.forEach(clearInterval);
      flush();
      server.close();
      server.closeAllConnections();
    },
  };
};

if (require.main === module) {
  const relay = createRelay({ dataDir: process.env.DATA_DIR || path.join(__dirname, "data") });
  relay.server.listen(Number(process.env.PORT) || 8080, () => console.log("weniv mallo 중계 서버가 켜졌어요."));
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => { relay.close(); process.exit(0); });
}

module.exports = { createRelay, groupOf, LIMITS };
