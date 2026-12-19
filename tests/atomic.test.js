const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { writeAtomic } = require("../desktop/main/atomic");

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "mallo-atomic-"));

test("원자적 쓰기: 없던 폴더를 만들고, 있던 파일을 덮고, 임시 파일을 남기지 않는다", (context) => {
  const dir = folder();
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "깊은", "폴더", "설정 파일.json");
  writeAtomic(file, "하나");
  writeAtomic(file, "둘");
  assert.equal(fs.readFileSync(file, "utf8"), "둘");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["설정 파일.json"]);
});

test("원자적 쓰기: 이름 바꾸기가 잠깐 막혀(EPERM·EBUSY) 있으면 다시 해 보고, 끝내 안 되면 복사로 저장하고 임시 파일을 치운다", (context) => {
  const dir = folder();
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "a.json");
  fs.writeFileSync(file, "옛것");
  let fails = 2;
  writeAtomic(file, "새것", { wait: 1, rename: (from, to) => { if (fails-- > 0) throw Object.assign(new Error("busy"), { code: "EBUSY" }); fs.renameSync(from, to); } });
  assert.equal(fs.readFileSync(file, "utf8"), "새것");
  // 끝내 안 되면 복사로라도 저장한다 (저장을 잃지 않는다)
  writeAtomic(file, "복사", { wait: 1, tries: 3, rename: () => { throw Object.assign(new Error("busy"), { code: "EPERM" }); } });
  assert.equal(fs.readFileSync(file, "utf8"), "복사");
  assert.deepEqual(fs.readdirSync(dir), ["a.json"]);
});

test("원자적 쓰기: 막힌 것이 아닌 오류(디스크 가득 등)는 되풀이하지 않는다", (context) => {
  const dir = folder();
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let count = 0;
  assert.throws(() => writeAtomic(path.join(dir, "b"), "x", { rename: () => { count += 1; throw Object.assign(new Error("full"), { code: "ENOSPC" }); } }), { code: "ENOSPC" });
  assert.equal(count, 1);
});

test("원자적 쓰기: 실제로 다른 프로세스가 대상 파일을 열어 두고 있어도 덮어쓴다 (Windows 이름 바꾸기)", (context) => {
  const dir = folder();
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "c.json");
  fs.writeFileSync(file, "옛것");
  const reader = fs.openSync(file, "r"); // 같은 프로세스지만 열린 채로 둔 손잡이
  try {
    writeAtomic(file, "새것");
  } finally {
    fs.closeSync(reader);
  }
  assert.equal(fs.readFileSync(file, "utf8"), "새것");
});
