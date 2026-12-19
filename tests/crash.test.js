const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { installCrashGuard } = require("../desktop/main/crash");

test("처리되지 않은 오류는 기록에 남기고 알리며, 기록·알림이 실패해도 던지지 않는다", () => {
  const proc = new EventEmitter();
  const logged = [];
  const faults = [];
  installCrashGuard({ proc, log: { add: (entry) => logged.push(entry) }, onFault: (info) => faults.push(info) });
  proc.emit("unhandledRejection", Object.assign(new Error("디스크가 가득 찼어요 C:\\Users\\홍길동\\a.txt"), { code: "ENOSPC" }));
  proc.emit("uncaughtException", new TypeError("x"));
  proc.emit("unhandledRejection", "문자열 이유");
  proc.emit("unhandledRejection", null);
  assert.equal(logged.length, 4);
  assert.deepEqual(logged.slice(0, 2).map((entry) => [entry.type, entry.kind, entry.code]), [["crash", "unhandledRejection", "ENOSPC"], ["crash", "uncaughtException", "TypeError"]]);
  assert.deepEqual(faults[0], { kind: "unhandledRejection", code: "ENOSPC" });
  assert.doesNotMatch(logged[0].where, /홍길동/);

  const other = new EventEmitter();
  const off = installCrashGuard({ proc: other, log: { add: () => { throw new Error("log"); } }, onFault: () => { throw new Error("fault"); } });
  assert.doesNotThrow(() => other.emit("uncaughtException", new Error("a")));
  off();
  assert.equal(other.listenerCount("uncaughtException"), 0);
});
