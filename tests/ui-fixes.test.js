const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

// 첫 .ask-buttons는 다른 묶음(처음 알림)이라, 묻기 창의 세 단추 표시는 묻기 창 안의 것을 골라야 한다
test("묻기 창의 세 단추 표시는 묻기 창 안의 묶음에 붙는다", () => {
  assert.match(read("desktop/renderer/app.js"), /\$\("#ask \.ask-buttons"\)\.classList\.toggle\("three"/);
});

test("위젯에서 일하는 중에 적은 말도 대화 창처럼 같은 주제에 바로 들어간다", () => {
  const main = read("desktop/main/main.js");
  assert.match(main, /on\("run", \(text, spoken\) => \{[\s\S]{0,400}talkSend\(\{ text, topic: state\.run\.topic \}\)/);
  assert.match(read("desktop/renderer/app.js"), /const typing = state\.busy && !!state\.run/);
});

test("위젯 입력 칸은 시트를 덮을 만큼 커지지 않는다", () => {
  assert.match(read("desktop/renderer/app.js"), /\$\("#sheet"\)\.clientHeight \* 0\.3/);
});

test("첫 화면의 예시는 글로만 답하는 질문이고, 사용자가 적은 부탁이 먼저다", () => {
  const { chooseJobs, SAMPLES } = require("../desktop/main/memory");
  for (const text of SAMPLES) {
    assert.doesNotMatch(text, /메일|카톡|카카오|보내|지워|결제|열어/);
    assert.ok(read("desktop/renderer/index.html").includes(text), text);
  }
  assert.deepEqual(chooseJobs({ mine: "내가 적은 일", picked: "자주 하는 일" }).slice(0, 2), ["내가 적은 일", "자주 하는 일"]);
});

test("크게 보기는 처음에 꺼져 있고, 옛 설정 파일의 값은 그대로 읽는다", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { createSettings } = require("../desktop/main/store");
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mallo-reading-"));
  try {
    const file = path.join(folder, "settings.json");
    fs.writeFileSync(file, JSON.stringify({ size: "small", handsFree: true, jobsMine: "내가 적은 일" }));
    const settings = createSettings(file);
    assert.equal(settings.get("reading"), false);
    settings.set({ reading: true });
    const again = createSettings(file).all();
    assert.deepEqual([again.reading, again.size, again.handsFree, again.jobsMine], [true, "small", true, "내가 적은 일"]);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
