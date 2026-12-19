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

// ── 닮은 글자(키릴·그리스 문자)로 위험한 단추 이름을 속이는 것 ──
const { riskOfLabel, isSecretField, isSecretName, plain } = require("../desktop/main/safety");
const { matches, siteName } = require("../desktop/main/logins");

test("키릴·그리스 문자로 바꿔 쓴 위험한 단추 이름도 알아본다", () => {
  assert.equal(riskOfLabel("D\u0435lete")?.kind, "delete"); // е가 키릴 문자
  assert.equal(riskOfLabel("S\u0435nd")?.kind, "send");
  assert.equal(riskOfLabel("\u0420ay now")?.kind, "pay"); // Р가 키릴 문자
  assert.equal(riskOfLabel("\u0391llow")?.kind, "grant"); // Α가 그리스 문자
  assert.equal(riskOfLabel("보내기 S\u0435nd")?.kind, "send");
  assert.ok(isSecretName("\u0420\u0430ssword")); // Раssword
  assert.ok(isSecretField({ role: "Edit", label: "\u0420\u0430ssword" }));
});

test("보통 키릴·그리스·한글 글은 건드리지 않고 오탐도 없다", () => {
  assert.equal(plain("пил жзд"), "пил жзд"); // 라틴과 닮지 않은 글자는 그대로
  assert.equal(plain("확인 보내기 Save"), "확인 보내기 Save");
  for (const label of ["Привет, мир", "Отправить сообщение", "Καλημέρα", "확인", "보내기 취소", "Save", "Next page", "Открыть"]) {
    const found = riskOfLabel(label);
    if (label === "보내기 취소") assert.ok(found); // 한국어 그대로 보내기는 여전히 잡는다
    else assert.equal(found, null, label);
  }
  assert.equal(riskOfLabel("Delete")?.kind, "delete");
  assert.equal(isSecretName("Привет"), false);
});

test("로그인 주소: 닮은 글자 도메인은 저장한 사이트와 같다고 보지 않는다", () => {
  const fake = new URL("https://\u0430pple.com/login").hostname; // а가 키릴 문자 → xn--...
  assert.match(fake, /^xn--/);
  assert.equal(matches("apple.com", fake), false);
  assert.equal(matches("apple.com", "apple.com"), true);
  assert.equal(matches("apple.com", "login.apple.com"), true);
  assert.notEqual(siteName("https://\u0430pple.com"), "apple.com");
  assert.equal(siteName("https://apple.com"), "apple.com");
  assert.equal(matches("apple.com", new URL("https://apple.com.evil.example/").hostname), false);
});
