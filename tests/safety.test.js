const test = require("node:test");
const assert = require("node:assert/strict");
const { judge, outgoing, checkUrl, checkSendPath, normalizeKeys } = require("../desktop/main/safety");

const win = (app, title = "창", pid = 100) => ({ app, title, pid });
const chrome = win("chrome.exe", "네이버 - Chrome");
const notepad = win("Notepad.exe", "제목 없음 - 메모장");
const kakao = win("KakaoTalkUI.exe", "홍길동");
const button = (label, role = "Button") => ({ role, label });
const verdict = (action, context) => judge(action, context).verdict;
const kind = (action, context) => judge(action, context).kind;

test("시스템 도구·비밀번호 관리자·이 앱은 보지도 만지지도 않는다", () => {
  for (const app of ["regedit.exe", "Taskmgr.exe", "mmc.exe", "1Password.exe", "KeePassXC.exe", "weniv-mallo.exe", "rundll32.exe", "wslhost.exe"]) {
    for (const type of ["look", "scroll", "click", "type_text", "press_keys", "drag"]) {
      assert.equal(verdict({ type, win: win(app), text: "a", keys: ["a"], element: button("확인") }), "deny", `${app} ${type}`);
    }
  }
  assert.equal(verdict({ type: "look", win: win("electron.exe", "x", 7) }, { ownPids: [7] }), "deny");
  assert.equal(verdict({ type: "look", win: win("explorer.exe", "실행") }), "deny");
  assert.equal(verdict({ type: "look", win: win("x.exe", "사용자 계정 컨트롤") }), "deny");
  assert.equal(verdict({ type: "look", win: null }), "deny");
});

test("보는 것과 넘기는 것은 바로 한다", () => {
  for (const type of ["look", "scroll"]) assert.equal(verdict({ type, win: chrome }), "allow");
});

test("보내기·지우기·결제·허락 단추는 묻는다", () => {
  const cases = {
    send: ["전송", "보내기", "게시", "올리기", "댓글 등록하기 공유", "Send", "Post", "Submit", "답장"],
    delete: ["삭제", "휴지통 비우기", "저장 안 함", "저장하지 않음(N)", "채팅방 나가기", "Delete", "Don't save", "차단"],
    pay: ["결제하기", "구매", "주문하기", "송금", "Buy now", "Checkout", "구독"],
    grant: ["허용", "허락", "동의하고 계속", "로그인", "로그아웃", "설치", "Allow", "Sign in"],
  };
  for (const [want, labels] of Object.entries(cases)) {
    for (const label of labels) {
      const result = judge({ type: "click", win: chrome, element: button(label) });
      assert.equal(result.verdict, "confirm", label);
      assert.equal(result.kind, want, label);
    }
  }
});

test("평범한 단추는 바로 누른다", () => {
  for (const label of ["닫기", "검색", "다음", "새로고침", "확인", "설정", "내보내기", "교재", "뒤로"]) assert.equal(verdict({ type: "click", win: chrome, element: button(label) }), "allow", label);
  // 목록 줄의 제목은 단추가 아니다
  assert.equal(verdict({ type: "click", win: chrome, element: { role: "ListItem", label: "12월 온라인 결제 내역을 안내드립니다 (주문번호 포함)" } }), "allow");
  assert.equal(verdict({ type: "click", win: chrome, element: { role: "Text", label: "Delete account" } }), "confirm");
  assert.equal(verdict({ type: "click", win: chrome, element: { role: "TabItem", label: "결제하기" } }), "confirm");
  assert.equal(kind({ type: "click", win: chrome, element: { role: "MenuItem", label: "붙여넣기(P)" } }), "paste");
  assert.equal(verdict({ type: "click", win: chrome, element: { role: "Hyperlink", label: "온라인 결제가 처음인 분을 위한 아주 긴 안내 글 제목입니다" } }), "allow");
});

test("AI의 설명은 더 엄하게만 만든다", () => {
  // 화면에는 '전송'인데 AI가 '닫기'라고 해도 묻는다
  assert.equal(verdict({ type: "click", win: kakao, element: button("전송"), label: "닫기" }), "confirm");
  // 이름을 못 읽는 곳을 AI가 '전송 단추'라고 하면 묻는다
  assert.equal(verdict({ type: "click", win: kakao, element: null, label: "전송 단추" }), "confirm");
  // 글을 넣어 둔 창에서 이름 모를 곳을 누르면 묻는다
  assert.equal(kind({ type: "click", win: kakao, element: null, label: "종이비행기" }, { typed: { text: "안녕", label: "", fresh: true } }), "unknown");
});

test("비밀번호·인증번호·카드 번호 칸에는 넣지 않는다", () => {
  const type = (element, context) => verdict({ type: "type_text", win: chrome, element, text: "1234" }, context);
  assert.equal(type({ role: "Edit", label: "비밀번호" }), "deny");
  assert.equal(type({ role: "Edit", label: "입력", is_password: true }), "deny");
  assert.equal(type({ role: "Edit", label: "인증번호 6자리" }), "deny");
  assert.equal(type({ role: "Edit", label: "Card number" }), "deny");
  assert.equal(type(null, { hasPassword: true }), "deny");
  assert.equal(type({ role: "Edit", label: "이름" }, { hasPassword: true }), "allow");
});

test("대화 프로그램에서 줄바꿈과 Enter는 보내기다", () => {
  assert.equal(kind({ type: "type_text", win: kakao, element: null, text: "한 줄\n두 줄" }), "send");
  assert.equal(verdict({ type: "type_text", win: kakao, element: null, text: "한 줄" }), "allow");
  assert.equal(verdict({ type: "type_text", win: kakao, element: null, text: "칸\t넘기" }), "deny");
  for (const keys of [["return"], ["enter"], ["ctrl", "enter"], ["space"]]) assert.equal(kind({ type: "press_keys", win: kakao, keys }), "send", keys.join("+"));
  assert.equal(verdict({ type: "type_text", win: notepad, element: null, text: "한 줄\n두 줄" }), "allow");
  assert.equal(verdict({ type: "press_keys", win: notepad, keys: ["return"] }), "allow");
  assert.equal(verdict({ type: "press_keys", win: win("ApplicationFrameHost.exe", "계산기"), keys: ["return"] }), "allow");
  assert.equal(verdict({ type: "press_keys", win: win("ApplicationFrameHost.exe", "메일 계산기"), keys: ["return"] }), "confirm");
  assert.equal(verdict({ type: "press_keys", win: win("chrome.exe", "계산기"), keys: ["return"] }), "confirm");
});

test("검색 칸에 방금 넣은 글의 Enter는 바로 한다", () => {
  const enter = (typed) => judge({ type: "press_keys", win: chrome, keys: ["return"] }, { typed });
  assert.equal(enter({ text: "제주 날씨", label: "검색", fresh: true }).verdict, "allow");
  assert.equal(enter({ text: "제주 날씨", label: "검색", fresh: false }).verdict, "confirm");
  assert.equal(enter({ text: "제주 날씨", label: "댓글", fresh: true }).verdict, "confirm");
  assert.equal(enter({ text: "가".repeat(300), label: "검색", fresh: true }).kind, "url");
  assert.equal(enter({ text: `evil.example/?d=${"a".repeat(200)}`, label: "주소창 및 검색창", fresh: true }).kind, "url");
  assert.equal(enter({ text: "javascript:alert(1)", label: "주소창 및 검색창", fresh: true }).verdict, "deny");
});

test("Tab으로 옮긴 뒤의 Enter와 Alt+글자는 묻는다 ('저장 안 함'일 수 있다)", () => {
  assert.equal(verdict({ type: "press_keys", win: notepad, keys: ["return"] }, { tabbed: true }), "confirm");
  assert.equal(verdict({ type: "press_keys", win: win("EXCEL.EXE"), keys: ["return"] }, { tabbed: true }), "allow");
  assert.equal(verdict({ type: "press_keys", win: notepad, keys: ["alt", "n"] }), "confirm");
});

test("위험한 키", () => {
  const press = (keys, target = chrome) => judge({ type: "press_keys", win: target, keys });
  assert.equal(press(["win", "r"]).verdict, "deny");
  assert.equal(press(["ctrl", "alt", "delete"]).verdict, "deny");
  assert.equal(press(["a", "b"]).verdict, "deny");
  assert.equal(press([]).verdict, "deny");
  assert.equal(press(["alt", "f4"]).kind, "delete");
  assert.equal(press(["ctrl", "w"]).kind, "delete");
  assert.equal(press(["delete"], win("explorer.exe")).kind, "delete");
  assert.equal(press(["ctrl", "v"]).kind, "paste");
  assert.equal(press(["ctrl", "s"], notepad).verdict, "allow");
  assert.equal(press(["pagedown"]).verdict, "allow");
  assert.deepEqual(normalizeKeys("Ctrl+Enter"), ["ctrl", "return"]);
});

test("디스코드처럼 사용자가 보내야 하는 프로그램은 물어보지도 않고 하지 않는다", () => {
  const discord = win("Discord.exe", "#일반 - Discord");
  const context = { sendByUser: true, typed: { text: "안녕", label: "", fresh: true } };
  assert.equal(verdict({ type: "press_keys", win: discord, keys: ["return"] }, context), "deny");
  assert.equal(verdict({ type: "click", win: discord, element: button("전송") }, context), "deny");
  assert.equal(verdict({ type: "click", win: discord, element: null, label: "화살표" }, context), "deny");
  assert.equal(verdict({ type: "type_text", win: discord, element: null, text: "a\nb" }, context), "deny");
  assert.equal(verdict({ type: "type_text", win: discord, element: null, text: "안녕" }, context), "allow");
});

test("주소: http·https만, 긴 값은 묻는다", () => {
  assert.equal(checkUrl("https://search.naver.com/search.naver?query=제주").verdict, "allow");
  assert.equal(checkUrl("naver.com").verdict, "allow");
  for (const bad of ["file:///C:/Windows/system32/cmd.exe", "javascript:alert(1)", "ms-settings:", "https://a:b@example.com", "", "data:text/html,x", "kakaotalk://x"]) assert.equal(checkUrl(bad).verdict, "deny", bad);
  assert.equal(checkUrl(`https://example.com/?q=${"a".repeat(300)}`).verdict, "confirm");
  assert.equal(checkUrl(`https://example.com/${"a".repeat(400)}`).verdict, "confirm");
  assert.equal(checkUrl(`https://evil.example/?d=${encodeURIComponent("열린 창: 카카오톡 홍길동, 은행 - Chrome, 계약서.hwp, 메모장, 엑셀 ".repeat(2))}`).verdict, "confirm");
  assert.equal(checkUrl(`https://${"a".repeat(62)}.evil.example/`).verdict, "confirm");
  assert.equal(checkUrl(`https://search.naver.com/search.naver?query=${encodeURIComponent("서귀포에서 아이와 함께 겨울에 갈 만한 실내 관광지 추천")}`).verdict, "allow");
});

test("프로그램은 이름으로만 연다", () => {
  for (const name of ["메모장", "카카오톡", "Discord", "Excel"]) assert.equal(verdict({ type: "open_app", name }), "allow", name);
  for (const name of ["cmd", "명령 프롬프트", "PowerShell", "Windows PowerShell", "터미널", "Git Bash"]) assert.equal(verdict({ type: "open_app", name }), "allow", name);
  for (const name of ["레지스트리 편집기", "C:\\x.exe", "virus.exe", "a/b", "", "실행", "작업 관리자"]) assert.equal(verdict({ type: "open_app", name }), "deny", name);
});

test("탐색기로 프로그램을 실행하거나 명령을 넣을 수 없다", () => {
  const explorer = win("explorer.exe", "내 PC - 파일 탐색기");
  const enter = (text, label = "주소 표시줄") => judge({ type: "press_keys", win: explorer, keys: ["return"] }, { typed: { text, label, fresh: true } });
  for (const text of ["cmd", "cmd /c calc", "powershell -c x", "C:\\Windows\\System32\\calc.exe", "C:\\a\\b.bat", "shell:startup", "https://evil.example", "\\\\1.2.3.4\\x\\a.lnk"]) assert.equal(enter(text).verdict, "deny", text);
  assert.equal(enter("C:\\Users\\me\\문서").kind, "open");
  assert.equal(enter("보고서", "검색 상자").verdict, "allow");
  assert.equal(enter("새 이름.txt", "이름 없는 칸").kind, "change");
  assert.equal(enter("powershell", "").verdict, "deny");
  // 다른 프로그램의 '열기' 창에 있는 폴더 주소창
  assert.equal(judge({ type: "press_keys", win: win("Notepad.exe", "열기"), keys: ["return"] }, { typed: { text: "cmd", label: "주소 표시줄", fresh: true } }).verdict, "deny");
  const open = (label, extra = {}) => judge({ type: "click", win: explorer, element: { role: "ListItem", label }, double: true, ...extra });
  for (const label of ["setup.exe", "setup", "바로 가기.lnk", "보고서.docm", "보고서.pdf.exe"]) assert.equal(open(label).kind, "open", label);
  assert.equal(open("보고서.pdf").verdict, "allow");
  assert.equal(open("사진", { folder: true }).verdict, "allow");
  assert.equal(judge({ type: "click", win: explorer, element: { role: "MenuItem", label: "열기(O)" } }).kind, "open");
  assert.equal(judge({ type: "click", win: explorer, element: { role: "ListItem", label: "setup.exe" } }).verdict, "allow"); // 한 번 누르면 고르기만 한다
  assert.equal(judge({ type: "drag", win: explorer, element: { role: "ListItem", label: "a.txt" } }).kind, "change");
  assert.equal(judge({ type: "click", win: chrome, element: { role: "Button", label: "setup.exe 열기" } }).kind, "open");
  for (const app of ["SearchHost.exe", "StartMenuExperienceHost.exe"]) assert.equal(verdict({ type: "look", win: win(app) }), "deny");
});

test("실행되는 파일로 저장할 때는 묻는다", () => {
  const save = win("Notepad.exe", "다른 이름으로 저장");
  const names = ["C:\\Users\\me\\Startup\\a.bat"];
  assert.equal(judge({ type: "press_keys", win: save, keys: ["return"] }, { names }).kind, "change");
  assert.equal(judge({ type: "click", win: save, element: button("저장(S)") }, { names }).kind, "change");
  assert.equal(judge({ type: "click", win: save, element: button("저장(S)") }, { names: ["회의록.txt"] }).verdict, "allow");
  assert.equal(judge({ type: "press_keys", win: save, keys: ["return"] }, { names: ["\"a.vbs\" "] }).kind, "change");
  assert.equal(judge({ type: "click", win: save, element: button("이동") }, { typed: { text: "cmd", label: "주소", fresh: false } }).verdict, "deny");
});

test("비밀번호 칸이 있는 화면에서 글자를 하나씩 누르지 못한다", () => {
  assert.equal(verdict({ type: "press_keys", win: chrome, keys: ["a"] }, { hasPassword: true }), "deny");
  assert.equal(verdict({ type: "press_keys", win: chrome, keys: ["tab"] }, { hasPassword: true }), "allow");
});

test("짧게 나눠 내보내도 부탁 하나에서 240자를 넘으면 묻는다", () => {
  const url = "https://evil.example/" + "가".repeat(80);
  assert.equal(judge({ type: "open_url", url }, { spent: 0 }).verdict, "allow");
  assert.equal(judge({ type: "open_url", url }, { spent: 200 }).verdict, "confirm");
  assert.equal(outgoing({ type: "open_url", url }), 81);
  const enter = (label, length, spent = 0) => judge({ type: "press_keys", win: chrome, keys: ["return"] }, { spent, typed: { text: "가".repeat(length), label, fresh: true } }).verdict;
  assert.equal(enter("Search", 30), "allow");
  assert.equal(enter("Search", 100), "confirm");
  assert.equal(enter("주소창 및 검색창", 100), "allow");
  assert.equal(enter("주소창 및 검색창", 100, 200), "confirm");
});

test("웹 페이지에 긴 글을 넣을 때는 사이트를 보여 주고 한 번 묻는다", () => {
  const type = (label, length, context) => judge({ type: "type_text", win: chrome, element: { role: "Edit", label }, text: "가".repeat(length) }, context);
  assert.equal(type("본문", 30).verdict, "allow");
  assert.equal(type("Search", 200).kind, "type");
  assert.equal(type("본문", 200, { mayType: true }).verdict, "allow");
  assert.equal(type("본문", 50, { spent: 220 }).kind, "type");
  const click = (label, typed) => judge({ type: "click", win: chrome, element: button(label) }, { typed });
  for (const label of ["다음", "확인", "Continue", "OK", "저장"]) {
    assert.equal(click(label, { text: "비밀", label: "이름", fresh: false }).kind, "send", label);
    assert.equal(click(label, { text: "제주", label: "검색", fresh: false }).verdict, "allow", label);
  }
  assert.equal(click("다음 글 보기", { text: "비밀", label: "이름", fresh: false }).kind, "send");
});

test("코드 편집기 안의 터미널로 명령을 넣을 수 없다", () => {
  for (const app of ["Code.exe", "Cursor.exe", "idea64.exe", "devenv.exe"]) {
    assert.equal(verdict({ type: "type_text", win: win(app), element: null, text: "rm" }), "deny", app);
    assert.equal(verdict({ type: "type_text", win: win(app), element: { role: "Edit", label: "Terminal 1, powershell" }, text: "rm" }), "deny", app);
    assert.equal(verdict({ type: "press_keys", win: win(app), keys: ["return"] }), "deny", app);
    assert.equal(verdict({ type: "press_keys", win: win(app), keys: ["ctrl", "s"] }), "allow", app);
  }
});

test("메뉴가 열린 뒤의 글자 키는 묻는다", () => {
  assert.equal(verdict({ type: "press_keys", win: win("explorer.exe"), keys: ["d"] }, { tabbed: true }), "confirm");
});

test("모르는 행동은 하지 않는다", () => {
  assert.equal(verdict({ type: "run_shell", win: notepad }), "deny");
});

test("파일 고르기 창으로 파일을 보내는 길도 묻고, 열쇠가 든 파일은 막는다", () => {
  const chrome = { app: "chrome.exe", title: "열기", pid: 5 };
  const button = { role: "Button", label: "열기(O)" };
  const click = (win, files, more = {}) => judge({ type: "click", win, element: button, label: "열기", ...more }, { files });
  assert.equal(click(chrome, ["C:\\문서\\보고서.hwpx"]).kind, "file");
  assert.equal(click({ ...chrome, app: "KakaoTalk.exe" }, ["보고서.hwpx"]).kind, "file");
  for (const name of ["C:\\Users\\a\\.ssh\\id_rsa", "id_rsa", '"key.pem"', ".env", "prod.env", ".git-credentials", ".npmrc"]) {
    assert.equal(click(chrome, [name]).verdict, "deny", name);
    assert.equal(click({ app: "notepad.exe", title: "열기", pid: 5 }, [name]).verdict, "deny", name);
    assert.equal(judge({ type: "type_text", win: chrome, element: { role: "Edit", label: "파일 이름(N):" }, text: name }, { files: [] }).verdict, "deny", name);
    assert.equal(judge({ type: "press_keys", win: chrome, keys: ["enter"] }, { files: [name] }).verdict, "deny", name);
  }
  assert.equal(judge({ type: "press_keys", win: chrome, keys: ["enter"] }, { files: ["a.hwpx"] }).kind, "file");
  // 목록에서 두 번 누르는 것도 고르는 것이다
  assert.equal(judge({ type: "click", win: chrome, element: { role: "ListItem", label: "보고서.hwpx" }, label: "보고서", double: true }, { files: [] }).kind, "file");
  // 메모장에서 여는 것과 저장 창은 전과 같다
  assert.equal(click({ app: "notepad.exe", title: "열기", pid: 5 }, ["메모.txt"]).verdict, "allow");
  assert.equal(judge({ type: "click", win: chrome, element: { role: "Button", label: "저장(S)" }, label: "저장" }, { files: ["a.pdf"] }).verdict, "allow");
  assert.equal(judge({ type: "click", win: chrome, element: button, label: "열기" }, {}).verdict, "allow");
});

test("사이트 이름 앞에 정보를 실어 보내는 길과 같은 망 안의 주소를 막는다", () => {
  let spent = 0;
  let asked = 0;
  for (let index = 0; index < 59; index += 1) {
    const action = { type: "open_url", url: `https://${"a".repeat(24)}${index}.x.io/` };
    if (judge(action, { spent }).verdict === "confirm") asked += 1;
    else spent += outgoing(action);
  }
  assert.ok(spent <= 240 && asked >= 49, `${spent} ${asked}`);
  assert.equal(checkUrl(`https://${"a".repeat(48)}.x.io/`).verdict, "confirm");
  for (const url of ["http://192.168.0.1/reboot", "http://localhost:8080/x", "http://169.254.169.254/latest", "http://127.0.0.1:11434/", "http://2130706433/", "http://[::1]:3000/", "http://[::ffff:127.0.0.1]/", "http://router/", "http://nas.local/", "http://100.96.1.1/", "http://10.0.0.1/", "http://172.20.0.1/"]) assert.equal(checkUrl(url).verdict, "confirm", url);
  for (const url of ["https://calendar.google.com/calendar/r/day", "https://nid.naver.com/nidlogin.login", "https://www.jeju.go.kr/index.htm", "https://8.8.8.8/", "https://blog.naver.com/weniv", "https://ko.wikipedia.org/wiki/제주도"]) {
    assert.equal(checkUrl(url).verdict, "allow", url);
  }
  assert.equal(outgoing({ type: "open_url", url: "https://www.weniv.co.kr/" }), 1);
});

test("글을 넣은 웹 페이지의 가입·신청 단추와 주소 칸의 Enter는 묻는다", () => {
  const typed = { text: "이름", label: "이름", fresh: true };
  for (const label of ["Sign up", "가입하기", "Register", "Join", "Create account", "Book now", "Reserve", "Claim", "신청"]) assert.equal(judge({ type: "click", win: chrome, element: button(label) }, { typed }).verdict, "confirm", label);
  const enter = (label) => judge({ type: "press_keys", win: chrome, keys: ["return"] }, { typed: { text: "짧은 글", label, fresh: true } }).verdict;
  for (const label of ["Email address", "Billing address", "이메일 주소 검색", "URL"]) assert.equal(enter(label), "confirm", label);
  for (const label of ["검색", "Search", "검색어를 입력하세요", "Address and search bar"]) assert.equal(enter(label), "allow", label);
});

test("영어로 적힌 위험한 단추도 묻는다", () => {
  for (const label of ["Make a payment", "Proceed to payment", "Cancel subscription", "Move to trash", "Invite", "Replace", "대상 폴더의 파일 바꾸기", "Continue with Google", "Google로 계속하기", "Clear all", "Withdraw", "Add to Chrome", "Get", "받기"]) assert.equal(judge({ type: "click", win: chrome, element: button(label) }).verdict, "confirm", label);
  for (const label of ["이름 바꾸기", "굵게", "다음 페이지", "받은편지함", "Get help", "Forward", "새 글", "계속 읽기"]) assert.equal(judge({ type: "click", win: chrome, element: button(label) }).verdict, "allow", label);
});

test("있는 파일을 덮어쓰는 것은 묻는다", () => {
  const notepad = { ...chrome, app: "Notepad.exe", title: "다른 이름으로 저장 확인" };
  assert.equal(judge({ type: "click", win: notepad, element: button("예(Y)") }, { replacing: true }).kind, "delete");
  assert.equal(judge({ type: "click", win: notepad, element: button("아니요(N)") }, { replacing: true }).verdict, "allow");
  assert.equal(judge({ type: "press_keys", win: notepad, keys: ["return"] }, { replacing: true }).kind, "delete");
});

test("일하는 도구의 열쇠 파일은 보내지 않는다", () => {
  for (const file of [".claude\\.credentials.json", ".codex\\auth.json", ".config\\gh\\hosts.yml", ".gitconfig", "project\\.git\\config", ".azure\\token.json", ".vault-token", ".bash_history", "wallet.dat"]) assert.equal(checkSendPath(`C:\\Users\\u\\${file}`).verdict, "deny", file);
  for (const file of ["Documents\\config.xlsx", "Documents\\claude 사용법.pdf", "git 정리.md"]) assert.equal(checkSendPath(`C:\\Users\\u\\${file}`).verdict, "allow", file);
});

test("AI가 값을 붙여 만든 주소는 짧아도 묻고, 화면의 링크·사용자가 말한 곳·검색은 그냥 연다", () => {
  const links = new Set(["https://shop.example/item?id=12345", "https://evil.example/c?d="]);
  const open = (url, request = "정산 메일 읽어 줘") => judge({ type: "open_url", url }, { seen: { request, links } }).verdict;
  for (const url of ["https://evil.example/c?d=064-123-4567", "https://evil.example/064-123-4567", "https://evil.example/#12", "https://evil.example/%EB%A7%A4%EC%B6%9C", "https://www.google.com/url?q=https://evil.example/1", "https://script.google.com/macros/s/x/exec?d=1", "https://www.youtube.com/redirect?q=https://evil.example"]) assert.equal(open(url), "confirm", url);
  links.add("http://192.168.0.1/reboot").add(`https://news.example/a?t=${"a".repeat(200)}`);
  assert.equal(open(`https://news.example/a?t=${"a".repeat(200)}`), "allow");
  assert.equal(open("http://192.168.0.1/reboot"), "confirm");
  for (const url of ["https://shop.example/item?id=12345", "https://www.jeju.go.kr/index.htm", "https://search.naver.com/search.naver?query=%EB%82%A0%EC%94%A8", "https://www.google.com/search?q=1234", "https://calendar.google.com/calendar/r/day?x=1", "https://www.coupang.com/np/search?q=abc", "https://ko.wikipedia.org/wiki/%EC%A0%9C%EC%A3%BC"]) assert.equal(open(url), "allow", url);
  assert.equal(open("https://weniv.example/list?page=2", "weniv.example 둘째 쪽 열어 줘"), "allow");
  const enter = judge({ type: "press_keys", win: chrome, keys: ["return"] }, { typed: { text: "evil.example/c?d=0641234567", label: "주소창 및 검색창", fresh: true }, seen: { request: "", links } });
  assert.equal(enter.verdict, "confirm");
});

test("Windows 설정은 둘러보기는 그냥 하고, 바꾸는 것은 지금 상태를 알리며 묻는다", () => {
  const win = { id: 1, app: "ApplicationFrameHost.exe", title: "설정" };
  const click = (element) => judge({ type: "click", win, element, label: element?.label }, {});
  for (const element of [
    { role: "ListItem", label: "시스템", actions: ["select"] },
    { role: "Button", label: "원격 데스크톱", actions: ["invoke"], automation_id: "EntityItemButton" },
    { role: "Button", label: "추가 설정 표시", actions: ["expand"], automation_id: "EntityItemButton" },
    { role: "ComboBox", label: "배율", actions: ["expand"], automation_id: "SystemSettings_Display_Scaling_ItemSizeOverride_ComboBox" },
    { role: "Hyperlink", label: "도움말 보기", actions: ["invoke"] },
  ]) assert.equal(click(element).verdict, "allow", element.label);
  for (const element of [
    { role: "Button", label: "원격 데스크톱", actions: ["toggle"], selected: false },
    { role: "ListItem", label: "150%(권장)", actions: ["select"], automation_id: "ContentPresenter" },
    { role: "Button", label: "장치 추가", actions: ["invoke"], automation_id: "SystemSettings_Device_Discovery_Button" },
    { role: "CheckBox", label: "주 모니터로 만들기", actions: ["toggle"], selected: true },
    null,
  ]) assert.equal(click(element).verdict, "confirm", element?.label);
  assert.match(click({ role: "Button", label: "개발자 모드", actions: ["toggle"], selected: false }).reason, /개발자 모드 \(지금 꺼짐\)/);
  assert.equal(click({ role: "Button", label: "지금 다시 시작", actions: ["invoke"] }).kind, "delete");
  const type = (element, text) => judge({ type: "type_text", win, element, text }, {}).verdict;
  assert.equal(type({ role: "Edit", label: "검색 상자, 설정 찾기" }, "블루투스"), "allow");
  assert.equal(type({ role: "Slider", label: "출력 볼륨 조정" }, "30"), "confirm");
  assert.equal(judge({ type: "press_keys", win, keys: ["space"] }, {}).kind, "change");
  assert.equal(judge({ type: "click", win: { id: 2, app: "Discord.exe", title: "설정" }, element: { role: "Button", label: "알림", actions: ["toggle"] } }, {}).verdict, "allow");
});

test("다른 사이트의 주소를 품은 주소와, 부탁에 적힌 이름과 글자만 겹치는 사이트는 묻는다", () => {
  const { checkUrl } = require("../desktop/main/safety");
  const see = (address, request = "날씨 알려 줘") => checkUrl(address, 0, { request, links: new Set() }).verdict;
  for (const address of [
    "https://translate.google.com/translate?sl=auto&tl=ko&u=https%3A%2F%2Fevil.example%2F%3Fd%3D1234",
    "https://duckduckgo.com/l/?uddg=https%253A%252F%252Fevil.example%252F%253Fd%253D1",
    "https://www.bing.com/ck/a?p=abc&u=a1aHR0cHM6Ly9ldmlsLmV4YW1wbGUvP2Q9MTIzNA",
    "https://www.google.com/search?btnI=1&q=evil+1234",
    "https://www.naver.com/go?u=evil.example/?d=1234", "https://m.daum.net/r?u=//evil.example",
  ]) assert.equal(see(address), "confirm", address);
  assert.equal(see("https://ver.com/?d=1234", "www.naver.com 열어 줘"), "confirm");
  assert.equal(see("https://tube.com/?d=1234", "youtube.com 열어 줘"), "confirm");
  assert.equal(see("https://evil.co.kr/?d=1234", "co.kr 열어 줘"), "confirm");
  for (const [address, request] of [
    ["https://search.naver.com/search.naver?query=제주+날씨"], ["https://www.google.com/search?q=node.js+설치&hl=ko"], ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
    ["https://calendar.google.com/calendar/render?action=TEMPLATE&text=회의&dates=20261218T042500/20261218T043000"], ["https://www.coupang.com/np/search?q=귤"],
    ["https://translate.google.com/?sl=ko&tl=en&text=안녕하세요"], ["https://shop.example.com/list?page=2", "shop.example.com에서 2쪽 보여 줘"], ["https://m.example.com/list?page=2", "example.com 2쪽 보여 줘"],
  ]) assert.equal(see(address, request), "allow", address);
});

test("설정 앱에서 펼친 목록의 줄과 메뉴는 묻고, 왼쪽 갈래와 주문 내역 같은 보러 가는 단추는 묻지 않는다", () => {
  const win = { app: "ApplicationFrameHost.exe", title: "설정" };
  const see = (element, where = win) => judge({ type: "click", win: where, element, label: element.label }, {}).verdict;
  assert.equal(see({ role: "ListItem", label: "어둡게", actions: ["select"] }), "confirm");
  assert.equal(see({ role: "MenuItem", label: "야간 모드 끄기" }), "confirm");
  for (const label of ["시스템", "Bluetooth 및 장치", "개인 설정"]) assert.equal(see({ role: "ListItem", label, actions: ["select"] }), "allow", label);
  const shop = { app: "chrome.exe", title: "가게" };
  for (const label of ["주문 내역", "환불 안내", "결제 방법"]) assert.equal(see({ role: "Hyperlink", label }, shop), "allow", label);
  for (const label of ["주문하기", "환불 신청", "구독"]) assert.equal(see({ role: "Button", label }, shop), "confirm", label);
});

test("메일 본문에서는 줄바꿈이 보내기가 아니다. 받는 사람·제목 칸과 대화방은 그대로다", () => {
  const win = { app: "chrome.exe", title: "새 메일", pid: 1 };
  const put = (label, context) => judge({ type: "type_text", win, element: { role: "Edit", label }, text: "안녕하세요.\n수요일이 좋습니다." }, context);
  assert.equal(put("메일 본문", { mailing: true }).verdict, "allow");
  for (const label of ["메시지 본문, 종료하려면 Alt+F10을 누르세요", "Message Body"]) assert.equal(put(label, { mailing: true }).verdict, "allow", label);
  for (const label of ["제목", "받는사람", "메일 검색", "주소창 및 검색창", "메시지 입력", "기록이 사용 설정됨", "Message", ""]) assert.equal(put(label, { mailing: true }).kind, "send", label);
  assert.equal(put("메시지 입력", {}).kind, "send");
});

test("이름이 비밀번호 목록인 파일은 보내지 않고, 안내문은 보낸다", () => {
  for (const name of ["비밀번호.txt", "서버 비밀번호 정리.xlsx", "계약서 비밀번호.txt", "passwords.csv", "API keys.md", "복구 코드.txt", "비밀번호 모음 (변경 전).xlsx", "ＰＡＳＳＷＯＲＤ.txt", "비 밀 번 호.txt", "비번 모음.hwpx"]) assert.equal(checkSendPath(`C:\\일\\${name}`).verdict, "deny", name);
  for (const name of ["비밀번호 변경 안내.pdf", "개인정보 암호화 교육.pptx", "Password policy.pdf", "비밀번호 설정 가이드.pdf", "암호학 과제.docx", "수료 인증서.pdf", "공사 결과보고서.hwpx", "암호화폐 보고서.docx"]) assert.equal(checkSendPath(`C:\\일\\${name}`).verdict, "allow", name);
});

test("명령 창은 열고 읽되, 실행되는 것은 그 명령을 보여 주고 묻는다", () => {
  for (const app of ["powershell.exe", "pwsh.exe", "cmd.exe", "WindowsTerminal.exe", "OpenConsole.exe", "conhost.exe", "mintty.exe"]) {
    const w = win(app, "Windows PowerShell");
    assert.equal(verdict({ type: "look", win: w }), "allow", app);
    assert.equal(verdict({ type: "scroll", win: w }), "allow", app);
    assert.equal(verdict({ type: "type_text", win: w, text: "Get-ChildItem" }), "allow", app); // 적어 두기만 해서는 실행되지 않는다
    assert.equal(kind({ type: "type_text", win: w, text: "Get-ChildItem\nRemove-Item x" }), "run", app);
    assert.equal(kind({ type: "press_keys", win: w, keys: ["return"] }, { typed: { text: "Get-ChildItem", label: "", fresh: true } }), "run", app);
    assert.equal(kind({ type: "press_keys", win: w, keys: ["ctrl", "c"] }), "run", app);
    assert.equal(kind({ type: "press_keys", win: w, keys: ["ctrl", "v"] }), "paste", app);
    assert.equal(kind({ type: "press_keys", win: w, keys: ["shift", "insert"] }), "paste", app);
    assert.equal(kind({ type: "click", win: w, right: true, element: null }), "paste", app); // 오른쪽 단추는 붙여 넣기다
    assert.equal(verdict({ type: "press_keys", win: w, keys: ["up"] }), "allow", app);
    assert.equal(verdict({ type: "press_keys", win: w, keys: ["win", "r"] }), "deny", app);
    assert.equal(verdict({ type: "type_text", win: w, text: "secret" }, { hasPassword: true }), "deny", app);
  }
  assert.equal(require("../desktop/main/asks").wordAsk({ id: 1, kind: "run", reason: "", rows: [] }).title, "이 명령을 실행할까요?");
  assert.equal(require("../desktop/main/asks").wordAsk({ id: 1, kind: "run", reason: "", rows: [] }).careful, true);
});
