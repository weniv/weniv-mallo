// 약속: 밖으로 나가는 곳은 사용자가 고른 AI뿐이다. 코드를 읽어 확인한다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createFetch, download, HOSTS } = require("../desktop/main/net");

const ROOT = path.join(__dirname, "..");
const files = (folder) =>
  fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((item) => {
    const name = `${folder}/${item.name}`;
    if (item.isDirectory()) return files(name);
    return /\.(js|html|css)$/.test(name) ? [name] : [];
  });
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("나갈 수 있는 주소는 OpenAI와 Anthropic 셋뿐이다", () => {
  assert.deepEqual(Object.values(HOSTS).flatMap((set) => [...set]).sort(), ["api.anthropic.com", "api.openai.com", "auth.openai.com"]);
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
  for (const file of files("desktop")) {
    if (file === "desktop/main/net.js") continue;
    for (const pattern of banned) assert.doesNotMatch(read(file), pattern, `${file} ${pattern}`);
  }
  // fetch는 net.createFetch로 만든 것을 넘겨받아서만 쓴다
  const usesFetch = files("desktop").filter((file) => /\bfetch\(/.test(read(file)));
  assert.deepEqual(usesFetch.sort(), ["desktop/main/ai/chatgpt.js", "desktop/main/ai/chatgptAuth.js"]);
  for (const file of usesFetch) assert.match(read(file), /\(\{ fetch, /, file);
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

test("배포판에 들어가는 남의 패키지는 Anthropic SDK와 그것이 쓰는 것뿐이다", () => {
  const lock = JSON.parse(read("package-lock.json"));
  const shipped = Object.entries(lock.packages).filter(([name, info]) => name && !info.dev && !info.devOptional).map(([name]) => name.replace(/^.*node_modules\//, ""));
  assert.ok(shipped.includes("@anthropic-ai/sdk"));
  assert.ok(shipped.length <= 8, shipped.join(", "));
});

test("손 프로그램에 인터넷으로 나가는 꾸러미가 없다", () => {
  const names = [...read("native/hand/Cargo.lock").matchAll(/^name = "(.+)"$/gm)].map((match) => match[1]);
  for (const banned of ["ureq", "reqwest", "hyper", "posthog-rs", "sentry", "native-tls", "openssl", "curl", "isahc", "attohttpc"]) assert.ok(!names.includes(banned), banned);
});

test("기록에는 넣은 글의 내용을 적지 않는다", () => {
  const desk = read("desktop/main/desk.js");
  for (const [call] of desk.matchAll(/log\(\{[^}]*\}\)/g)) assert.doesNotMatch(call, /\btext\b(?!\.length)|value|rows/, call);
});
