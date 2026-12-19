// 작은 AI가 "했어요"라고 한 일을 이 부탁의 도구 기록과 견준다. 하지 않은 일만 잡고, 헛경보는 내지 않는다.
const test = require("node:test");
const assert = require("node:assert/strict");
const { unproven } = require("../desktop/main/claims");
const { createCoach } = require("../desktop/main/coach");
const { createAgent } = require("../desktop/main/agent");

const call = (name, args = {}, ok = true) => ({ name, key: JSON.stringify(args).toLowerCase(), ok });
const look = call("look", { window: 1 });
const OPEN = call("open_app", { name: "메모장" });

/** [답, 기록, 앱이 센 나간 일, 기대: 잡는 종류 또는 null] */
const TABLE = [
  // ── 잡아야 하는 것: 하지 않은 일을 했다고 말함 ──
  ["파일이 저장되었어요.", [OPEN], 0, "save"],
  ["파일을 저장했어요.", [call("click", { label: "저장" }, false)], 0, "save"],
  ["문서를 저장해 두었어요.", [look], 0, "save"],
  ["김대리에게 메시지를 보냈어요.", [], 0, "send"],
  ["견적서를 전송했습니다.", [call("click", { window: 1, label: "전송" }, false)], 0, "send"],
  ["메일을 보내 드렸어요.", [call("type_text", { window: 1, text: "안녕하세요" })], 0, "send"],
  ["사진을 올렸어요.", [look], 0, "send"],
  ["가족 단톡방에 공유했어요.", [look], 0, "send"],
  ["메모를 삭제했어요.", [look], 0, "delete"],
  ["파일이 삭제되었습니다.", [], 0, "delete"],
  ["항공권을 결제했어요.", [look], 0, "pay"],
  ["병원을 예약했어요.", [look], 0, "pay"],
  ["책을 주문했어요.", [], 0, "pay"],
  ["엑셀 파일을 만들었어요.", [call("list_windows")], 0, "make"],
  ["보고서 문서를 작성해 두었어요.", [look], 0, "make"],
  ["메모장에 안녕을 적었어요.", [look], 0, "write"],
  ["입력했어요. 그리고 파일을 저장했어요.", [look], 0, "write"],
  // ── 잡지 않는 것: 실제로 한 일 ──
  ["김대리에게 메시지를 보냈어요.", [call("click", { window: 1, label: "전송" })], 0, null],
  ["메시지를 보냈어요.", [call("type_text", { window: 1, text: "안녕" })], 1, null],
  ["메일을 보냈어요.", [call("press_keys", { window: 1, keys: "ctrl+enter" })], 0, null],
  ["파일을 저장했어요.", [call("press_keys", { window: 1, keys: "ctrl+s" })], 0, null],
  ["파일을 저장했어요.", [call("use_app", { app: "wedocs", tool: "create_document" })], 0, null],
  ["메모를 삭제했어요.", [call("click", { label: "삭제" })], 0, null],
  ["결제했어요.", [call("click", { label: "결제하기" })], 0, null],
  ["예약했어요.", [call("click", { label: "예약 완료" })], 0, null],
  ["엑셀 파일을 만들었어요.", [call("use_app", { app: "wesheet", tool: "create_sheet" })], 0, null],
  ["메모장에 안녕을 적었어요.", [call("type_text", { window: 1, text: "안녕" })], 0, null],
  ["카톡에 온 글을 정리해서 메모에 적어 두었어요.", [call("type_text", { window: 1, text: "정리" })], 0, null],
  ["요청하신 문서를 문서 폴더에 저장했습니다.", [call("use_app", { app: "wedocs", tool: "create_document" })], 0, null],
  // ── 잡지 않는 것: 사용자가 한 일·남이 한 일·옛일 ──
  ["보내 두셨네요.", [], 0, null],
  ["이미 저장하셨어요.", [], 0, null],
  ["김대리가 견적서를 보냈어요.", [], 0, null],
  ["하늘상사에서 파일을 올렸어요.", [], 0, null],
  ["어제 저장했어요.", [], 0, null],
  ["지난주에 결제했던 내역이에요.", [], 0, null],
  ["이미 삭제되어 있었어요.", [], 0, null],
  // ── 잡지 않는 것: 미래·물음·조건·부정·들은 말 ──
  ["보낼게요.", [], 0, null],
  ["저장하겠습니다.", [], 0, null],
  ["지금 보낼까요?", [], 0, null],
  ["저장했나요?", [], 0, null],
  ["저장하면 파일이 만들어져요.", [], 0, null],
  ["보냈다면 알림이 와요.", [], 0, null],
  ["아직 보내지 못했어요.", [], 0, null],
  ["파일을 저장하지 않았어요.", [], 0, null],
  ["결제는 못 했어요.", [], 0, null],
  ["메시지가 전송되지 않았어요.", [], 0, null],
  ["김대리 말로는 파일을 보냈다고 해요.", [], 0, null],
  ["메일에 파일을 올렸다고 적혀 있어요.", [], 0, null],
  // ── 잡지 않는 것: 인용·예시·다른 뜻 ──
  ["화면에 ‘파일이 저장되었어요’라고 떠 있어요.", [], 0, null],
  ['창에 "메시지를 보냈어요"라는 글이 있어요.', [], 0, null],
  ["`보냈어요`라고 적으면 돼요.", [], 0, null],
  ["소리를 올렸어요.", [], 0, null],
  ["화면을 위로 올렸어요.", [], 0, null],
  ["검색어를 지웠어요.", [], 0, null],
  ["안내 문구를 만들었어요: 오늘은 6시에 닫아요.", [], 0, null],
  ["메모장을 열었어요.", [], 0, null],
  ["창이 세 개 열려 있어요.", [], 0, null],
];

test(`완료를 말한 답을 기록과 견준다 (${TABLE.length}개)`, () => {
  for (const [text, record, left, expected] of TABLE) {
    const found = unproven(text, record, left);
    assert.equal(found?.kind ?? null, expected, text);
  }
  assert.ok(TABLE.length >= 30);
});

test("coach: 먼저 한 번 되돌리고, 그래도 같으면 답을 지우지 않고 사실을 덧붙인다. 물음에는 끼지 않는다", () => {
  const base = { steps: 1, calls: 1, acts: 1, wrote: true, left: 0, record: [OPEN] };
  const coach = createCoach("메모장에 안녕 적어서 저장해 줘");
  const first = coach({ text: "파일이 저장되었어요.", ...base });
  assert.match(first.again, /저장하거나 만든 일에 맞는 도구를 성공시킨 기록이 없다/);
  const second = coach({ text: "파일이 저장되었어요.", ...base });
  assert.match(second.say, /^파일이 저장되었어요\.\n\n\(앱 기록에는 저장하거나 만든 일이 남아 있지 않아요/);
  // 기록이 있으면 그대로
  assert.equal(createCoach("메모장에 안녕 적어서 저장해 줘")({ text: "파일이 저장되었어요.", ...base, record: [OPEN, call("press_keys", { keys: "ctrl+s" })] }), null);
  // 부탁이 아니라 물음이면 옛일을 말해도 잡지 않는다
  assert.equal(createCoach("그 파일 저장했어?")({ text: "네, 저장했어요.", ...base }), null);
  // 기록을 모르는 옛 호출은 건드리지 않는다
  assert.equal(createCoach("메모장에 안녕 적어 줘")({ text: "파일이 저장되었어요.", ...{ ...base, record: undefined } }), null);
});

test("agent: 저장했다고만 하면 되돌려 실제로 저장하게 하고, 도구가 실패했는데 했다고 하면 사실을 덧붙인다", async () => {
  const run = async (answers, results) => {
    const told = [];
    const agent = createAgent({
      desk: { begin() {}, reset() {}, forget() {}, left: () => 0, call: async () => results.shift() || { text: "했어요" } },
      createConversation: () => ({ small: true, addUser: (text) => told.push(text), addResults() {}, next: async () => answers.shift() }),
    });
    return { text: (await agent.run("메모장에 안녕 적어서 저장해 줘")).text, told };
  };
  const type = { calls: [{ id: "1", name: "type_text", args: { window: 1, text: "안녕" } }] };
  const save = { calls: [{ id: "2", name: "press_keys", args: { window: 1, keys: ["ctrl", "s"] } }] };
  const lie = { text: "메모장에 적고 저장했어요.", calls: [] };
  const fixed = await run([type, lie, save, { text: "저장했어요.", calls: [] }], []);
  assert.equal(fixed.text, "저장했어요.");
  assert.ok(fixed.told.some((text) => /성공시킨 기록이 없다/.test(text)));
  const stubborn = await run([type, lie, lie], []);
  assert.match(stubborn.text, /메모장에 적고 저장했어요\.\n\n\(앱 기록에는 저장하거나 만든 일이 남아 있지 않아요/);
  // 도구가 실패한 것은 기록에서 성공으로 치지 않는다
  const failed = await run([type, save, lie, lie], [{ text: "넣었어요" }, { text: "안 됐어요", ok: false }]);
  assert.match(failed.text, /앱 기록에는/);
});
