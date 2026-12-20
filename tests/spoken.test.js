const test = require("node:test");
const assert = require("node:assert/strict");
const { answerOf, callOf, isStop, isSleep, isWhole, questionOf, portion, wantOf, wordFor } = require("../desktop/main/spoken");
const { ASKS, wordAsk } = require("../desktop/main/asks");

const each = (kind, want, list, extra = {}) => { for (const text of list) assert.equal(answerOf(text, { kind, ...extra }), want, `${kind}: ${text}`); };

test("허락하는 말을 알아듣는다", () => {
  each("open", "yes", ["열어줘", "열어 줘.", "응, 열어 줘.", "그래, 열어.", "해 줘.", "열어주세요.", "193번 폴더 열어 줘.", "열어줘. 열어줘."]);
  each("paste", "yes", ["붙여 넣어 줘", "붙여줘.", "부채처"]);
  each("send", "yes", ["보내 줘.", "응 보내", "네, 보내 주세요."]);
  each("url", "yes", ["열어 줘", "가 줘"]);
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

test("되돌리기 어려운 일은 그 낱말이 들어 있기만 한 말로 하지 않는다", () => {
  const not = {
    send: ["보내기 전에 읽어 줘", "나중에 보내 줘", "답장 내용 다시 읽어 줘", "내가 직접 보내", "보내기 전에 제목 고쳐 줘", "확인되면 보내 줘"],
    file: ["보낼 파일 이름 말해 줘", "파일 올려놓은 폴더 알려 줘"],
    delete: ["지우기 전에 보여 줘", "나중에 지워 줘", "삭제된 파일 보여 줘", "다 지워졌어", "닫고 다른 거 열어 줘"],
    pay: ["결제 금액 확인해 줘", "주문 내용 읽어 줘", "내일 결제할게", "내가 결제할게", "구매 목록 보여 줘"],
    grant: ["동의 내용 읽어 줘", "로그인 화면 보여 줘", "설치된 앱 알려 줘"],
    install: ["설치하기 전에 알려 줘", "이따 설치해 줘"],
    save: ["저장 위치 알려 줘", "저장하기 전에 보여 줘"],
    run: ["실행하면 어떻게 되는지 알려 줘", "실행하기 전에 설명해 줘"],
    folder: ["허락 나중에 할게"],
    unknown: ["눌러야 하는 단추 알려 줘"],
  };
  for (const [kind, list] of Object.entries(not)) for (const text of list) assert.ok(!["yes", "always"].includes(answerOf(text, { kind })), `${kind}: ${text}`);
});

test("하라는 말은 여러 가지로 말해도 그대로 허락이다", () => {
  each("send", "yes", ["보내 줘", "응, 보내 주세요.", "그래 전송해", "답장해 줘", "답장 보내 줘", "지금 바로 보내 줘", "보내 줘 고마워", "보내 줘. 보내 줘.", "전송 버튼 눌러 줘", "이 메일 보내 줘"]);
  each("file", "yes", ["올려 줘", "파일 보내 줘"]);
  each("delete", "yes", ["지워 줘.", "삭제해 줘", "응 삭제해", "닫아 줘", "지워 버려 줘", "이 파일 지워 줘", "삭제 버튼 눌러 줘", "지워쳐"]);
  each("pay", "yes", ["결제해 줘", "결제 진행해 줘", "주문해 주세요", "응 구매해"]);
  each("grant", "yes", ["허락해 줘", "허락할게", "동의해 줘", "허용으로 해 줘", "로그인해 줘"]);
  each("run", "yes", ["실행해 줘", "실행시켜 줘", "돌려 줘"]);
  each("save", "yes", ["저장해 줘", "덮어써 줘"]);
  each("unknown", "yes", ["눌러 줘"]);
});

test("부정·질문·인용·남의 말·조건이 섞이면 되돌리기 어려운 일을 하지 않는다", () => {
  const not = {
    send: ["보내지 마", "보내면 안 돼", "안 보낼래", "못 보내", "그만 보내", "절대 보내", "보내 줘 말고", "보내 줘 아니다", "응 아니", "응 근데 보내", "보내 줘?", "지금 보내?", "왜 보내", "보내 줄래?", "누가 보내 줘라고 했어", "\"보내 줘\"라고 적혀 있어", "보내 줘라고 말하면 돼", "보내라고 해", "보내래", "김대리가 보내 줘", "김대리가 보내 달래", "다른 사람한테 보내 줘", "제목 고쳐서 보내 줘", "고치고 보내 줘", "어", "어…", "전송", "앞으로 허락하지 마", "앞으로 묻지 말고 기다려"],
    delete: ["지우면 안 돼", "안 지워", "지워도 돼?", "지워 줘가 무슨 뜻이야", "누가 지워 줘", "걔가 지워", "하나만 지워 줘", "그거 빼고 지워 줘", "백업하고 지워 줘", "다 지워 줘", "삭제", "계속 허락하지 마"],
    pay: ["결제 안 할래", "결제 취소해 줘", "주문 취소", "결제해도 돼?", "결제해 줘라고 쓰여 있어", "친구가 결제해 줘", "카드 바꿔서 결제해 줘", "결제", "주문"],
    grant: ["허락 안 할게", "허락 못 해", "허락해 줘라고 뜨네", "동의 안 함", "동의", "로그인"],
    run: ["실행 안 해", "실행해도 되는 거야", "실행해 줘라고 말하라네", "실행"],
    install: ["설치 안 할게", "설치해 줘라고 나오네", "설치"],
    login: ["로그인 안 해", "로그인 화면 들어가지 마"],
    open: ["못 열어", "나중에 열어 줘", "열기 전에 알려 줘", "열어 줘라고 했어", "열어 줘?"],
    human: ["다 했어?", "다 됐어?", "아직 다 했어라고 하지 마"],
  };
  for (const [kind, list] of Object.entries(not)) for (const text of list) for (const always of [false, true]) assert.ok(!["yes", "always"].includes(answerOf(text, { kind, always })), `${kind}: ${text}`);
});

test("다시 들려 달라는 말", () => {
  each("send", "again", ["다시 읽어 줘", "뭐라고?", "보내기 전에 읽어 줘"]);
  each("pay", "again", ["주문 내용 읽어 줘"]);
  each("open", "again", ["다시 말해 줘"]);
  each("peek", "yes", ["읽어 줘"]);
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

test("짧은 대답도 허락이다. 명령 창에 붙여 넣기는 무엇을 할지 말해야 한다", () => {
  for (const kind of ["open", "url", "send", "paste", "save", "install", "login"]) each(kind, "yes", ["응", "네", "그래", "좋아요"]);
  each("send", "yes", ["보내", "지금 보내"]);
  each("paste", "careful", ["응"], { runs: true });
  each("paste", "yes", ["붙여 줘"], { runs: true });
  each("open", "yes", ["응", "열어 줘"], { runs: true });
});

test("긴 답은 앞부분만 읽고 나머지를 남긴다", () => {
  assert.deepEqual(portion("열었어요."), { now: "열었어요.", later: "" });
  const { now, later } = portion("문서를 하나 만들었어요. ".repeat(40));
  assert.ok(now.length < 200 && later.length > 200);
  assert.doesNotMatch(portion("**여기** https://example.com/a?b=c 보세요").now, /https|\*/);
});

test("mallo에게 바로 하는 말과 시키는 일을 가린다", () => {
  const wants = { status: ["어디까지 했어?", "지금 뭐 하고 있어?", "아직이야?"], again: ["다시 말해 줘", "한 번 더 읽어 줘", "뭐라고 했어?"], more: ["계속 읽어 줘", "나머지 읽어 줘"], unfold: ["펼쳐 줘", "대화 펴 줘"], fold: ["접어 줘"], bigger: ["글씨 크게", "글씨 좀 크게 해 줘", "크게 보여 줘"], smaller: ["글씨 작게 해 줘", "글씨 원래대로"] };
  for (const [want, list] of Object.entries(wants)) for (const text of list) assert.equal(wantOf(text), want, text);
  for (const text of ["메일 다시 읽어 줘", "김대리가 뭐라고 했어?", "브라우저 창 펼쳐 줘", "보고서 글씨 크게 해 줘", "어디까지 했는지 표로 정리해 줘"]) assert.equal(wantOf(text), "", text);
});
