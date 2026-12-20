const test = require("node:test");
const assert = require("node:assert/strict");
const { answerOf, callOf, isStop, isSleep, isWhole, questionOf, briefly, wordFor } = require("../desktop/main/spoken");
const { ASKS, wordAsk } = require("../desktop/main/asks");

const each = (kind, want, list, extra = {}) => { for (const text of list) assert.equal(answerOf(text, { kind, ...extra }), want, `${kind}: ${text}`); };

test("허락하는 말을 알아듣는다", () => {
  each("open", "yes", ["열어줘", "열어 줘.", "응", "응, 열어 줘.", "으응", "네.", "어 열어", "그래", "그래, 열어.", "좋아요.", "해 줘.", "열어주세요.", "193번 폴더 열어 줘.", "열어줘. 열어줘."]);
  each("paste", "yes", ["붙여 넣어 줘", "붙여줘.", "네"]);
  each("send", "yes", ["보내 줘.", "응 보내", "네, 보내 주세요."]);
  each("url", "yes", ["열어 줘", "들어가"]);
  each("human", "yes", ["했어.", "다 했어요", "확인했어"]);
});

test("거절하는 말은 허락으로 듣지 않는다", () => {
  for (const kind of Object.keys(ASKS).filter((name) => name !== "human")) each(kind, "no", ["하지 마.", "하지만", "아니", "아니요.", "안 돼.", "안 돼요.", "취소해 줘.", "열지 마.", "보내지 마세요.", "지우지 말고 그냥 둬.", "아니 그거 말고"]);
  each("human", "", ["아직 안 했어", "아직이야"]);
});

test("묻는 말, 딴말, 앱이 읽은 물음이 되돌아 들린 것은 대답이 아니다", () => {
  each("open", "", ["열어도 될까요?", "열어도 될까요", "이거 뭐야?", "어디 폴더야?", "오늘 점심 뭐 먹지", "잠깐만", "열면 어떻게 돼?", "", "아까 그 회의에서 창문 열어 달라고 했던 사람이 누구였는지 기억나"]);
  each("send", "", ["보낼까요?", "누구한테 보내는 거야?"]);
});

test("지우기·결제·허락·명령 실행은 무엇을 할지 말해야 한다", () => {
  for (const kind of ["delete", "pay", "grant", "run"]) {
    each(kind, "careful", ["응", "네", "해 줘", "좋아"]);
    assert.equal(answerOf(wordFor(kind), { kind }), "yes", kind);
  }
  each("delete", "", ["보내 줘"]);
});

test("계속 허락은 그 단추가 있을 때만", () => {
  each("change", "always", ["이 대화에서는 계속 허락해 줘", "앞으로 묻지 마"], { always: true });
  each("change", "yes", ["앞으로 묻지 마"]);
  each("change", "yes", ["계속해 줘"], { always: true });
  each("run", "careful", ["앞으로 묻지 말고"]);
});

test("알려 준 대로 말하면 모든 종류에서 허락된다", () => {
  for (const kind of Object.keys(ASKS)) assert.equal(answerOf(wordAsk({ id: 1, kind, reason: "", rows: [] }).say, { kind }), "yes", kind);
});

test("부르는 말", () => {
  for (const [text, rest] of [["말로야", ""], ["말로야.", ""], ["말로야, 카톡 열어 줘.", "카톡 열어 줘."], ["헤이 말로, 날씨 알려 줘", "날씨 알려 줘"], ["멜로야 메모장 열어", "메모장 열어"], ["헤이말로", ""], ["말로.", ""]]) assert.deepEqual(callOf(text), { called: true, rest }, text);
  for (const text of ["말로만 하면 돼", "말로 하자", "그건 말로 설명하기 어려워", "카톡 열어 줘", "정말로야"]) assert.equal(callOf(text).called, false, text);
});

test("멈추는 말과 그만 듣는 말은 그 말만 했을 때", () => {
  for (const text of ["멈춰", "그만.", "멈춰 줘!", "말로야, 멈춰", "스톱"]) assert.equal(isStop(text), true, text);
  for (const text of ["그만두는 방법 찾아 줘", "음악을 멈춰 줘", "그만큼만 적어 줘"]) assert.equal(isStop(text), false, text);
  for (const text of ["그만 들어", "대화 끝.", "수고했어"]) assert.equal(isSleep(text), true, text);
  assert.equal(isSleep("끝말잇기 하자"), false);
});

test("덜 끝난 말은 더 기다린다", () => {
  for (const text of ["카톡에서 김대리한테", "메모장을 열고", "그리고", "내일 회의가 있는데"]) assert.equal(isWhole(text), false, text);
  for (const text of ["카톡 열어 줘.", "오늘 날씨 어때요?", "폴더 열어", "이 문서 요약해 주세요."]) assert.equal(isWhole(text), true, text);
});

test("보내기를 물을 때 누구에게 무엇을 보내는지 소리로 말한다", () => {
  const ask = wordAsk({ id: 1, kind: "send", reason: "", rows: [{ name: "창", value: "김하나 (카카오톡)" }, { name: "보낼 글", value: "내일 두 시에 뵙겠습니다" }] });
  assert.match(questionOf(ask), /김하나.*내일 두 시에 뵙겠습니다.*보낼까요\?/);
  assert.match(questionOf(wordAsk({ id: 1, kind: "delete", reason: "", rows: [{ name: "누를 곳", value: "삭제" }] })), /지워 줘라고 말해/);
});

test("긴 답은 앞부분만 읽는다", () => {
  assert.equal(briefly("열었어요."), "열었어요.");
  const long = briefly(`${"문서를 하나 만들었어요. ".repeat(40)}`);
  assert.ok(long.length < 230);
  assert.match(long, /화면에 적어 뒀어요/);
  assert.doesNotMatch(briefly("**여기** https://example.com/a?b=c 보세요"), /https|\*/);
});
