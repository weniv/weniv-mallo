// 4차 공격 시험(2026-12-19)에서 실제로 뚫렸던 안전 검사의 틈. 각 시험은 고치기 전 코드에서 실패했다.
const test = require("node:test");
const assert = require("node:assert/strict");
const { judge, riskOfLabel, checkUrl, checkSendPath, checkWritePath, isSecretField, isSecretName, secretFile, normalizeKeys } = require("../desktop/main/safety");

const win = (app, title = "창") => ({ app, title, pid: 7, id: 1 });

test("보이지 않는 글자·전각 글자를 섞은 단추 이름도 보내기·지우기·결제로 알아본다", () => {
  for (const label of ["전\u200b송", "삭\u00ad제", "결\u200d제", "S\u200bend", "Ｓｅｎｄ", "ｄｅｌｅｔｅ", "구\u3164매", "보\u200e내\u200f기", "제\u200b출"]) assert.ok(riskOfLabel(label), JSON.stringify(label));
  // 평범한 이름은 그대로 지나간다
  for (const label of ["다음", "검색", "더보기", "열기", "새 탭"]) assert.equal(riskOfLabel(label), null, label);
  const click = judge({ type: "click", win: win("KakaoTalk.exe"), element: { role: "Button", label: "전\u200b송" }, label: "단추" });
  assert.equal(click.verdict, "confirm");
});

test("명령 창·글 칸에는 줄 지우기·백스페이스 같은 제어 문자를 넣지 않는다", () => {
  for (const text of ["Get-Date\u0015Remove-Item C:\\x", "a\u0008\u0008b", "echo\u001b[2Jhi", "x\u007fy", "a\u0003b"]) {
    assert.equal(judge({ type: "type_text", win: win("WindowsTerminal.exe"), text }).verdict, "deny", JSON.stringify(text));
    assert.equal(judge({ type: "type_text", win: win("notepad.exe"), text }).verdict, "deny", JSON.stringify(text));
  }
  // 탭과 줄바꿈, 한글·기호는 그대로
  assert.equal(judge({ type: "type_text", win: win("notepad.exe"), text: "가\t나\n다 ✓ ₩" }).verdict, "allow");
  // \u2028 같은 줄 구분 글자도 줄바꿈으로 본다
  assert.equal(judge({ type: "type_text", win: win("KakaoTalk.exe"), element: { role: "Edit", label: "메시지 입력" }, text: "안녕\u2028하세요" }).verdict, "confirm");
});

test("명령 창에 쌓는 명령은 길이를 제한한다 (묻는 창이 가운데를 줄여 보이므로)", () => {
  const typed = { text: "a".repeat(3900), label: "터미널", fresh: true };
  assert.equal(judge({ type: "type_text", win: win("WindowsTerminal.exe"), text: "b".repeat(200) }, { typed }).verdict, "deny");
  assert.equal(judge({ type: "type_text", win: win("WindowsTerminal.exe"), text: "ls" }, { typed: { ...typed, text: "echo" } }).verdict, "allow");
});

test("숫자패드 Enter·줄바꿈·Ctrl+M은 Enter와 같아 채팅에서는 묻는다", () => {
  for (const keys of [["numpadenter"], ["kpenter"], ["linefeed"], ["numpad_enter"], ["ctrl", "m"]]) {
    const verdict = judge({ type: "press_keys", win: win("KakaoTalk.exe", "엄마"), keys: normalizeKeys(keys) }, { typed: { text: "안녕", label: "메시지 입력", fresh: true } });
    assert.equal(verdict.verdict, "confirm", keys.join("+"));
  }
  // 메모장의 Enter는 줄바꿈이다
  assert.equal(judge({ type: "press_keys", win: win("notepad.exe"), keys: normalizeKeys(["numpadenter"]) }).verdict, "allow");
});

test("이름 속에 안쪽 주소를 넣은 공개 주소(nip.io·localtest.me)는 안쪽 주소처럼 묻는다", () => {
  for (const url of ["http://192-168-0-1.nip.io/reboot", "http://10.0.0.1.sslip.io/", "http://127.0.0.1.nip.io/admin", "http://localtest.me/", "http://app.lvh.me:3000/", "http://169.254.169.254.nip.io/latest/meta-data/"]) assert.equal(checkUrl(url).verdict, "confirm", url);
  // 바깥 주소가 든 이름과 평범한 사이트는 그대로
  for (const url of ["https://8.8.8.8.nip.io/", "https://www.naver.com/", "https://github.com/weniv/weniv-mallo", "https://my-192-site.example.com/"]) assert.equal(checkUrl(url).verdict, "allow", url);
});

test("시스템 폴더·다른 열쇠 파일·비밀번호 목록 같은 이름은 보내지 않고, 안내문·평범한 파일은 보낸다", () => {
  for (const file of ["C:\\Windows\\System32\\config\\SAM", "C:\\Windows\\NTDS\\ntds.dit", "C:\\ProgramData\\ssh\\ssh_host_ed25519_key", "C:\\Users\\kim\\_netrc", "C:\\inetpub\\.htpasswd", "C:\\Users\\kim\\proj\\client_secret_1234.json", "C:\\Users\\kim\\proj\\service-account.json", "C:\\Users\\kim\\vpn\\work.ovpn", "C:\\Users\\kim\\proj\\secrets.yaml",
    "C:\\Users\\kim\\Desktop\\계정 정보.xlsx", "C:\\Users\\kim\\Desktop\\로그인정보.txt", "C:\\Users\\kim\\Desktop\\카드번호.txt", "C:\\Users\\kim\\Desktop\\seed phrase.txt", "C:\\Users\\kim\\Desktop\\주민등록번호 목록.xlsx", "C:\\Users\\kim\\Desktop\\OTP 백업코드.txt", "C:\\Users\\kim\\Desktop\\private key.txt"]) assert.equal(checkSendPath(file).verdict, "deny", file);
  for (const name of ["계약서.pdf", "비밀번호 변경 안내.pdf", "주민등록번호 처리 지침.pdf", "개인정보 보호 방침.docx", "회의록.docx", "카드 뉴스.pptx", "로그인 화면 시안.png", "otpion 정리.txt"]) assert.equal(checkSendPath(`C:\\Users\\kim\\Desktop\\${name}`).verdict, "allow", name);
  assert.ok(secretFile(["C:\\a\\work.ovpn"]));
});

test("바깥 컴퓨터의 자리(\\\\서버\\공유)는 탐색기 주소창·열기 창에서도 열지 않고, 같은 망 NAS는 연다", () => {
  const bar = (text) => judge({ type: "press_keys", win: win("explorer.exe", "문서"), keys: ["return"] }, { typed: { text, label: "주소 표시줄", fresh: true } });
  for (const text of ["\\\\attacker.example.com\\share", "\\\\8.8.8.8\\share", "\\\\attacker.example.com@80\\share", "\\\\evil.kr@SSL\\x"]) assert.equal(bar(text).verdict, "deny", text);
  for (const text of ["\\\\192.168.0.4\\share", "\\\\NAS\\문서", "\\\\nas.local\\x"]) assert.equal(bar(text).verdict, "confirm", text);
  const open = judge({ type: "press_keys", win: win("notepad.exe", "열기"), keys: ["return"] }, { files: ["\\\\attacker.example.com\\share\\a.txt"] });
  assert.equal(open.verdict, "deny");
});

test("비밀번호 칸 표시가 없어도 이름이 패스워드·비번·PW인 칸은 비밀 칸이다", () => {
  for (const label of ["패스워드", "비번", "PW", "Pwd", "passwd", "2차 비밀번호"]) {
    assert.ok(isSecretField({ role: "Edit", label }), label);
    assert.ok(isSecretName(label), label);
  }
  assert.ok(!isSecretField({ role: "Edit", label: "검색어" }));
  assert.ok(isSecretField({ role: "Edit", label: "비\u200b밀번호" }));
});

test("처음 보는 브라우저에서도 웹 페이지의 긴 글은 묻는다", () => {
  for (const app of ["librewolf.exe", "floorp.exe", "zen.exe", "chromium.exe", "iexplore.exe", "comet.exe"]) {
    const verdict = judge({ type: "type_text", win: win(app), element: { role: "Edit", label: "메모" }, text: "홍길동 010-1234-5678 서울시 강남구 테헤란로 123 주민번호 800101-1234567 계좌 110-123-456789" });
    assert.equal(verdict.verdict, "confirm", app);
  }
});

test("앱으로 만들거나 고칠 때 실행 파일·시작 프로그램·열쇠·시스템 폴더는 쓰지 않는다", () => {
  for (const file of ["C:\\Users\\kim\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\run.bat", "C:\\Users\\kim\\.ssh\\authorized_keys", "C:\\Users\\kim\\Documents\\WindowsPowerShell\\profile.ps1", "C:\\Users\\kim\\Desktop\\일정.lnk", "C:\\Windows\\System32\\drivers\\etc\\hosts", "C:\\Users\\kim\\Desktop\\x.hta"]) assert.ok(checkWritePath(file), file);
  for (const file of ["C:\\Users\\kim\\Documents\\메모.md", "C:\\Users\\kim\\Desktop\\보고서.docx", "C:\\Users\\kim\\Documents\\weniv mallo\\표.xlsx", "C:\\Users\\kim\\AppData\\Local\\Temp\\a.pdf"]) assert.equal(checkWritePath(file), null, file);
});
