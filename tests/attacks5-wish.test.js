// 5차 공격 시험(2026-12-19): '응'만 답해 이어진 부탁의 보내기 물음에 그 사실을 적고, 닮은 글자(키릴 문자 등)로 속이는 것을 막는다
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDesk } = require("../desktop/main/desk");
const { wishOf } = require("../desktop/main/agent");

const room = () => ({ id: 1, app: "KakaoTalkUI.exe", title: "홍길동", elements: [{ role: "Edit", label: "메시지 입력", value: "초안" }, { role: "Button", label: "전송" }] });
const setup = (windows) => {
  const asked = [];
  const hand = {
    async call(tool, args) {
      if (tool === "list_windows") return { structuredContent: { windows: windows.map((w) => ({ window_id: w.id, pid: 10, app_name: w.app, title: w.title, is_on_screen: true, bounds: { x: 0, y: 0, width: 9, height: 9 } })) } };
      if (tool === "get_window_state") {
        const elements = windows[0].elements.map((e, i) => ({ element_index: i, element_token: `s:${i}`, frame: { x: 0, y: i * 20, w: 100, h: 20 }, ...e }));
        return { structuredContent: { snapshot_id: "s", elements, tree_markdown: elements.map((e) => `- [${e.element_index}] ${e.role} "${e.label}"`).join("\n"), frame_scale: 1, screenshot_width: 1000, screenshot_height: 800 } };
      }
      return { content: [{ type: "text", text: "ok" }], structuredContent: {} };
    },
  };
  const desk = createDesk({ hand, settleMs: 1, ask: async (q) => (asked.push(q), true) });
  return { desk, asked };
};
const draft = { user: "홍길동한테 답장 초안 써 줘", ai: "초안을 썼어요. 보낼까요?" };

test("'응'으로 이어진 부탁의 보내기 물음에는 짧은 대답으로 이어졌다고 적는다", async () => {
  const { desk, asked } = setup([room()]);
  const wish = wishOf("응", draft);
  assert.notEqual(wish, "응");
  desk.begin(null, wish, { joined: wish !== "응" });
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "전송" });
  assert.match(asked[0].reason, /짧은 대답으로 이어진 부탁이에요/);
});

test("사용자가 보내라고 길게 말한 부탁에는 그 말을 달지 않는다 (오탐 없음)", async () => {
  const { desk, asked } = setup([room()]);
  desk.begin(null, "홍길동한테 초안 보내 줘", { joined: false });
  await desk.call("look", { window: 1 });
  await desk.call("click", { window: 1, element: 1, label: "전송" });
  assert.equal(asked.length, 1);
  assert.doesNotMatch(asked[0].reason, /짧은 대답/);
});

test("앞 대화와 이어지지 않은 '응'에는 말을 달지 않는다", async () => {
  const wish = wishOf("응", { user: "메모장에 적어 줘", ai: "적었어요." });
  assert.equal(wish, "응");
});
