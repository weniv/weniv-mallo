const test = require("node:test");
const assert = require("node:assert/strict");
const { createDesk } = require("../desktop/main/desk");

const EXE = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
/** 크롬 창 여럿. open_beside는 새 창을 더하고 close_browser는 없앤다 */
const setup = ({ windows = [{ id: 1, url: "https://www.netflix.com/watch/1", tabs: 3 }], exe = EXE, answer } = {}) => {
  const acts = [];
  let next = 100;
  const hand = {
    async call(tool, args) {
      if (tool === "list_windows") return { structuredContent: { windows: windows.map((w) => ({ window_id: w.id, pid: 10, app_name: w.app || "chrome.exe", title: `${w.url} - Chrome`, is_on_screen: true, bounds: { x: 0, y: 0, width: 1000, height: 800 } })) } };
      if (tool === "get_window_state") {
        const w = windows.find(({ id }) => id === args.window_id);
        const all = [...Array.from({ length: w.tabs || 1 }, (_, i) => ({ role: "TabItem", label: `탭 ${i}` })), { role: "Document", label: "쪽", value: w.url }, { role: "Edit", label: "검색어", value: "", parent_index: w.tabs || 1 }, { role: "Edit", label: "본문", value: "", parent_index: w.tabs || 1 }].map((element, index) => ({ element_index: index, element_token: `s1:${index}`, frame: { x: 0, y: index * 20, w: 100, h: 20 }, ...element }));
        return { structuredContent: { snapshot_id: "s1", elements: all, tree_markdown: all.map((e) => `- [${e.element_index}] ${e.role} "${e.label}"`).join("\n") }, content: [] };
      }
      acts.push([tool, args]);
      if (tool === "open_beside" && answer) return answer;
      if (tool === "open_beside") { windows.push({ id: (next += 1), url: args.url }); return { content: [], structuredContent: { window_id: next } }; }
      if (tool === "close_browser") windows.splice(windows.findIndex(({ id }) => id === args.window_id), 1);
      return { content: [{ type: "text", text: "ok" }], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ask: async () => true, browserFile: async () => exe });
  return { desk, windows, acts, names: () => acts.map(([tool]) => tool) };
};

test("브라우저를 쓰고 있으면 일할 창을 따로 열고 그 창을 알려 준다", async () => {
  const { desk, acts, names } = setup();
  desk.begin(null, "귤 가격 찾아 줘");
  const result = await desk.call("open_url", { url: "https://a.example/1" });
  assert.deepEqual(names(), ["open_beside"]);
  assert.deepEqual(acts[0][1], { exe: EXE, url: "https://a.example/1" });
  assert.match(result.text, /따로 열었어요[\s\S]*101 \|.*네가 일하려고 연 창/);
  assert.ok(!/netflix/.test(result.text));
  assert.match((await desk.call("list_windows")).text, /^1 \| chrome\.exe \| https:\/\/www\.netflix\.com\/watch\/1 - Chrome$/m);
});

test("보려고 시킨 일, 열린 브라우저가 없을 때, 모르는 브라우저는 보통 방법으로 연다", async () => {
  for (const [options, wish] of [[{}, "유튜브 틀어 줘"], [{ windows: [{ id: 5, app: "notepad.exe", url: "메모" }] }, "귤 가격 찾아 줘"], [{ exe: null }, "귤 가격 찾아 줘"], [{ exe: "C:\\x\\other.exe" }, "귤 가격 찾아 줘"]]) {
    const { desk, names } = setup(options);
    desk.begin(null, wish);
    await desk.call("open_url", { url: "https://a.example/1" });
    assert.deepEqual(names(), ["launch_app"], JSON.stringify(options) + wish);
  }
});

test("다음 주소를 열 때 앞서 연 창만 닫고, 사용자의 창은 닫지 않는다", async () => {
  const { desk, windows, names } = setup();
  desk.begin(null, "귤 가격 찾아 줘");
  for (const n of [1, 2, 3]) {
    const opened = await desk.call("open_url", { url: `https://a.example/${n}` });
    await desk.call("look", { window: Number(/^(\d+) \|/m.exec(opened.text)[1]) });
  }
  assert.deepEqual(windows.map(({ id }) => id), [1, 103]);
  assert.equal(names().filter((name) => name === "close_browser").length, 2);
});

test("글을 쓰던 창과 사용자가 건드린 창은 닫지 않는다", async () => {
  for (const touch of [
    async (desk) => desk.call("type_text", { window: 101, element: 3, text: "안녕하세요" }),
    async (desk, windows) => { windows[1].tabs = 2; },
    async (desk, windows) => { windows[1].url = "https://user.example/"; },
  ]) {
    const { desk, windows } = setup();
    desk.begin(null, "귤 가격 찾아 줘");
    await desk.call("open_url", { url: "https://a.example/1" });
    await desk.call("look", { window: 101 });
    await touch(desk, windows);
    await desk.call("open_url", { url: "https://a.example/2" });
    await desk.call("open_url", { url: "https://a.example/3" });
    assert.ok(windows.some(({ id }) => id === 101));
  }
});

test("따로 열지 못하면 보통 방법으로 열고, 열었는데 창을 못 찾으면 두 번 열지 않는다", async () => {
  for (const [answer, expected] of [[{ isError: true, content: [] }, ["open_beside", "launch_app"]], [{ content: [], structuredContent: { window_id: 0 } }, ["open_beside"]]]) {
    const { desk, names } = setup({ answer });
    desk.begin(null, "귤 가격 찾아 줘");
    assert.match((await desk.call("open_url", { url: "https://a.example/1" })).text, /기본 브라우저에서 열었어요/);
    assert.deepEqual(names(), expected);
  }
});
