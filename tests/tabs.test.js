const test = require("node:test");
const assert = require("node:assert/strict");
const { visibleTab } = require("../desktop/main/tabs");
const { cleanTree } = require("../desktop/main/screen");

const frame = (y) => ({ x: 0, y, w: 800, h: 600 });
const page = (value, label, y = 100) => ({ role: "Document", value, label, frame: frame(y) });
const bar = (value) => ({ role: "Edit", label: "주소창 및 검색창", value, frame: { x: 0, y: 40, w: 500, h: 30 } });
const inside = (parent_index, label = "글") => ({ role: "Text", label, parent_index });
const read = (list, title) => visibleTab(new Map(list.map((element, element_index) => [element_index, { element_index, ...element }])), title);

test("주소창과 맞는 탭만 남긴다", () => {
  const seen = read([page("https://a.com/", "가", 0), inside(0), page("https://www.b.com/x/", "나"), inside(2), bar("b.com/x")], "나 - Chrome");
  assert.equal(seen.page.value, "https://www.b.com/x/");
  assert.equal(seen.sure, true);
  assert.deepEqual([...seen.hidden], [0, 1]);
});

test("같은 주소가 두 탭이면 주소창 아래에 있는 것이 보이는 탭이다", () => {
  const seen = read([page("https://a.com/", "가", 0), page("https://a.com/", "가", 70), bar("a.com")], "가 - Chrome");
  assert.equal(seen.page.element_index, 1);
});

test("주소창에 다른 것을 적는 중이면 제목으로 찾되 믿지는 않는다", () => {
  const seen = read([page("https://a.com/", "가"), page("https://b.com/", "나"), bar("제주 날씨")], "나 - Chrome");
  assert.equal(seen.page.value, "https://b.com/");
  assert.equal(seen.sure, false);
});

test("안내창이 페이지를 가려 숨은 탭만 왔으면 모두 뺀다", () => {
  const seen = read([page("https://a.com/", "가"), inside(0), page("https://b.com/", "나"), { role: "Button", label: "확인" }], "다 - Chrome");
  assert.equal(seen.page, null);
  assert.deepEqual([...seen.hidden], [0, 1, 2]);
});

test("페이지 안의 칸은 주소창으로 보지 않는다", () => {
  const seen = read([page("https://evil.com/", "가"), { ...bar("bank.com"), parent_index: 0 }, page("https://bank.com/", "은행")], "가 - Chrome");
  assert.equal(seen.page.value, "https://evil.com/");
  assert.equal(seen.sure, false);
});

test("숨은 탭은 화면 글에서도 아래까지 빠진다", () => {
  const tree = cleanTree('- Window "나"\n  - [0] Document "가"\n    - [1] Text "숨은 글"\n      - Text "번호 없는 숨은 글"\n  - [2] Document "나"\n    - [3] Text "보이는 글"', new Set([0, 1]));
  assert.doesNotMatch(tree, /숨은/);
  assert.match(tree, /보이는 글/);
});
