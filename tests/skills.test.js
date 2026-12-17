const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { createAgent } = require("../desktop/main/agent");
const { createSkills, parseSkill, skillIndex, unzip } = require("../desktop/main/skills");

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "mallo-skills-"));
const SKILL = "---\nname: monthly-report\ndescription: 월말 결과보고서를 만든다.\n---\n\n# 순서\n1. 표로 정리\n2. references/모양.md를 본다";

/** 시험에 쓸 압축 파일 */
const zip = (files) => {
  const parts = [];
  const heads = [];
  let at = 0;
  for (const [name, text, store] of files) {
    const raw = Buffer.from(text);
    const data = store ? raw : zlib.deflateRawSync(raw);
    const title = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(title.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(store ? 0 : 8, 10);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(title.length, 28);
    head.writeUInt32LE(at, 42);
    parts.push(local, title, data);
    heads.push(head, title);
    at += 30 + title.length + data.length;
  }
  const list = Buffer.concat(heads);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
};
const save = (name, data) => {
  const file = path.join(folder(), name);
  fs.writeFileSync(file, data);
  return file;
};

test("스킬의 이름과 설명을 읽는다 (여러 줄 설명, 따옴표, 윈도우 줄바꿈)", () => {
  assert.deepEqual(parseSkill("﻿---\r\nname: \"a b\"\r\ndescription: >-\r\n  첫 줄\r\n  둘째 줄: 콜론\r\nlicense: MIT\r\n---\r\n본문"), { name: "a-b", description: "첫 줄 둘째 줄: 콜론", body: "본문" });
  assert.equal(parseSkill("# 그냥 글"), null);
  assert.equal(parseSkill("---\nname: ..\n---\n글"), null);
});

test("압축 파일·폴더·글 파일에서 스킬을 넣는다", () => {
  const skills = createSkills({ folder: path.join(folder(), "skills") });
  assert.deepEqual(skills.add(save("a.skill", zip([["monthly-report/SKILL.md", SKILL], ["monthly-report/references/모양.md", "옅은 회색", true], ["monthly-report/run.exe", "MZ"], ["monthly-report/scripts/make.py", "print(1)"]]))).added, ["monthly-report"]);
  assert.match(skills.read("monthly-report"), /1\. 표로 정리[\s\S]*references\/모양\.md/);
  assert.equal(skills.read("monthly-report", "references/모양.md"), "옅은 회색");
  assert.ok(!fs.existsSync(path.join(skills.homeOf("monthly-report"), "run.exe")), "실행 파일을 넣었다");
  assert.throws(() => skills.add(save("b.md", SKILL)), /이미 있어요/);
  // 스킬 폴더 안의 SKILL.md를 고르면 폴더째, 아니면 그 파일만
  const home = path.join(folder(), "quote");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, "SKILL.md"), SKILL.replace("monthly-report", "quote"));
  fs.writeFileSync(path.join(home, "가격.csv"), "a,1");
  skills.add(path.join(home, "SKILL.md"));
  assert.equal(skills.read("quote", "가격.csv"), "a,1");
  const alone = save("SKILL.md", SKILL.replace("monthly-report", "alone"));
  fs.writeFileSync(path.join(path.dirname(alone), "남의 파일.txt"), "x");
  skills.add(alone);
  assert.deepEqual(fs.readdirSync(skills.homeOf("alone")), ["SKILL.md"]);
  assert.deepEqual(skills.list().map((skill) => skill.name), ["alone", "monthly-report", "quote"]);
  // 여러 스킬이 든 압축 파일
  assert.deepEqual(skills.add(save("many.zip", zip([["x/one/SKILL.md", "---\nname: one\ndescription: 1\n---\n글"], ["x/two/SKILL.md", "---\nname: two\ndescription: 2\n---\n글"]]))).added, ["one", "two"]);
  // 하나가 이미 있어도 나머지는 넣고, 넣지 못한 것을 알린다
  const mixed = skills.add(save("mixed.zip", zip([["x/zero/SKILL.md", "---\nname: zero\ndescription: 0\n---\n글"], ["x/one/SKILL.md", "---\nname: one\ndescription: 1\n---\n글"], ["x/three/SKILL.md", "---\nname: three\ndescription: 3\n---\n글"]])));
  assert.deepEqual(mixed.added.sort(), ["three", "zero"]);
  assert.match(mixed.problems.join(), /'one' 스킬이 이미 있어요/);
  assert.match(skillIndex(skills.list()), /- monthly-report: 월말 결과보고서를 만든다\./);
});

test("폴더 밖으로 나가는 파일과 깨진 파일은 넣지 않는다", () => {
  const root = folder();
  const skills = createSkills({ folder: path.join(root, "skills") });
  assert.throws(() => skills.add(save("bad.zip", zip([["SKILL.md", SKILL], ["../../밖.md", "x"]]))), /이름이나 자리가 이상해서/);
  assert.deepEqual(fs.readdirSync(root), ["skills"]);
  assert.deepEqual(fs.readdirSync(skills.folder), []);
  assert.deepEqual(skills.list(), [], "하다 만 스킬이 목록에 남았다");
  for (const [name, data] of [["a.zip", Buffer.from("zip이 아니다, 그냥 글이다 그냥 글")], ["b.zip", zip([["readme.md", "글"]])], ["c.md", "# 글"], ["d.txt", SKILL]]) assert.throws(() => skills.add(save(name, data)), name);
  skills.save({ name: "a", description: "설명", text: "글" });
  assert.match(skills.read("a", "../../../x"), /없어요/);
  assert.equal(skills.read("없는 것"), null);
  const bomb = zip([["SKILL.md", "x".repeat(1000)]]);
  bomb.writeUInt16LE(0, bomb.length - 22 - 46 - 8 + 10);
  bomb.writeUInt32LE(31 * 1024 * 1024, bomb.length - 22 - 46 - 8 + 24);
  assert.throws(() => unzip(bomb), /읽지 못했어요|너무 커요/);
});

test("크기를 속인 압축 파일과 Windows가 다르게 만드는 이름은 넣지 않는다", () => {
  const skills = createSkills({ folder: path.join(folder(), "skills") });
  // 목록에는 1바이트라고 적고 실제로는 8MB
  const bomb = zip([["SKILL.md", SKILL], ["big.txt", "x".repeat(8 * 1024 * 1024), true]]);
  bomb.writeUInt32LE(1, bomb.lastIndexOf(Buffer.from("big.txt")) - 46 + 24);
  assert.throws(() => skills.add(save("bomb.zip", bomb)), /읽지 못했어요/);
  for (const name of ["run.exe::$DATA", "run.exe.", "run.exe ", "con.txt", "a/nul", "x/AUX.md", "C:foo"]) assert.throws(() => skills.add(save("bad.zip", zip([["SKILL.md", SKILL], [name, "x"]]))), /이름이나 자리가 이상해서/, name);
  for (const name of ["con", "nul", "com1"]) assert.equal(parseSkill(`---\nname: ${name}\n---\n글`), null, name);
  assert.deepEqual(fs.readdirSync(skills.folder), [], "하다 만 폴더가 남았다");
  // 실행되는 파일은 빼고 넣는다
  skills.add(save("run.zip", zip([["SKILL.md", SKILL], ["a.jar", "x"], ["b.URL", "x"], ["c.lnk", "x"], ["d.py", "print(1)"]])));
  assert.deepEqual(fs.readdirSync(skills.homeOf("monthly-report")).sort(), ["SKILL.md", "d.py"]);
  assert.equal(skills.nameOf("monthly report"), "monthly-report");
});

test("대화로 만든 스킬: 바로 앞에서 한 순서를 주고, 목록은 부탁마다 준다", async () => {
  const sent = [];
  const answers = [{ text: "", calls: [{ id: "1", name: "click", args: { window: 1, element: 3, label: "전송" } }] }, { text: "보냈어요", calls: [] }, { text: "스킬로 만들 순서예요", calls: [] }];
  const agent = createAgent({
    desk: { begin() {}, reset() {}, call: async () => ({ text: "했어요" }) },
    createConversation: () => ({ addUser: (text) => sent.push(text), addResults() {}, next: async () => answers.shift() }),
    recall: () => ({ history: [], index: "", skills: "- monthly-report: 월말 보고서" }),
  });
  await agent.run("보고서 보내 줘");
  assert.match(sent[0], /스킬 목록[\s\S]*monthly-report[\s\S]*\[부탁\]\n보고서 보내 줘$/);
  assert.ok(!sent[0].includes("한 순서"));
  await agent.run("방금 한 일을 스킬로 만들어 줘");
  assert.match(sent[1], /네가 한 순서\]\n- click 전송/);
});

test("부탁에 맞는 스킬은 낱말이 둘 이상 맞고 하나로 정해질 때만 고른다", () => {
  const { skillFor } = require("../desktop/main/skills");
  const skills = [{ name: "월말-보고서", description: "거래처별 월말 보고서를 정해 둔 서식으로 쓴다" }, { name: "회의록", description: "녹취를 회의록으로 정리한다" }];
  assert.equal(skillFor(skills, "12월 월말 보고서 제목이랑 머리말을 메모장에 적어 줘"), "월말-보고서");
  assert.equal(skillFor(skills, "오늘 할 일 정리해 줘"), "");
  assert.equal(skillFor(skills, "보고서 어디에 저장했어?"), "");
  assert.equal(skillFor([skills[0], { ...skills[0], name: "월말-보고서-2" }], "월말 보고서 써 줘"), "");
});
