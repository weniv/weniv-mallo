const test = require("node:test");
const assert = require("node:assert/strict");
const { createDesk } = require("../desktop/main/desk");
const { wallOf, serviceOf, sameService, closedOf, rootOf } = require("../desktop/main/walls");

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
  assert.ok(closedOf("search.shopping.naver.com") && closedOf("shopping.naver.com"));
  assert.ok(closedOf("smartstore.naver.com") && closedOf("cr.shopping.naver.com"));
  assert.deepEqual(["search.shopping.naver.com", "www.a.co.kr"].map(rootOf), ["naver.com", "a.co.kr"]);
  for (const host of ["search.naver.com", "evilshopping.naver.com", "shopping.naver.com.evil.com"]) assert.ok(!closedOf(host), host);
});

/** 크롬 창 하나. page를 바꾸면 화면이 바뀐다 */
const setup = (page, answer = () => true, settleMs = 1, isAway = () => false) => {
  const asked = [];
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
  const desk = createDesk({ hand, settleMs, isAway, ask: async (question) => { asked.push(question); return answer(question, state); }, log: (entry) => logs.push(entry) });
  return { desk, asked, acts, logs, state, opened: () => acts.filter(([tool]) => tool === "launch_app").map(([, args]) => args.urls[0]) };
};

test("막힌 뒤에는 같은 서비스를 다시 열거나 새로 고치지 않고, 새 부탁에서는 다시 연다", async () => {
  const { desk, acts, logs, opened } = setup({ url: SHOP, elements: [...texts(NAVER), { role: "Button", label: "새로고침" }] });
  desk.begin(null, `${SHOP} 열어 줘`);
  await desk.call("open_url", { url: SHOP });
  assert.deepEqual(opened(), [SHOP]);
  assert.match((await desk.call("look", { window: 1 })).text, /접속을 막았어요.*끝내지 말고/);
  for (const url of [SHOP, "https://shopping.naver.com/home"]) assert.match((await desk.call("open_url", { url })).text, /열지 않았어요.*www\.naver\.com/);
  for (const keys of [["f5"], ["ctrl", "r"]]) assert.match((await desk.call("press_keys", { window: 1, keys })).text, /하지 않았어요/);
  assert.match((await desk.call("click", { window: 1, element: 5, label: "새로고침" })).text, /하지 않았어요/);
  assert.equal(acts.length, 1);
  assert.deepEqual(logs.filter(({ type }) => type === "wall"), [{ type: "wall", host: "search.shopping.naver.com", times: 1 }]);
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

test("막히면 첫 화면부터 다시 들어가고, 또 막히면 다른 곳에서 끝내게 한다", async () => {
  const { desk, acts, state, opened } = setup({ url: SHOP, elements: texts(NAVER) }, undefined, 1, () => true);
  desk.begin(null, `${SHOP} 여기서 귤 찾아 줘`);
  await desk.call("open_url", { url: SHOP });
  await desk.call("look", { window: 1 });
  assert.equal((await desk.call("open_url", { url: "https://www.naver.com/" })).ok, undefined);
  state.page = { url: "https://www.naver.com/", elements: [{ role: "Edit", label: "검색어를 입력해 주세요.", value: "" }, { role: "Hyperlink", label: "쇼핑", value: "https://shopping.naver.com/" }] };
  await desk.call("look", { window: 1 });
  acts.length = 0;
  await desk.call("type_text", { window: 1, element: 1, text: "귤" });
  await desk.call("click", { window: 1, element: 2, label: "쇼핑" });
  assert.deepEqual(acts.map(([tool, args]) => [tool, args.delivery_mode]), [["click", "foreground"], ["type_text", "foreground"], ["click", "foreground"]]);
  const front = state.page;
  state.page = { url: SHOP, elements: texts(NAVER) };
  assert.match((await desk.call("look", { window: 1 })).text, /더 들어가지 마세요.*다른 길로 끝내세요/);
  assert.match((await desk.call("look", { window: 1 })).text, /더 들어가지 마세요/);
  state.page = front;
  await desk.call("look", { window: 1 });
  acts.length = 0;
  assert.match((await desk.call("click", { window: 1, element: 2, label: "쇼핑" })).text, /다른 길로 끝내세요/);
  assert.equal(acts.length, 0);
  await desk.call("open_url", { url: "https://search.naver.com/search.naver?query=1" });
  assert.equal(opened().length, 1);
});

test("막힌 곳이 첫 화면이 아니면 첫 화면을 한 번만 다시 연다", async () => {
  const denied = { url: "https://www.mall.example/item/1", elements: texts(["Access Denied"]) };
  const { desk, state, opened } = setup(denied);
  desk.begin(null, "이 상품 봐 줘");
  await desk.call("look", { window: 1 });
  await desk.call("open_url", { url: "https://www.mall.example/item/2" });
  assert.equal(opened().length, 0);
  await desk.call("open_url", { url: "https://www.mall.example/" });
  state.page = { ...denied, url: "https://www.mall.example/" };
  assert.match((await desk.call("look", { window: 1 })).text, /다른 길로 끝내세요/);
  await desk.call("open_url", { url: "https://www.mall.example/" });
  assert.equal(opened().length, 1);
});

test("늘 뒤에서 누르고, 막은 사이트이면서 사용자가 자리를 비웠을 때만 실제 마우스를 쓴다", async () => {
  let away = false;
  const page = { url: "https://www.mall.example/", elements: [{ role: "Button", label: "자세히" }] };
  const { desk, acts, state } = setup(page, undefined, 1, () => away);
  desk.begin(null, "상품 봐 줘");
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "자세히" });
  state.page = { url: "https://www.mall.example/item/1", elements: texts(["Access Denied"]) };
  await desk.call("look", { window: 1 });
  state.page = page;
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "자세히" });
  away = true;
  await desk.call("click", { window: 1, element: 1, label: "자세히" });
  assert.deepEqual(acts.map(([, args]) => args.delivery_mode), [undefined, undefined, "foreground"]);
});

test("사람인지 확인하는 칸은 사용자에게 부탁하고, 끝나면 이어서 하게 한다", async () => {
  const page = { url: "https://a.kr/", elements: [{ role: "CheckBox", label: "로봇이 아닙니다." }, { role: "Edit", label: "자동입력 방지문자", value: "" }] };
  const { desk, acts, asked } = setup(page, (question, state) => { state.page = { url: "https://a.kr/in", elements: [{ role: "Button", label: "다음 단계" }] }; return true; });
  desk.begin(null, "들어가 줘");
  assert.match((await desk.call("look", { window: 1 })).text, /사람인지 확인하는 칸/);
  assert.match((await desk.call("click", { window: 1, element: 1, label: "로봇이 아닙니다" })).text, /이어서 하세요[\s\S]*다음 단계/);
  assert.deepEqual(asked.map(({ kind }) => kind), ["human"]);
  assert.equal(acts.length, 0);
  const no = setup(page, () => false);
  no.desk.begin(null, "들어가 줘");
  await no.desk.call("look", { window: 1 });
  const refused = await no.desk.call("type_text", { window: 1, element: 2, text: "ab12" });
  assert.equal(refused.refused, true);
  assert.equal(no.acts.length, 0);
});

test("덜 뜬 페이지는 다 뜰 때까지 다시 읽는다", async () => {
  const { desk, state } = setup({ url: "about:blank", elements: [] }, undefined, 20);
  desk.begin(null, "귤 가격 알려 줘");
  const timer = setTimeout(() => { state.page = { url: SHOP, elements: texts(Array.from({ length: 20 }, (_, i) => `귤 ${i + 1}번 6,900원`)) }; }, 2);
  const seen = await desk.call("look", { window: 1 });
  clearTimeout(timer);
  assert.match(seen.text, /귤 20번/);
});

test("웹에서 찾는 일은 창을 앞으로 가져오지 않고 끝낸다", async () => {
  const { desk, acts } = setup({ url: "https://www.naver.com/", elements: [{ role: "ComboBox", label: "검색어를 입력해 주세요.", value: "" }, { role: "Button", label: "검색", parent_index: 0 }, { role: "Hyperlink", label: "쇼핑", value: "https://shopping.naver.com/" }] });
  desk.begin(null, "네이버에서 귤 찾아 줘");
  await desk.call("look", { window: 1 });
  await desk.call("type_text", { window: 1, element: 1, text: "귤", replace: true });
  await desk.call("press_keys", { window: 1, keys: ["return"] });
  await desk.call("click", { window: 1, element: 3, label: "쇼핑" });
  assert.deepEqual(acts.map(([tool, args]) => [tool, args.delivery_mode]), [["set_value", undefined], ["click", undefined], ["click", undefined]]);
  assert.match(acts[1][1].element_token, /:2$/);
});

test("앱이 넣은 입력은 사용자가 손을 댄 것으로 세지 않는다", () => {
  const { createIdle } = require("../desktop/main/idle");
  let time = 1_000_000;
  let last = time;
  const hands = createIdle({ systemIdle: () => Math.floor((time - last) / 1000), now: () => time });
  time += 5000;
  assert.equal(hands.idle(), 5000);
  last = time; // 앱이 누름
  hands.own();
  time += 1000;
  assert.equal(hands.idle(), 6000);
  time += 4000;
  last = time; // 사용자가 침
  assert.equal(hands.idle(), 0);
  time += 3500;
  assert.ok(hands.idle() >= 3000);
});

test("검색 단추가 없으면 넣은 말과 똑같은 자동완성을 뒤에서 누른다", async () => {
  const { desk, acts } = setup({ url: "https://www.naver.com/", elements: [{ role: "ComboBox", label: "검색어를 입력해 주세요.", value: "" }, { role: "Button", label: "AI 검색", parent_index: 0 }, { role: "List", label: "자동완성 검색어", parent_index: 0 }, { role: "Hyperlink", label: "귤 제철", parent_index: 3 }, { role: "Hyperlink", label: "귤", parent_index: 3 }] });
  desk.begin(null, "네이버에서 귤 찾아 줘");
  await desk.call("look", { window: 1 });
  await desk.call("type_text", { window: 1, element: 1, text: "귤", replace: true });
  await desk.call("press_keys", { window: 1, keys: ["return"] });
  assert.deepEqual(acts.map(([tool, args]) => [tool, args.delivery_mode]), [["set_value", undefined], ["click", undefined]]);
  assert.match(acts[1][1].element_token, /:5$/);
});

test("일하느라 여는 주소는 사용자의 창 뒤에 두고, 보려고 시킨 것은 앞에 띄운다", async () => {
  for (const [wish, stay] of [["네이버에서 귤 가격 찾아 줘", true], ["", true], ["유튜브 열어서 조회수 알려 줘", true], ["유튜브 틀어 줘", undefined], ["네이버 열어줘요", undefined]]) {
    const { desk, acts } = setup({ url: "https://www.naver.com/", elements: [] });
    desk.begin(null, wish);
    await desk.call("open_url", { url: "https://www.naver.com/" });
    assert.equal(acts[0][1].stay, stay, wish);
  }
});

test("구글·쿠팡처럼 막지 않는 곳은 주소로 바로 열고 뒤에서 누른다", async () => {
  for (const url of ["https://www.google.com/search?q=1", "https://www.coupang.com/np/search?q=1", "https://www.coupang.com/vp/products/1", "https://search.naver.com/search.naver?query=1"]) {
    const { desk, acts, opened } = setup({ url, elements: [{ role: "Hyperlink", label: "자세히", value: url }] });
    desk.begin(null, "귤 가격 찾아 줘");
    await desk.call("open_url", { url });
    assert.deepEqual(opened(), [url]);
    await desk.call("look", { window: 1 });
    await desk.call("click", { window: 1, element: 1, label: "자세히" });
    assert.equal(acts.at(-1)[0], "click");
    assert.equal(acts.at(-1)[1].delivery_mode, undefined);
  }
});
