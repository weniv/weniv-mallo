const test = require("node:test");
const assert = require("node:assert/strict");
const { addMessage, MAX_MESSAGES } = require("../desktop/main/messages");

test("대화 줄은 몇 번을 이어 부탁해도 200개를 넘지 않고 오래된 것부터 빠진다", () => {
  const list = [];
  for (let id = 1; id <= 1000; id += 1) {
    addMessage(list, { id, role: "user" });
    addMessage(list, { id: id + 0.5, role: "ai" }); // 스트리밍 답도 같은 길로 더한다
  }
  assert.equal(list.length, MAX_MESSAGES);
  assert.equal(list.at(-1).id, 1000.5);
  assert.equal(list[0].id, 901);
});
