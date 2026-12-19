const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createHand } = require("../desktop/main/hand");

const fake = (behave) => {
  const children = [];
  const spawnImpl = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: false, kill() { this.killed = true; this.emit("exit"); } });
    children.push(child);
    child.stdin.on("data", (chunk) => behave(child, JSON.parse(String(chunk)), children.length));
    setImmediate(() => child.stdout.write('{"ready":true,"tools":[]}\n'));
    return child;
  };
  return { children, spawnImpl };
};

test("손이 제때 답하지 않으면 그 손을 끝내고, 다음 부탁 때 새로 띄운다", async () => {
  const { children, spawnImpl } = fake((child, message, number) => {
    if (number === 1) return; // 첫 손은 멈춰 있다
    child.stdout.write(`${JSON.stringify({ id: message.id, result: "됐어요" })}\n`);
  });
  const hand = createHand({ file: "hand.exe", spawnImpl });
  await assert.rejects(() => hand.call("click", {}, 30), { code: "TIMEOUT" });
  assert.equal(children[0].killed, true);
  assert.equal(await hand.call("click", {}, 1000), "됐어요");
  assert.equal(children.length, 2);
});

test("멈춘 손을 끝낼 때 함께 기다리던 부탁도 멈췄다고 알린다 (영영 기다리지 않는다)", async () => {
  const { spawnImpl } = fake(() => {});
  const hand = createHand({ file: "hand.exe", spawnImpl });
  const slow = hand.call("a", {}, 5000);
  const quick = hand.call("b", {}, 30);
  const results = await Promise.allSettled([slow, quick]);
  assert.equal(results[1].reason.code, "TIMEOUT");
  assert.equal(results[0].status, "rejected");
});
