// "바탕화면에 있는 계약서"를 찾는다. 주소를 짐작하게 하지 않고, 비밀 파일의 이름은 알리지 않는다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createPlaces } = require("../desktop/main/places");
const { checkSendPath } = require("../desktop/main/safety");

const onWindows = { skip: process.platform !== "win32" && "Windows 경로를 쓴다" };
// 임시 폴더는 AppData 안이라 보내기가 막힌 자리다
const root = fs.mkdtempSync(path.join(__dirname, "places-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const desk = path.join(root, "OneDrive", "바탕 화면");
const down = path.join(root, "Downloads");
const put = (...parts) => { const file = path.join(...parts); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "글"); return file; };
const deal = put(desk, "2026 임대 계약서.pdf");
const quote = put(desk, "견적", "견적서.xlsx");
const twice = [put(desk, "회의록.docx"), put(down, "회의록.docx")];
put(desk, "계약서 비밀번호.txt");
put(desk, "id_rsa");
const { find, folder } = createPlaces({ "바탕 화면": desk, 다운로드: down }, (file) => checkSendPath(file).verdict === "allow");

test("폴더 이름으로 부르거나 사용자 폴더를 짐작해도 진짜 자리에서 찾는다", onWindows, () => {
  for (const value of ["바탕 화면\\2026 임대 계약서.pdf", "바탕화면/2026 임대 계약서.pdf", "C:\\Users\\user\\Desktop\\2026 임대 계약서.pdf", "~\\Desktop\\2026 임대 계약서.pdf", "%USERPROFILE%\\OneDrive\\바탕 화면\\2026 임대 계약서.pdf", "2026 임대 계약서.pdf", deal]) assert.equal(find(value).file, deal, value);
  assert.equal(find("Desktop\\견적\\견적서.xlsx").file, quote);
  assert.equal(find("견적서.xlsx").file, quote);
});

test("이름이 비슷하거나 여럿이면 고르게 하고, 없으면 헤매지 않게 한다", onWindows, () => {
  assert.match(find("바탕 화면\\계약서.pdf").text, /2026 임대 계약서\.pdf/);
  assert.equal(find("바탕 화면\\임대 계약서").file, deal); // 일부만 부른 이름에 맞는 것이 하나
  assert.equal(find("다운로드\\임대 계약서").file, undefined); // 말한 폴더에 없다
  assert.ok(!find("바탕 화면\\회의록").file);
  const both = find("회의록.docx");
  assert.ok(!both.file && twice.every((file) => both.text.includes(file)));
  const none = find("C:\\Users\\user\\Desktop\\이력서.pdf").text;
  assert.match(none, /없다고 알리고/);
  assert.ok(none.includes(desk));
});

test("열쇠나 비밀번호가 들었을 파일의 이름은 알리지 않고, 폴더 밖으로 나가지 않는다", onWindows, () => {
  assert.ok(!/비밀번호\.txt|id_rsa/.test(find("계약서.txt").text + find("rsa").text));
  put(root, "밖.txt");
  assert.equal(find("바탕 화면\\..\\..\\밖.txt").file, undefined);
  assert.equal(find("D:\\일\\2026 임대 계약서.pdf").file, undefined); // 다른 드라이브를 말했으면 고쳐 쓰지 않고 묻게 한다
});

test("폴더를 부르는 말을 알아듣는다", onWindows, () => {
  for (const word of ["바탕 화면", "바탕화면", "바탕 화면 폴더", "Desktop"]) assert.deepEqual(folder(word), { name: "바탕 화면", at: desk }, word);
  assert.equal(folder("다운로드 폴더").at, down);
  for (const word of ["메모장", "문서 작성기", "한글", ""]) assert.equal(folder(word), null, word);
});

test("한 폴더에 파일이 많아도 다른 폴더를 보고, 남의 '문서' 폴더를 바꿔 읽지 않는다", onWindows, () => {
  const docs = path.join(root, "Documents");
  for (let i = 0; i < 4100; i += 1) put(docs, `f${i}.txt`);
  const mine = put(docs, "a.pdf");
  const many = createPlaces({ 문서: docs, "바탕 화면": desk });
  assert.equal(many.find("2026 임대 계약서.pdf").file, deal);
  assert.equal(many.find("C:\\Users\\u\\Documents\\a.pdf").file, mine);
  assert.equal(many.find("C:\\Users\\u\\Projects\\문서\\a.pdf").file, undefined);
});

test("말을 덧붙여 짐작한 이름이어도 낱말이 겹치는 파일을 알려 준다", onWindows, () => {
  put(desk, "발주서 1차.xlsx");
  put(desk, "발주서 최종.xlsx");
  const guess = find("바탕 화면\\발주서 바다물산");
  assert.ok(!guess.file);
  assert.ok(guess.text.includes("발주서 1차.xlsx") && guess.text.includes("발주서 최종.xlsx"));
  assert.ok(!find("바탕 화면\\전혀 없는 서류").text.includes("발주서"));
});
