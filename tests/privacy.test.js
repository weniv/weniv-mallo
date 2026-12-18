// 약속: 밖으로 나가는 곳은 사용자가 고른 AI뿐이다. 휴대폰에서 쓰기를 켰을 때만 잠긴 봉투가 중계 서버를 지나간다. 코드를 읽어 확인한다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createFetch, download, phoneRelay, HOSTS } = require("../desktop/main/net");
const { DEFAULTS } = require("../desktop/main/store");

const ROOT = path.join(__dirname, "..");
const files = (folder) =>
  fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((item) => {
    const name = `${folder}/${item.name}`;
    if (item.isDirectory()) return files(name);
    return /\.(js|html|css)$/.test(name) ? [name] : [];
  });
/** 휴대폰 화면과 본체가 함께 쓰는 파일 */
const SHARED = ["phone/public/seal.js", "phone/public/link.js"];
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("나갈 수 있는 주소는 OpenAI·Anthropic 셋과, 켰을 때만 쓰는 휴대폰 중계 서버뿐이다", () => {
  const { phone, ...ai } = HOSTS;
  assert.deepEqual(Object.values(ai).flatMap((set) => [...set]).sort(), ["api.anthropic.com", "api.openai.com", "auth.openai.com"]);
  assert.deepEqual([...phone], ["mallo.wenivops.co.kr"]);
});

test("휴대폰에서 쓰기는 처음에 꺼져 있고, 꺼져 있으면 중계 서버에 연결하지 않는다", () => {
  assert.equal(DEFAULTS.phone, false);
  const main = read("desktop/main/main.js");
  assert.deepEqual([...main.matchAll(/phone\.turn\(([^)]*)\)/g)].map((match) => match[1]), ["value === true", "true"]);
  assert.match(main, /if \(settings\.get\("phone"\)\) \{\n    void phone\.turn\(true\);/);
});

test("휴대폰 중계 서버는 배포판에서 바꿀 수 없다", () => {
  assert.equal(phoneRelay({ packaged: true, local: "http://127.0.0.1:1" }).origin, "https://mallo.wenivops.co.kr");
  assert.equal(phoneRelay({ packaged: false, local: "http://evil.example" }).origin, "https://mallo.wenivops.co.kr");
  assert.equal(phoneRelay({ packaged: false, local: "http://127.0.0.1:5000" }).origin, "http://127.0.0.1:5000");
});

test("배포판에 본체가 부르는 파일이 모두 들어간다", () => {
  const list = [...read("electron-builder.yml").split("asarUnpack:")[0].matchAll(/^  - ([^"!\s].*)$/gm)].map((match) => match[1]);
  const packed = (file) => list.some((item) => (item.endsWith("/**") ? file.startsWith(item.slice(0, -2)) : file === item));
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(packed(file), file);
    if (!file.endsWith(".js")) return;
    for (const [, name] of read(file).matchAll(/require\("(\.{1,2}\/[^"]+)"\)/g)) {
      const target = path.posix.join(path.posix.dirname(file), name);
      visit([target, `${target}.js`].find((item) => fs.existsSync(path.join(ROOT, item)) && fs.statSync(path.join(ROOT, item)).isFile()));
    }
  };
  visit("desktop/main/main.js");
  visit("desktop/mcp/server.js");
  assert.ok(seen.has("phone/public/seal.js"));
});

test("다른 주소·다른 AI의 주소·http로는 보내지 않는다", async () => {
  let sent = 0;
  const impl = async () => {
    sent += 1;
    return { status: 200 };
  };
  const chatgpt = createFetch("chatgpt", impl);
  for (const url of ["https://example.com", "https://api.anthropic.com/v1/messages", "http://api.openai.com/v1/models", "https://api.openai.com.evil.example/", "https://api.openai.com:8443/"]) await assert.rejects(() => chatgpt(url), /허락하지 않은 주소/, url);
  assert.equal(sent, 0);
  await chatgpt("https://api.openai.com/v1/models");
  assert.equal(sent, 1);
});

test("다른 주소로 넘겨주면 따라가지 않는다", async () => {
  let init;
  await createFetch("claude", async (url, options) => {
    init = options;
    return { status: 200 };
  })("https://api.anthropic.com/v1/models", { redirect: "follow" });
  assert.equal(init.redirect, "error");
});

test("설치 파일은 위니브의 공개 저장소에서만, 아무것도 보내지 않고 받는다", async () => {
  const good = "https://github.com/weniv/wenote-releases/releases/download/wedocs-v1.7.2/a.exe";
  const sent = [];
  const impl = async (url, init) => {
    sent.push([url, init]);
    if (url === good) return { status: 302, headers: new Headers({ location: "https://release-assets.githubusercontent.com/x" }) };
    return { status: 200, headers: new Headers(), body: "파일" };
  };
  assert.equal(await download(good, {}, impl), "파일");
  for (const [, init] of sent) {
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.headers, undefined);
    assert.equal(init.redirect, "manual");
  }
  sent.length = 0;
  for (const url of ["https://github.com/other/repo/releases/download/a.exe", "http://github.com/weniv/wenote-releases/releases/download/a.exe", "https://github.com/weniv/wenote-releases/releases/download/../../../../other/a.exe", "https://example.com/a.exe"]) await assert.rejects(() => download(url, {}, impl), /주소가 아니에요/, url);
  assert.equal(sent.length, 0);
  await assert.rejects(() => download(good, {}, async () => ({ status: 302, headers: new Headers({ location: "https://evil.example/a.exe" }) })), /허락하지 않은 주소/);
});

test("net.js 밖에서는 인터넷 기능을 쓰지 않는다", () => {
  const banned = [/\bglobalThis\.fetch\b/, /require\("(node:)?https"\)/, /require\("(node:)?(dgram|http2|tls)"\)/, /net\.request/, /XMLHttpRequest/, /new WebSocket/, /EventSource/, /sendBeacon/, /autoUpdater/, /crashReporter/, /require\("(axios|undici|node-fetch|electron-updater)"\)/];
  for (const file of [...files("desktop"), ...SHARED]) {
    if (file === "desktop/main/net.js") continue;
    for (const pattern of banned) assert.doesNotMatch(read(file), pattern, `${file} ${pattern}`);
  }
  // fetch는 net.createFetch로 만든 것을 넘겨받아서만 쓴다
  const usesFetch = [...files("desktop"), ...SHARED].filter((file) => /\bfetch\(/.test(read(file)));
  assert.deepEqual(usesFetch.sort(), ["desktop/main/ai/chatgpt.js", "desktop/main/ai/chatgptAuth.js", "desktop/main/ai/local.js", "phone/public/link.js"]);
  for (const file of usesFetch) assert.match(read(file), /\(\{ fetch, /, file);
  // 로컬 AI는 이 컴퓨터 안으로만 보내는 fetch를 넘겨받는다
  assert.match(read("desktop/main/main.js"), /createLocal\(\{ fetch: net\.createLocalFetch\(\) \}\)/);
  // http는 로그인 답을 받는 이 컴퓨터 안 자리(127.0.0.1)에만 쓴다
  const usesHttp = files("desktop").filter((file) => /require\("node:http"\)/.test(read(file)));
  assert.deepEqual(usesHttp, ["desktop/main/ai/chatgptAuth.js"]);
  assert.match(read(usesHttp[0]), /server\.listen\(0, "127\.0\.0\.1"/);
  assert.doesNotMatch(read(usesHttp[0]), /http\.(get|request)/);
});

test("화면은 인터넷에서 아무것도 읽지 않는다", () => {
  for (const file of files("desktop/renderer")) assert.doesNotMatch(read(file), /(src|href)="https?:|url\("?https?:|@import/, file);
  assert.match(read("desktop/renderer/index.html"), /default-src 'none'/);
  assert.match(read("desktop/renderer/index.html"), /connect-src 'none'/);
});

test("휴대폰 화면은 우리 서버 밖에서 아무것도 읽지 않고, 음성을 휴대폰 회사에 맡기지 않는다", () => {
  for (const name of fs.readdirSync(path.join(ROOT, "phone/public")).filter((item) => /\.(js|html|css|webmanifest)$/.test(item))) {
    const text = read(`phone/public/${name}`);
    assert.doesNotMatch(text, /src="https?:|url\("?https?:|@import|importScripts|SpeechRecognition|XMLHttpRequest|sendBeacon|innerHTML|insertAdjacentHTML|eval\(/, name);
  }
  // 남의 꾸러미가 없는 서버
  for (const [, name] of read("phone/server.js").matchAll(/require\("([^"]+)"\)/g)) assert.match(name, /^node:/);
});

test("배포판에 들어가는 남의 패키지는 Anthropic SDK와 그것이 쓰는 것, QR 그리기, PDF 글 읽기뿐이다", () => {
  const lock = JSON.parse(read("package-lock.json"));
  const shipped = Object.entries(lock.packages).filter(([name, info]) => name && !info.dev && !info.devOptional).map(([name]) => name.replace(/^.*node_modules\//, "")).filter((name) => !name.startsWith("@napi-rs/"));
  assert.ok(shipped.includes("@anthropic-ai/sdk"));
  assert.ok(shipped.includes("qrcode-generator") && shipped.includes("pdfjs-dist") && shipped.length <= 10, shipped.join(", "));
  // pdfjs가 그림을 그릴 때만 쓰는 꾸러미는 설치 파일에 넣지 않는다
  assert.match(read("electron-builder.yml"), /"!node_modules\/@napi-rs\/\*\*"/);
});

test("손 프로그램에 인터넷으로 나가는 꾸러미가 없다", () => {
  const names = [...read("native/hand/Cargo.lock").matchAll(/^name = "(.+)"$/gm)].map((match) => match[1]);
  for (const banned of ["ureq", "reqwest", "hyper", "posthog-rs", "sentry", "native-tls", "openssl", "curl", "isahc", "attohttpc"]) assert.ok(!names.includes(banned), banned);
});

test("기록에는 넣은 글의 내용을 적지 않는다", () => {
  const desk = read("desktop/main/desk.js");
  for (const [call] of desk.matchAll(/log\(\{[^}]*\}\)/g)) assert.doesNotMatch(call, /\btext\b(?!\.length)|value|rows/, call);
});
