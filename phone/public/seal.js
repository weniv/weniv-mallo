// 봉투: 휴대폰과 컴퓨터만 열 수 있게 잠근다. 같은 파일을 휴대폰 화면(phone/public)과 앱 본체(desktop/main/phone.js)가 함께 쓴다.
//
//   연결할 때: QR의 비밀값(S)은 주소의 # 뒤에 있어 서버로 가지 않는다. S로 잠근 채 서로의 공개 열쇠(ECDH P-256)를 바꾸고,
//             그 결과와 S를 섞어(HKDF-SHA256) 기기 열쇠 K를 만든다. K는 휴대폰과 컴퓨터에만 있다.
//   쓸 때:     K에서 방향마다 다른 열쇠를 뽑아 AES-256-GCM으로 잠근다. 번호(n)가 커지지 않는 봉투는 버린다(되풀이 막기).
//   서버가 아는 것: K에서 뽑은 출입증의 지문(SHA-256)뿐이다. 출입증으로는 봉투를 열 수 없다.
((root) => {
  const { crypto } = root;
  const text = new TextEncoder();
  const plain = new TextDecoder();
  const CURVE = { name: "ECDH", namedCurve: "P-256" };

  const b64 = (bytes) => {
    let out = "";
    for (let at = 0; at < bytes.length; at += 32768) out += String.fromCharCode(...bytes.subarray(at, at + 32768));
    return btoa(out).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const unb64 = (value) => Uint8Array.from(atob(String(value).replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  const random = (size) => crypto.getRandomValues(new Uint8Array(size));

  const derive = async (key, salt, info, size = 32) => {
    const base = await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: text.encode(`mallo1 ${info}`) }, base, size * 8));
  };
  const hash = async (value) => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", text.encode(value))));

  /** 열쇠 하나에서 서버에 보일 이름과 출입증을 뽑는다 */
  const peerOf = async (key) => ({ id: b64(await derive(key, new Uint8Array(0), "id", 16)), token: b64(await derive(key, new Uint8Array(0), "token")) });

  /** 연결할 때 쓰는 한 번짜리 열쇠 짝 */
  const newPair = async () => {
    const pair = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
    return { secret: pair.privateKey, open: b64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))) };
  };
  /** 기기 열쇠 K와, 두 화면에서 맞춰 볼 네 자리 숫자 */
  const agree = async ({ secret, other, qr, phoneOpen, hostOpen }) => {
    const there = await crypto.subtle.importKey("raw", unb64(other), CURVE, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: there }, secret, 256));
    const key = await derive(shared, qr, `device ${phoneOpen} ${hostOpen}`);
    const digits = await derive(key, new Uint8Array(0), "code", 4);
    return { key, code: String(new DataView(digits.buffer).getUint32(0) % 10000).padStart(4, "0") };
  };

  /**
   * @param {{ key: Uint8Array, room: string, peer: string, side: "host" | "phone", sent?: number, seen?: number }} options
   *   sent·seen: 지난번까지 쓴 번호와 본 번호 (앱을 껐다 켜도 되풀이를 막는다)
   */
  const createSeal = ({ key, room, peer, side, sent = 0, seen = 0 }) => {
    const other = side === "host" ? "phone" : "host";
    const keys = {};
    const keyFor = (from) => (keys[from] ||= derive(key, new Uint8Array(0), `from ${from}`).then((raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"])));
    const bound = (from, n) => text.encode(`mallo1|${room}|${peer}|${from}|${n}`);
    const own = {
      sent,
      seen,
      /** @param {object} body @param {Uint8Array} [bytes] 소리처럼 글이 아닌 것 */
      async seal(body, bytes = new Uint8Array(0)) {
        own.sent = Math.max(own.sent + 1, Date.now());
        const n = own.sent;
        const head = text.encode(JSON.stringify(body));
        const data = new Uint8Array(4 + head.length + bytes.length);
        new DataView(data.buffer).setUint32(0, head.length);
        data.set(head, 4);
        data.set(bytes, 4 + head.length);
        const iv = random(12);
        const locked = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bound(side, n) }, await keyFor(side), data);
        return `${n}.${b64(iv)}.${b64(new Uint8Array(locked))}`;
      },
      /** 열리지 않거나 이미 본 번호면 null */
      async open(envelope) {
        const match = /^(\d{1,16})\.([\w-]{16})\.([\w-]+)$/.exec(String(envelope));
        if (!match) return null;
        const n = Number(match[1]);
        if (n <= own.seen) return null;
        let data;
        try {
          data = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(match[2]), additionalData: bound(other, n) }, await keyFor(other), unb64(match[3])));
        } catch {
          return null;
        }
        // 여는 동안 다른 봉투가 앞질렀을 수 있다
        if (n <= own.seen) return null;
        own.seen = n;
        const size = new DataView(data.buffer).getUint32(0);
        return { n, body: JSON.parse(plain.decode(data.subarray(4, 4 + size))), bytes: data.subarray(4 + size) };
      },
    };
    return own;
  };

  const api = { b64, unb64, random, derive, hash, peerOf, newPair, agree, createSeal };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Seal = api;
})(globalThis);
