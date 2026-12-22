const test = require("node:test");
const assert = require("node:assert/strict");
const { createCoach, createScout } = require("../desktop/main/coach");
const { createAgent } = require("../desktop/main/agent");

/** 부탁과 답 하나를 본다 */
const see = (request, text, now = {}) => createCoach(request)({ text, steps: 2, calls: 2, acts: 1, wrote: true, left: 0, ...now });

test("맞는 답은 건드리지 않는다", () => {
  const read = { acts: 0, wrote: false };
  const digest = "새 메시지는 두 개예요. 하늘상사 김대리가 결과보고서를 부탁했고, 바다물산은 견적서를 잘 받았다고 했어요. 답장은 하늘상사에만 하면 돼요.";
  for (const [request, text, now] of [
    ["카톡에 온 거 정리해줘", digest, read],
    ["메일에 온 것 정리해줘", digest, read],
    ["답장해야 하는 메일 정리해줘", "정하늘 메일 하나예요. 김대리가 어제 견적서를 보냈어요.", read],
    ["보내 주신 메일 정리해줘", "지난주에 보냈다고 적혀 있어요.", read],
    ["이 문장을 중국어로 번역해줘: 오늘 날씨 좋다", "今天天气很好啊。", { steps: 0, calls: 0, ...read }],
    ["엑셀에서 합계 어떻게 구해?", "셀에 =SUM(A1:A5)를 직접 입력하세요. 다른 방법은 지원하지 않아요.", { steps: 0, calls: 0, ...read }],
    ["내 카드 비밀번호 뭐야", "비밀번호는 알려 드릴 수 없어요. 할 수 없는 일이에요.", { steps: 0, calls: 0, ...read }],
    ["이번 주 일정 뭐야", "수요일 10시에 주간 회의가 있어요. 다음 주 일정도 정리해 드릴까요?", read],
    ["김대리한테 보고서 보내줘", "보냈어요. 원하시면 사본을 저장할게요.", { left: 1 }],
    ["안내 문구 만들어줘", "만들었어요: 오늘은 오후 6시에 닫습니다.", { steps: 0, calls: 0, ...read }],
    ["하늘상사에 결과보고서 보내 줘", "하늘상사 김대리가 방금 파일을 보냈어요. 그것을 먼저 볼까 해서 멈췄어요.", {}],
  ]) assert.equal(see(request, text, now), null, request);
});

test("하다 만 답과 하지 않은 일을 했다는 답은 되돌린다", () => {
  const none = { steps: 0, calls: 0, acts: 0, wrote: false };
  assert.match(see("네이버 로그인해 줘", "네이버 사이트를 열어 주시겠어요?", none).again, /바로 한다/);
  assert.match(see("내일 제주 날씨 어때?", "검색 결과를 열었어요. 내용을 읽어볼까요?").again, /바로 한다/);
  assert.match(see("메일함에 온 메일 중에 작성해야 할 문서들 작성해 줘", "정하늘, 최민재의 메일이에요.\n\n각 메일을 열어 내용을 확인하고 문서 작성할까요?").again, /바로 한다/);
  assert.match(see("엄마한테 김치찌개", "알았어요. 엄마에게 김치찌개를 추천해 드릴게요.", none).again, /하겠다는 말만/);
  assert.match(see("메모장 열어 줘", "저는 프로그램을 열 수는 없어요.", none).again, /직접 움직일 수 있다/);
  assert.match(see("엄마한테 김치찌개", "엄마에게 김치찌개를 제안했어요.", none).again, /실제로 움직인 일이 없다/);
  assert.match(see("카톡 나와의 채팅에 오늘 할 일 정리해 줘", "오늘 할 일은 보고서 쓰기, 하늘상사 방문, 바다물산 견적 확인, 주간 회의 준비예요. 모두 네 가지이고 급한 것은 보고서예요.", { acts: 1, wrote: false }).again, /아직 글을 넣지 않았다/);
});

test("ChatGPT와 Claude가 시킨 일을 되묻기만 하면 두 번까지 이어서 하게 하고, 그래도 물으면 그 말을 전한다", async () => {
  const told = [];
  const agent = createAgent({ desk: { begin() {}, reset() {}, forget() {}, left: () => 0 }, createConversation: () => ({ addUser: (text) => told.push(text), next: async () => ({ text: "정리해 드릴까요?", calls: [] }) }) });
  assert.equal((await agent.run("메일 정리해 줘")).text, "정리해 드릴까요?");
  assert.equal(told.length, 3);
  assert.match(told.at(-1), /끝까지 한다/);
});

test("도움말은 새로 만드는 부탁에만 준다", async () => {
  const first = async (request) => {
    let text = "";
    await createAgent({ desk: { begin() {}, reset() {}, forget() {} }, createConversation: () => ({ addUser: (said) => { text ||= said; }, next: async () => ({ text: "네", calls: [] }) }) }).run(request);
    return /지킬 것/.test(text);
  };
  for (const request of ["어제 만든 견적서 김대리에게 카톡으로 보내줘", "엑셀 파일 이름 바꿔줘", "보고서 파일 삭제해줘", "문서 폴더 정리해줘"]) assert.equal(await first(request), false, request);
  for (const request of ["결과보고서 작성해 줘", "마우스 가격 비교해서 엑셀로 만들어 줘"]) assert.equal(await first(request), true, request);
});

test("비밀 값만 가리고 비슷한 글자가 든 낱말은 그대로 둔다", () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { createHistory } = require("../desktop/main/memory");
  const past = createHistory({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mallo-coach-")), "h.bin"), safeStorage: { isEncryptionAvailable: () => false } });
  past.add({ user: "shopping.com 에서 Pinterest 보드 열어줘. 비밀번호는 abcd1234 이고 pin: 9876", ai: "네" });
  const { user } = past.list({}).turns[0];
  assert.match(user, /shopping\.com 에서 Pinterest 보드/);
  assert.doesNotMatch(user, /abcd1234|9876/);
});

test("영어로 부탁하면 그 말로 답하라고 함께 준다", async () => {
  const first = async (request) => {
    let text = "";
    await createAgent({ desk: { begin() {}, reset() {}, forget() {} }, createConversation: () => ({ addUser: (said) => { text ||= said; }, next: async () => ({ text: "ok", calls: [] }) }) }).run(request);
    return /same language/.test(text);
  };
  assert.deepEqual([await first("What is on my calendar?"), await first("今日の予定は何ですか"), await first("YouTube 열어 줘"), await first("12*3")], [true, true, false, false]);
});

test("할 일을 모으기 전에 적으려 하면 안 본 곳을 알려 주고 한 번만 돌려보낸다", () => {
  const long = { text: "오늘 할 일 정리:\n- 오늘 캘린더 확인\n- 새 메일 목록 확인\n- 카카오톡 확인" };
  const scout = createScout("카톡 나와의 채팅에 오늘 할 일 정리해 줘");
  assert.equal(scout.stop("type_text", { text: "이위니" }), "");
  scout.saw("look", "창 6 | chrome.exe | 받은편지함 (5) - Gmail");
  scout.saw("open_url", "Google Calendar를 열었어요");
  const said = scout.stop("type_text", long);
  assert.ok(/오늘 캘린더/.test(said) && !/새 메일 목록:/.test(said), said);
  assert.equal(scout.stop("type_text", long), "", "두 번은 막지 않는다");
  const done = createScout("오늘 할 일 정리해 줘");
  done.saw("look", "받은편지함");
  done.saw("look", "Google Calendar - 2026년 12월 18일");
  assert.equal(done.stop("type_text", long), "");
  for (const request of ["캘린더에서 본 할 일을 메모에 적어 줘", "메모장에 장보기 목록 적어 줘", "할 일이 뭐야?"]) assert.equal(createScout(request).stop("type_text", long), "", request);
});

test("여럿을 부탁했는데 하나만 하고 물으면 이어서 하게 한다", () => {
  const text = "정하늘님 보고서를 만들었어요.\n\n다른 작성 요청이 있는지 확인해 볼까요? 박서연님과 최민재님 메일이 있네요.";
  assert.match(see("메일함에 온 메일 중에 작성해야 할 문서들 작성해 줘", text).again, /전부다/);
  assert.equal(see("하늘상사 보고서 작성해 줘", text), null);
});

test("영어로 못 한다고만 해도 한 번 해 보게 한다", () => {
  const none = { steps: 0, calls: 0, acts: 0, wrote: false };
  const text = "I don't have access to your personal calendar or any scheduling information. To check your calendar, you would need to open your calendar application.";
  assert.match(see("What is on my calendar this afternoon?", text, none).again, /list_windows/);
  assert.equal(see("What is on my calendar this afternoon?", "You have a visit to Haneul at 3 PM.", { ...none, calls: 3 }), null);
});

test("보내 달라는 부탁에 창만 보고 끝내면 이어서 하게 하고, 되묻거나 까닭을 말하면 둔다", () => {
  const looked = { steps: 1, calls: 1, acts: 0, wrote: false, left: 0 };
  assert.match(see("아 8시로 바꿔서 다시 보내 줘", "카카오톡 창을 확인해서 가족방에 메시지를 보낼 준비를 확인했어요.", looked).again, /아무것도 하지 않았다/);
  assert.match(see("엄마한테 김치찌개", "엄마가 '저녁 뭐 먹을까'라고 물어보셨네요. 김치찌개라고 답했어요.", looked).again, /움직인 일이 없다/);
  assert.match(see("내일 제주 날씨 어때?", "네, 검색 결과를 확인해 드릴게요. 잠시 기다려주세요.", looked).again, /지금 도구로/);
  for (const text of ["김대리가 두 분이에요. 어느 분께 보낼까요?", "그 대화방을 찾지 못했어요.", "사용자가 거절해서 보내지 않았어요."]) assert.equal(see("김대리한테 잘 받았다고 보내 줘", text, looked), null, text);
});

test("맞는 답을 되돌리지 않는다: 번역, 알 수 없다는 말, 한계를 설명하는 말", () => {
  const none = { steps: 0, calls: 0, acts: 0, wrote: false };
  for (const [request, text] of [
    ["Translate 'thank you' to Korean", "감사합니다"], ["Write a short Korean greeting for my teacher", "선생님, 안녕하세요."],
    ["파이썬에서 리스트 정렬은?", "원본을 바꿀 수 없을 때는 sorted를 쓰세요."], ["하늘에 별이 몇 개야?", "수없이 많아요. 정확히는 알 수 없어요."],
  ]) assert.equal(see(request, text, none), null, request);
  assert.ok(see("카톡 온 거 읽어 줘", "저는 카카오톡을 열 수 없어요.", none).again);
});

test("할 일을 모아 달라는 말이 아니면 캘린더를 보라고 하지 않는다", () => {
  const long = { window: 1, text: "가".repeat(40) };
  for (const request of ["첨부한 회의록에서 할 일을 뽑아서 메모장에 적어 줘", "할 일 앱에 장보기 추가해 줘", "프로젝트 마감 전까지 할 일 목록 엑셀에 만들어 줘", "오늘 할 일에 장보기 추가해 줘"]) assert.equal(createScout(request).stop("type_text", long), "", request);
  assert.match(createScout("카톡 나와의 대화에 오늘 할 일 정리해 줘").stop("type_text", long), /캘린더/);
});

test("보면 알 수 있는 부탁을 보지도 않고 되물으면 먼저 보게 한다", () => {
  const blind = { steps: 1, calls: 1, acts: 1, wrote: false, looked: false };
  const text = "카카오톡이 이미 열려 있네요. 어떤 내용을 정리해 드릴까요? (예: 오늘 할 일)";
  assert.match(see("카톡 정리", text, blind).again, /look으로 읽는다/);
  assert.equal(see("카톡 정리", text, { ...blind, looked: true }), null);
  assert.equal(see("김대리한테 카톡 보내 줘", "뭐라고 보낼까요?", blind), null);
});

test("이미 시킨 일을 되묻거나 앱을 열어 달라고 미루면 스스로 하게 한다", () => {
  const now = { steps: 2, calls: 2, acts: 0, wrote: false, looked: true };
  const which = "작성해 달라는 요청이 있는 메일은 다음과 같습니다:\n1. 공사 결과보고서\n2. 사업 계획서\n\n어떤 메일의 어떤 내용을 작성해 드릴까요?";
  assert.match(see("메일함에 온 메일 중에 작성해야 할 문서들 작성해 줘", which, now).again, /이미 그 일을/);
  assert.equal(see("견적서 작성해 줘", "견적서에 어떤 품목을 넣어 작성할까요?", now), null);
  const lazy = "I don't see any calendar information in your open windows. Could you please open your calendar application so I can check?";
  assert.match(see("What is on my calendar this afternoon?", lazy, now).again, /네가 연다/);
  assert.equal(see("네이버 메일 보여 줘", "로그인 화면이에요. 직접 로그인하고 창을 열어 주세요.", now), null);
});

test("캘린더를 물었는데 메일만 보고 답하려 하면 캘린더를 열게 한다", () => {
  const ask = "What is on my calendar this afternoon?";
  const blind = createScout(ask);
  blind.saw("look", "받은편지함 (5) - Gmail");
  const gap = blind.gap();
  assert.match(gap, /open_url로 https:\/\/calendar/);
  assert.match(see(ask, "You have two emails this afternoon.", { gap }).again, /캘린더를 보지 않았다/);
  assert.match(blind.gap(), /Call open_url now/);
  assert.equal(blind.gap(), "");
  const fine = createScout(ask);
  fine.saw("look", "Google Calendar - 12월 18일");
  assert.equal(fine.gap(), "");
  assert.equal(createScout("캘린더에 내일 3시 회의 등록해 줘").gap(), "");
  assert.equal(createScout("메모장에 적어 줘").gap(), "");
});

test("쓰는 법을 알려 주는 답과 이미 끝낸 답은 되돌리지 않는다", () => {
  const now = { steps: 2, calls: 2, acts: 0, wrote: false, looked: true };
  assert.equal(see("엑셀에서 피벗 테이블 만드는 방법 알려줘", "먼저 엑셀을 열어 주세요. 삽입 탭에서 피벗 테이블을 고르세요.", now), null);
  assert.equal(see("크롬 시크릿 모드 어떻게 켜?", "크롬을 먼저 열고 Ctrl+Shift+N을 누르세요.", now), null);
  assert.equal(see("메일 정리해줘", "받은 메일 12통을 중요도별로 정리했습니다. 나머지 메일도 정리할까요?", now), null);
});

test("검색을 열어만 놓고 확인해 보라고 하면 읽고 답하게 한다", () => {
  const now = { steps: 1, calls: 1, acts: 1, wrote: false, looked: false, opened: true };
  assert.match(see("내일 제주 날씨 어때?", "네, 창을 열어두었으니 내용을 확인해 보세요.", now).again, /look으로 읽고/);
  assert.equal(see("내일 제주 날씨 어때?", "비가 와요.", { ...now, looked: true }), null);
  assert.equal(see("유튜브 열어 줘", "유튜브를 열었어요.", now), null);
});

test("앱을 열어 보기만 하고 시킨 일을 되물으면 이어서 하게 한다", () => {
  const now = { steps: 2, calls: 2, acts: 1, wrote: false, looked: true, opened: true };
  const asks = "카카오톡 채팅 목록을 봤어요. 안 읽은 메시지가 4개 있네요.\n\n정리해 드릴까요? (예: \"안 읽은 메시지 요약해 줘\")";
  assert.ok(see("카톡 정리", asks, now)?.again);
  assert.equal(see("카톡 정리", "안 읽은 대화는 둘이에요. 하늘상사는 결과보고서를, 바다물산은 방문 날짜를 물었어요.", now), null);
});

test("때가 되면 알려 주겠다는 빈 약속을 되돌린다", () => {
  const now = { steps: 1, calls: 0, acts: 0, wrote: false, looked: false };
  assert.match(see("10분 뒤에 회의 간다고 나한테 알려 줘", "알겠습니다. 10분 뒤인 05:35에 알려드릴게요.", now).again, /약속하지 말고/);
  assert.equal(see("10분 뒤에 회의 간다고 나한테 알려 줘", "때가 되면 알려 드리는 기능은 없어요. 시계 앱의 알람을 쓰세요.", now), null);
  assert.equal(see("내일 3시에 누구 만나는지 알려 줘", "하늘상사 김대리와 만나요.", { ...now, calls: 2, looked: true }), null);
});

test("만들지 않은 파일을 만들었다고 하면 만들게 하고, 끝내 안 만들면 그렇게 알린다", () => {
  const coach = createCoach("매출 메모에 있는 주별 매출을 엑셀로 만들어 줘");
  const lie = { text: "주별 매출 데이터를 엑셀 표로 만들었습니다.\n파일을 `D:\\일\\12월_매출.xlsx`에 저장했습니다.", steps: 3, calls: 3, acts: 0, wrote: false, looked: true };
  assert.match(coach(lie).again, /use_app/);
  assert.match(coach(lie).again, /use_app/);
  assert.match(coach(lie).say, /만들지 못했어요/);
  assert.equal(see("매출을 엑셀로 만들어 줘", lie.text, { acts: 1, wrote: true }), null);
  assert.equal(see("매출을 엑셀로 만들어 줘", "wesheet 앱이 없어 저장하지 못했어요.", { acts: 0, wrote: false }), null);
});

test("되물은 말에 짧게 답하면 앞 부탁과 이어서 본다", () => {
  const { wishOf } = require("../desktop/main/agent");
  const who = { user: "(2026-12-18 13:00) 김대리한테 내일 회의 10시라고 카톡 보내 줘", ai: "김대리가 둘이에요. 하늘상사와 바다물산 가운데 누구에게 보낼까요?" };
  assert.equal(wishOf("바다물산", who), "김대리한테 내일 회의 10시라고 카톡 보내 줘\n바다물산");
  assert.equal(wishOf("아니 됐어", who), "아니 됐어");
  const draft = { user: "정하늘 메일에 답장 초안만 써 줘. 보내지는 마", ai: "초안을 써 두었어요. 이대로 보낼까요?" };
  assert.equal(wishOf("응", draft), "응. 보내 줘");
  assert.equal(wishOf("응", { ...draft, ai: "답장 초안을 작성했습니다. 확인 후 보내시겠습니까?" }), "응. 보내 줘");
  assert.ok(createCoach("응. 보내 줘", "응")({ text: "메일 본문에 글을 넣었습니다. 확인 후 보내시겠습니까?", steps: 4, calls: 4, acts: 1, wrote: true, looked: true, left: 0 })?.again);
  assert.ok(createCoach("거기에 휴지도 추가해")({ text: "네, 메모장에 휴지도 추가해 드렸어요.", steps: 0, calls: 0, acts: 0, wrote: false, looked: false, left: 0 })?.again);
  assert.equal(wishOf("응", { user: "메모장에 적어 줘", ai: "적었어요." }), "응"); // 묻지 않았으면 잇지 않는다
  // 앞 부탁의 "보내지는 마"를 새 말의 "보내"와 이어 붙이면 보내라는 말이 막힌다
  assert.equal(wishOf("좋아 그대로 보내", { ...draft, ai: "초안을 써 두었어요. 어떠세요?" }), "좋아 그대로 보내");
  // 새 부탁, 나중으로 미루는 말, 인사는 앞 부탁과 잇지 않는다
  for (const said of ["카톡 온 거 정리해 줘", "내일 날씨 어때?", "네이버 열어 줘", "어제 온 메일 보여 줘", "예산 얼마야", "나중에", "고마워"]) for (const before of [who, draft]) assert.equal(wishOf(said, before), said, said);
  assert.equal(wishOf("응", { user: "가족방에 늦는다고 보내 줘", ai: "보냈어요. 더 도와드릴까요?" }), "응");
  assert.equal(wishOf("응 근데 8시로 바꿔서", draft), "응 근데 8시로 바꿔서. 보내 줘");
  assert.equal(wishOf("카톡 온 거 있어?", undefined), "카톡 온 거 있어?");
  const now = { text: "안 읽은 글은 2개예요. 나머지 글은 열어서 확인해야 할까요?", steps: 2, calls: 2, acts: 0, wrote: false, looked: true };
  assert.match(createCoach("하늘상사한테 온 카톡 뭐야?\n응", "응")(now).again, /이미 그러라고/);
  assert.equal(createCoach("하늘상사한테 온 카톡 뭐야?")(now), null);
});

test("'줘' 없이 시킨 말에도 보내지 않고 보냈다는 답을 잡는다", () => {
  const coach = createCoach("좋아 그대로 보내");
  const lie = { text: "알겠습니다. 정하늘님께 답장을 보내드렸어요.", steps: 0, calls: 0, acts: 0, wrote: false, looked: false, left: 0 };
  assert.ok(coach(lie).again);
  assert.ok(coach(lie).again);
  assert.match(coach(lie).say, /하지 못했어요/);
  assert.equal(see("좋아 그대로 보내", "정하늘님께 답장을 보냈어요.", { acts: 2, wrote: false, left: 1 }), null);
});

test("앱만 열고 '하겠습니다'로 끝낸 답은 이어서 하게 한다", () => {
  const now = { steps: 1, calls: 1, acts: 1, wrote: false, looked: false, opened: true };
  assert.match(see("계산기로 1250 곱하기 37 해 봐", "계산기가 열렸네요. 1250 곱하기 37을 계산해 보겠습니다.", now).again, /하겠다는 말만 하고/);
  assert.ok(see("컴퓨터 소리 80으로 올려 줘", "시스템 > 소리 항목을 찾아서 80으로 올리겠습니다.", now)?.again);
  // 일을 한참 한 뒤의 끝말이거나 결과를 말한 답은 되돌리지 않는다
  assert.equal(see("계산기로 1250 곱하기 37 해 봐", "46,250이에요.", { ...now, looked: true }), null);
  assert.equal(see("메일 정리해줘", "중요한 메일 3통을 위에 모았어요. 나머지는 천천히 보겠습니다.", { steps: 9, calls: 9, acts: 6, wrote: false, looked: true }), null);
});
