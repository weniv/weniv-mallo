const test = require("node:test");
const assert = require("node:assert/strict");
const { createDesk } = require("../desktop/main/desk");
const { wallOf, serviceOf, sameService, isInner } = require("../desktop/main/walls");

const NAVER = ["쇼핑 서비스 접속이", "일시적으로 제한되었습니다.", "네이버는 안정적인 쇼핑 서비스 제공하고자 시스템을 통해 아래와 같은 비정상적인 접근이 감지될 경우 해당 네트워크의 접속을 일시적으로 제한하고 있습니다.", "상품 구매, 탐색과 무관한 외부 이벤트를 통한 접속"];
const texts = (list) => list.map((label) => ({ role: "Text", label }));
const snapOf = (url, elements, label = "쪽") => {
  const page = { role: "Document", label, value: url };
  return { page, elements: new Map([page, ...elements].map((element, index) => [index, element])) };
};
const SHOP = "https://search.shopping.naver.com/search/all?query=%EA%B7%A4";

test("접속을 막은 화면과 사람인지 묻는 화면을 알아본다", () => {
  assert.equal(wallOf(snapOf(SHOP, texts(NAVER))), "limit");
  assert.equal(wallOf(snapOf("https://www.coupang.com/", texts(["You don't have permission to access this server."]), "Access Denied")), "limit");
  assert.equal(wallOf(snapOf("https://a.kr/", [{ role: "CheckBox", label: "로봇이 아닙니다." }])), "check");
  assert.equal(wallOf(snapOf("https://nid.naver.com/nidlogin.login", [{ role: "Edit", label: "자동입력 방지문자" }])), "check");
});

test("제한을 다룬 긴 글, 보통 화면, 파일은 막힌 화면이 아니다", () => {
  assert.equal(wallOf(snapOf("https://news.example/1", texts([...NAVER, "기사 본문 ".repeat(500)]))), null);
  assert.equal(wallOf(snapOf("https://www.naver.com/", texts(["쇼핑", "뉴스", "이용 제한 안내"]))), null);
  assert.equal(wallOf(snapOf("file:///c:/a.html", texts(NAVER))), null);
  assert.equal(wallOf({ page: null, elements: new Map() }), null);
});

test("같은 서비스만 함께 막힌 것으로 본다", () => {
  for (const [host, service] of [["search.shopping.naver.com", "shopping.naver.com"], ["search.naver.com", "search.naver.com"], ["www.coupang.com", "coupang.com"], ["www.a.co.kr", "a.co.kr"], ["shop.a.co.kr", "shop.a.co.kr"], ["x.shop.a.co.kr", "shop.a.co.kr"]]) assert.equal(serviceOf(host), service, host);
  assert.ok(sameService("shopping.naver.com", "msearch.shopping.naver.com"));
  for (const host of ["www.naver.com", "search.naver.com", "evilshopping.naver.com"]) assert.ok(!sameService("shopping.naver.com", host), host);
  assert.ok(isInner("search.shopping.naver.com") && isInner("shopping.naver.com"));
  for (const host of ["search.naver.com", "smartstore.naver.com", "shopping.naver.com.evil.com"]) assert.ok(!isInner(host), host);
});

/** 크롬 창 하나. page를 바꾸면 화면이 바뀐다 */
const setup = (page) => {
  const acts = [];
  const logs = [];
  const state = { page };
  const hand = {
    async call(tool, args) {
      if (tool === "list_windows") return { structuredContent: { windows: [{ window_id: 1, pid: 10, app_name: "chrome.exe", title: "쪽 - Chrome", is_on_screen: true, bounds: { x: 0, y: 0, width: 1000, height: 800 } }] } };
      if (tool === "get_window_state") {
        const { url, elements } = state.page;
        const all = [{ role: "Document", label: "쪽", value: url }, ...elements].map((element, index) => ({ element_index: index, element_token: `s1:${index}`, frame: { x: 0, y: index * 20, w: 100, h: 20 }, ...element }));
        return { structuredContent: { snapshot_id: "s1", elements: all, tree_markdown: all.map((e) => `- [${e.element_index}] ${e.role} "${e.label}"`).join("\n") }, content: [] };
      }
      acts.push([tool, args]);
      return { content: [{ type: "text", text: "ok" }], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ask: async () => true, log: (entry) => logs.push(entry) });
  return { desk, acts, logs, state, opened: () => acts.filter(([tool]) => tool === "launch_app").map(([, args]) => args.urls[0]) };
};

test("막힌 뒤에는 같은 서비스를 다시 열거나 새로 고치지 않고, 새 부탁에서는 다시 연다", async () => {
  const { desk, acts, logs, opened } = setup({ url: SHOP, elements: [...texts(NAVER), { role: "Button", label: "새로고침" }] });
  desk.begin(null, `${SHOP} 열어 줘`);
  await desk.call("open_url", { url: SHOP });
  assert.deepEqual(opened(), [SHOP]);
  assert.match((await desk.call("look", { window: 1 })).text, /접속을 제한했어요/);
  for (const url of [SHOP, "https://shopping.naver.com/home"]) assert.match((await desk.call("open_url", { url })).text, /열지 않았어요.*제한/);
  for (const keys of [["f5"], ["ctrl", "r"]]) assert.match((await desk.call("press_keys", { window: 1, keys })).text, /하지 않았어요/);
  assert.match((await desk.call("click", { window: 1, element: 5, label: "새로고침" })).text, /하지 않았어요/);
  assert.equal(acts.length, 1);
  assert.deepEqual(logs.filter(({ type }) => type === "wall"), [{ type: "wall", host: "search.shopping.naver.com" }]);
  await desk.call("open_url", { url: "https://search.naver.com/search.naver?query=1" });
  assert.equal(opened().length, 2);
  desk.begin(null, `${SHOP} 다시 열어 줘`);
  await desk.call("open_url", { url: SHOP });
  assert.equal(opened().length, 3);
});

test("네이버 쇼핑은 첫 화면으로 돌려보내고, 사용자가 준 주소는 연다", async () => {
  const { desk, opened } = setup({ url: "https://www.naver.com/", elements: [] });
  desk.begin(null, "네이버 쇼핑에서 귤 찾아 줘");
  for (let i = 0; i < 2; i += 1) assert.match((await desk.call("open_url", { url: SHOP })).text, /www\.naver\.com.*'귤'.*'쇼핑'/);
  assert.deepEqual(opened(), []);
  desk.begin(null, `이거 열어 줘 ${SHOP}`);
  await desk.call("open_url", { url: SHOP });
  assert.deepEqual(opened(), [SHOP]);
  // AI 앱이 시킬 때는 부탁을 모른다
  desk.begin(null);
  assert.match((await desk.call("open_url", { url: SHOP })).text, /한 번 더/);
  await desk.call("open_url", { url: SHOP });
  assert.equal(opened().length, 2);
});

test("사람인지 확인하는 칸은 누르지도 채우지도 않는다", async () => {
  const { desk, acts } = setup({ url: "https://a.kr/", elements: [{ role: "CheckBox", label: "로봇이 아닙니다." }, { role: "Edit", label: "자동입력 방지문자", value: "" }] });
  desk.begin(null, "들어가 줘");
  assert.match((await desk.call("look", { window: 1 })).text, /사람인지 확인하는 칸/);
  assert.match((await desk.call("click", { window: 1, element: 1, label: "로봇이 아닙니다" })).text, /하지 않았어요/);
  assert.match((await desk.call("type_text", { window: 1, element: 2, text: "ab12" })).text, /하지 않았어요/);
  assert.equal(acts.length, 0);
});

test("자동입력 방지 칸이 있는 로그인 화면에서는 비밀번호를 넣지 않는다", async () => {
  const { desk, acts } = setup({ url: "https://nid.naver.com/nidlogin.login", elements: [{ role: "Edit", label: "아이디", value: "" }, { role: "Edit", label: "비밀번호", value: "", is_password: true }, { role: "Edit", label: "자동입력 방지문자", value: "" }, { role: "Button", label: "로그인" }] });
  desk.begin(null, "네이버 로그인해 줘");
  assert.match((await desk.call("log_in", { window: 1 })).text, /로그인하지 않았어요.*사용자가 직접/);
  assert.equal(acts.length, 0);
});
