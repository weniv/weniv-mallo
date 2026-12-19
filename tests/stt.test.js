const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { onLines } = require("../desktop/main/lines");
const { createStt, MODEL } = require("../desktop/main/stt");

test("메시지 속 특수 줄바꿈에서 줄을 자르지 않고, 나뉘어 온 한글도 잇는다", () => {
  const stream = new PassThrough();
  const got = [];
  onLines(stream, (line) => got.push(JSON.parse(line)));
  const bytes = Buffer.from(`${JSON.stringify({ text: "광고\u2028◈신한\u2029끝" })}\n${JSON.stringify({ text: "둘째" })}\n`);
  for (let i = 0; i < bytes.length; i += 1) stream.emit("data", bytes.subarray(i, i + 1));
  stream.emit("data", bytes);
  assert.deepEqual(got.map((item) => item.text), ["광고\u2028◈신한\u2029끝", "둘째", "광고\u2028◈신한\u2029끝", "둘째"]);
});

const setup = (answer) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-"));
  const started = [];
  for (const name of ["whisper-cli.exe", "whisper-cli", MODEL, "ear.exe"]) fs.writeFileSync(path.join(root, name), "");
  const spawnImpl = (file, args, options) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
    started.push(path.basename(file));
    if (file.endsWith("ear.exe")) answer(child);
    else setImmediate(() => {
      fs.writeFileSync(path.join(options.cwd, `${args[args.indexOf("-of") + 1]}.txt`), "예전 방식");
      child.emit("exit", 0);
    });
    return child;
  };
  return { started, stt: createStt({ engineDir: root, modelDir: root, workDir: path.join(root, "voice"), earFile: path.join(root, "ear.exe"), spawnImpl }) };
};
const hears = (text) => (child) => {
  let id = 0;
  child.stdin.on("data", (chunk) => {
    if (chunk[0] === 123) child.stdout.write(`${JSON.stringify({ id: (id += 1), text })}\n`);
  });
  setImmediate(() => child.stdout.write('{"ready":true}\n'));
};

test("귀를 한 번만 켜 두고 거듭 쓴다", async () => {
  const { started, stt } = setup(hears(" 크롬 열어 줘 "));
  stt.warm();
  for (let i = 0; i < 3; i += 1) assert.equal(await stt.transcribe(Buffer.alloc(32000)), "크롬 열어 줘");
  assert.deepEqual(started, ["ear.exe"]);
  stt.close();
});

test("조용할 때 지어내는 말은 부탁으로 삼지 않는다", async () => {
  for (const text of ["감사합니다.", "시청해주셔서 감사합니다.", "아", "자막 제공 및 광고를 포함하고 있습니다.", "한글자막 by 홍길동", "네이버,"]) {
    const { stt } = setup(hears(text));
    assert.equal(await stt.transcribe(Buffer.alloc(32000)), "", text);
    stt.close();
  }
});

test("귀가 안 켜지면 whisper-cli로 한다", async () => {
  const { started, stt } = setup((child) => setImmediate(() => child.emit("exit", 1)));
  assert.equal(await stt.transcribe(Buffer.alloc(32000)), "예전 방식");
  assert.equal(await stt.transcribe(Buffer.alloc(32000)), "예전 방식");
  assert.deepEqual(started, ["ear.exe", process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli", process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli"]);
});

test("귀가 받는 길이(120초)를 넘는 소리는 귀에 보내지 않고 whisper-cli로 한다 (귀가 꺼져 영영 느려지지 않게)", async () => {
  const { started, stt } = setup(hears("귀"));
  assert.equal(await stt.transcribe(Buffer.alloc(16000 * 2 * 121)), "예전 방식");
  assert.deepEqual(started, ["whisper-cli.exe"]);
  // 그 뒤의 짧은 말은 귀로 한다
  assert.equal(await stt.transcribe(Buffer.alloc(32000)), "귀");
  assert.deepEqual(started, ["whisper-cli.exe", "ear.exe"]);
  stt.close();
});

test("귀가 쉬는 시간(idle)보다 오래 걸리는 말도 중간에 끊지 않는다", async () => {
  const { createEar } = require("../desktop/main/stt");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-"));
  fs.writeFileSync(path.join(root, "ear.exe"), "");
  const spawnImpl = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => { child.emit("exit", 0); } });
    let id = 0;
    child.stdin.on("data", (chunk) => {
      if (chunk[0] === 123) setTimeout(() => child.stdout.write(`${JSON.stringify({ id: (id += 1), text: "느린 말" })}\n`), 300);
    });
    setImmediate(() => child.stdout.write('{"ready":true}\n'));
    return child;
  };
  const ear = createEar({ file: path.join(root, "ear.exe"), engineDir: root, model: path.join(root, "m.bin"), spawnImpl, idleMs: 100 });
  assert.equal(await ear.hear(Buffer.alloc(32000)), "느린 말");
  ear.close();
});
