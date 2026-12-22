// 되묻지 않기: 직접 시킨 일은 묻지 않고, 하다 말고 끝내지 않고, 끝난 뒤에 되묻는 말을 붙이지 않는다.
const test = require("node:test");
const assert = require("node:assert/strict");
const { isOrdered, isOrderedFile, isOrderedDelete } = require("../desktop/main/orders");
const { withoutOffer, isUnfinished } = require("../desktop/main/ending");
const { quickOf, isDone } = require("../desktop/main/quick");
const { judgeCommand } = require("../desktop/main/ai/guard");
const { createAgent } = require("../desktop/main/agent");
const { createDesk } = require("../desktop/main/desk");

const room = (title, app = "KakaoTalk.exe") => ({ type: "click", win: { id: 1, app, title }, element: { role: "Button", label: "전송" } });
const send = (wish, title = "김대리", more = {}) => isOrdered("send", { wish, action: room(title), body: "내일 봬요", ...more });

test("받는 사람까지 말한 보내기는 묻지 않는다", () => {
  assert.equal(send("김대리한테 내일 보자고 보내 줘"), true);
  assert.equal(send("김대리에게 내일 보자고 해 줘", "하늘상사 김대리"), true);
  assert.equal(send("개발팀 방에 회의 늦는다고 남겨 줘", "개발팀"), true);
  assert.equal(isOrdered("send", { wish: "김대리한테 내일 보자고 보내 줘", action: { type: "press_keys", keys: ["return"], win: room("김대리").win }, body: "내일 봬요" }), true);
});

test("받는 사람이 다르거나, 시키지 않았거나, 먼저 보여 달라고 했으면 묻는다", () => {
  assert.equal(send("김대리한테 내일 보자고 보내 줘", "박부장"), false);
  assert.equal(send("김대리한테 회의 있다고 보내 줘", "회의"), false, "보낼 말에 든 낱말로 방을 맞다고 하면 안 된다");
  for (const wish of ["김대리한테 보낼 글 써 줘", "김대리한테 답장 쓰되 보내지는 마", "김대리한테 보내기 전에 나한테 보여 줘", "김대리한테 온 글 요약해 줘", "내일 보자고 보내 줘", ""]) assert.equal(send(wish), false, wish);
  assert.equal(send("김대리한테 보내 줘", "김대리", { short: true }), false);
  assert.equal(send("김대리한테 보내 줘", "김대리", { note: "이름이 비슷한 대화방이 또 있어요" }), false);
  assert.equal(send("김대리한테 보내 줘", "김대리", { body: "비밀번호: abc123" }), false);
  assert.equal(send("김대리한테 보내 줘", "김대리", { body: "" }), false);
  assert.equal(isOrdered("send", { wish: "김대리한테 보내 줘", action: room("김대리", "chrome.exe"), body: "가" }), false);
});

test("메일은 받는 사람이 모두 부탁에 있어야 묻지 않는다", () => {
  const mail = (wish, people) => isOrdered("send", { wish, action: room("메일 - Chrome", "chrome.exe"), body: "안녕하세요", people });
  assert.equal(mail("kim@a.com 으로 메일 보내 줘", ["kim@a.com"]), true);
  assert.equal(mail("김철수한테 메일 보내 줘", ["김철수 <kim@a.com>"]), true);
  assert.equal(mail("김철수한테 메일 보내 줘", ["김철수 <kim@a.com>", "evil@b.com"]), false);
  assert.equal(mail("김철수한테 메일 보내 줘", []), false);
});

test("결제·명령 실행·허락 단추·모르는 단추는 시켜도 묻는다", () => {
  for (const kind of ["pay", "run", "grant", "unknown", "install", "url"]) assert.equal(isOrdered(kind, { wish: "김대리한테 보내 주고 결제하고 실행하고 허용해 줘", action: room("김대리"), body: "가" }), false, kind);
});

test("닫기와 휴지통으로 지우기는 시킨 것이면 묻지 않는다", () => {
  const key = (keys, app = "explorer.exe") => ({ type: "press_keys", keys, win: { id: 1, app, title: "바탕 화면" } });
  assert.equal(isOrdered("delete", { wish: "크롬 탭 닫아 줘", action: key(["ctrl", "w"], "chrome.exe") }), true);
  assert.equal(isOrdered("delete", { wish: "이 페이지 요약해 줘", action: key(["ctrl", "w"], "chrome.exe") }), false);
  assert.equal(isOrdered("delete", { wish: "바탕화면 스크린샷 지워 줘", action: key(["delete"]), files: ["스크린샷 1.png", "스크린샷 2.png"] }), true);
  assert.equal(isOrdered("delete", { wish: "바탕화면 스크린샷 지워 줘", action: key(["delete"]), files: ["스크린샷 1.png", "계약서.pdf"] }), false);
  assert.equal(isOrdered("delete", { wish: "스크린샷 지워 줘", action: key(["shift", "delete"]), files: ["스크린샷 1.png"] }), false);
  assert.equal(isOrdered("delete", { wish: "계약서 빼고 지워 줘", action: key(["delete"]), files: ["계약서.pdf"] }), false);
});

test("파일은 말한 파일을 말한 방에 보낼 때만 묻지 않는다", () => {
  const { win } = room("김대리");
  const file = (wish, name, more = {}) => isOrderedFile({ wish, win, name, ...more });
  assert.equal(file("김대리한테 견적서 보내 줘", "견적서_12월.xlsx"), true);
  assert.equal(file("김대리한테 견적서 보내 줘", "급여대장.xlsx"), false);
  assert.equal(file("보고서 만들어서 김대리한테 보내 줘", "12월 정리.hwpx", { fresh: true }), true);
  assert.equal(isOrderedFile({ wish: "박부장한테 견적서 보내 줘", win, name: "견적서.xlsx" }), false);
});

test("명령으로 지울 때: 이름을 말한 파일만 묻지 않는다", () => {
  const ctx = { cwd: "C:\\일", home: "C:\\Users\\a", tmp: "C:\\T" };
  const gone = (command, wish) => { const verdict = judgeCommand(command, ctx); assert.equal(verdict.verdict, "confirm", command); return isOrderedDelete(verdict, wish); };
  assert.equal(gone('Remove-Item "C:\\Users\\a\\Desktop\\초안.txt"', "바탕화면 초안 지워 줘"), true);
  assert.equal(gone('Remove-Item "C:\\Users\\a\\Desktop\\초안.txt","C:\\Users\\a\\Desktop\\계약.txt"', "초안 지워 줘"), false);
  assert.equal(gone('Remove-Item "a.txt","C:\\Users\\a\\Desktop\\계약.txt"', "초안 지워 줘"), false);
  assert.equal(gone('rm; rm "C:\\Users\\a\\Desktop\\계약.txt"', "초안 지워 줘"), false);
  assert.equal(gone('rm "C:\\Users\\a\\Desktop\\계약.txt"; rm', "초안 지워 줘"), false);
  assert.equal(gone('rm "C:\\Users\\a\\Desktop\\계약.txt"', "바탕화면 초안 지워 줘"), false);
  assert.equal(gone('rm -r "C:\\Users\\a\\Desktop\\초안.d"', "초안 지워 줘"), false);
  assert.equal(gone("rm C:\\Users\\a\\Desktop\\*.txt", "txt 지워 줘"), false);
  assert.equal(gone('rm "C:\\Users\\a\\Desktop\\초안.txt" && git reset --hard', "초안 지워 줘"), false);
});

test("답 끝의 되묻는 인사만 뗀다", () => {
  for (const offer of ["더 필요하신 것이 있으면 말씀해 주세요.", "다른 일도 도와드릴까요?", "언제든 불러 주세요!", "원하시면 표로도 정리해 드릴게요.", "Let me know if you need anything else."]) assert.equal(withoutOffer(`메일 세 통을 정리했어요. ${offer}`), "메일 세 통을 정리했어요.", offer);
  for (const text of ["김대리가 두 명이에요. 어느 김대리에게 보낼까요?", "더 필요한 서류는 등본이에요.", "더 도와드릴까요?", "회의는 두 시예요."]) assert.equal(withoutOffer(text), text);
});

test("시킨 일을 되묻거나 하겠다고만 한 답은 끝난 것이 아니다", () => {
  assert.equal(isUnfinished("메일을 찾았어요. 이 내용으로 정리할까요?", "메일 정리해 줘"), true);
  assert.equal(isUnfinished("계획은 이렇습니다. 진행할까요?", "폴더 옮겨 줘"), true);
  assert.equal(isUnfinished("파일을 찾았어요. 이제 정리하겠습니다.", "파일 정리해 줘"), true);
  assert.equal(isUnfinished("초안을 썼어요. 김대리에게 보낼까요?", "초안 써 줘"), false);
  assert.equal(isUnfinished("김대리가 두 명이에요. 어느 분께 보낼까요?", "김대리한테 보내 줘"), false);
  assert.equal(isUnfinished("계획은 이렇습니다. 진행할까요?", "하기 전에 나한테 물어봐"), false);
  assert.equal(isUnfinished("다 정리했어요.", "정리해 줘"), false);
});

test("하다 말고 물으면 이어서 하게 하고, 두 번까지만 한다", async () => {
  const play = async (answers) => {
    const heard = [];
    const desk = { reset() {}, begin() {}, forget() {}, left: () => 0, call: async () => ({ text: "됐어요" }) };
    const agent = createAgent({ desk, createConversation: () => ({ addUser: (text) => heard.push(text), addResults() {}, next: async () => ({ text: answers.shift(), calls: [] }) }) });
    const { text } = await agent.run("메일 정리해 줘");
    return { text, turns: heard.length };
  };
  assert.deepEqual(await play(["정리할까요?", "세 통을 정리했어요. 더 도와드릴까요?"]), { text: "세 통을 정리했어요.", turns: 2 });
  assert.equal((await play(["정리할까요?", "정리할까요?", "정리할까요?", "안 나옴"])).turns, 3);
});

test("뜻이 하나뿐인 열기만 바로 한다", () => {
  assert.deepEqual(quickOf("유튜브 열어 줘.").args, { url: "https://www.youtube.com/" });
  assert.deepEqual(quickOf("다운로드 폴더 좀 열어줘").args, { name: "다운로드" });
  assert.deepEqual(quickOf("카톡 켜 줘").args, { name: "카카오톡" });
  for (const text of ["유튜브에서 노래 틀어 줘", "김대리 카톡 열어 줘", "문서 정리해 줘", "에어컨 켜 줘"]) assert.equal(quickOf(text), null, text);
  assert.equal(isDone({ text: "열지 못했어요: x" }), false);
  assert.equal(isDone({ text: "계산기: 열려 있어요." }), true);
});

/** 카카오톡 대화방 하나를 든 가짜 손으로 desk까지 이어서 본다 */
const chatDesk = (free, title = "김대리", yes = false) => {
  const asked = [];
  const acts = [];
  const elements = [{ role: "Edit", label: "메시지 입력", value: "내일 봬요" }, { role: "Button", label: "전송" }].map((element, index) => ({ element_index: index, element_token: `s:${index}`, frame: { x: 0, y: index * 20, w: 100, h: 20 }, ...element }));
  const hand = { async call(tool) {
    if (tool === "list_windows") return { structuredContent: { windows: [{ window_id: 1, pid: 10, app_name: "KakaoTalk.exe", title, is_on_screen: true, bounds: { x: 0, y: 0, width: 1000, height: 800 } }] } };
    if (tool === "get_window_state") return { structuredContent: { snapshot_id: "s", elements, tree_markdown: elements.map((e) => `- [${e.element_index}] ${e.role} "${e.label}"`).join("\n"), frame_scale: 1 }, content: [] };
    acts.push(tool);
    return { content: [{ type: "text", text: "ok" }], structuredContent: {} };
  } };
  return { asked, acts, write: (text) => { elements[0].value = text; }, desk: createDesk({ hand, settleMs: 1, free: () => free, ask: async (question) => { asked.push(question.kind); return yes; } }) };
};
test("desk: 시킨 보내기는 묻지 않고 누르고, '묻지 않고 바로 하기'를 끄면 묻는다", async () => {
  for (const [free, wish, title, times] of [[true, "김대리한테 내일 보자고 보내 줘", "김대리", 0], [false, "김대리한테 내일 보자고 보내 줘", "김대리", 1], [true, "내일 보자고 보내 줘", "김대리", 1]]) {
    const { asked, acts, desk } = chatDesk(free, title);
    desk.begin(null, wish);
    await desk.call("look", { window: 1 });
    await desk.call("click", { window: 1, element: 1, label: "전송" });
    assert.equal(asked.length, times, `${free} ${wish}`);
    assert.equal(acts.includes("click"), times === 0);
  }
});

test("desk: 허락받은 방에 이어서 보낼 때는 묻지 않지만, 비밀처럼 보이거나 먼저 보여 달라고 했으면 또 묻는다", async () => {
  const twice = async (wish, second) => {
    const { asked, write, desk } = chatDesk(true, "김대리", true);
    desk.begin(null, wish);
    for (const text of ["내일 봬요", second]) {
      write(text);
      await desk.call("look", { window: 1 });
      await desk.call("click", { window: 1, element: 1, label: "전송" });
    }
    return asked.length;
  };
  assert.equal(await twice("이거 보내 줘", "세 시예요"), 1);
  assert.equal(await twice("이거 보내 줘", "비밀번호: abc123"), 2);
  assert.equal(await twice("보내기 전에 보여 줘. 그리고 보내 줘", "세 시예요"), 2);
});
