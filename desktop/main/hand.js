// 손: native/hand(Rust)를 띄워 표준 입출력으로 부탁하고 답을 받는다. 멈추면 프로그램째 끝내서 하던 입력도 바로 멈춘다.
const { spawn } = require("node:child_process");
const { onLines } = require("./lines");

class HandError extends Error {
  constructor(message, code = "HAND") { super(message); this.code = code; }
}

const createHand = ({ file, spawnImpl = spawn, onLog = () => {} }) => {
  let child = null;
  let ready = null;
  let next = 0;
  const waiting = new Map();

  const drop = (error) => {
    for (const { reject, timer } of waiting.values()) { clearTimeout(timer); reject(error); }
    waiting.clear();
    child = null;
    ready = null;
  };

  const start = () => {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      const own = spawnImpl(file, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      child = own;
      const timer = setTimeout(() => { own.kill(); reject(new HandError("손 프로그램이 켜지지 않았어요.")); }, 15000);
      own.on("error", (error) => { clearTimeout(timer); reject(new HandError(`손 프로그램을 켜지 못했어요: ${error.message}`)); if (child === own) drop(error); });
      own.on("exit", () => { clearTimeout(timer); reject(new HandError("손 프로그램이 꺼졌어요.")); if (child === own) drop(new HandError("멈췄어요.", "STOPPED")); });
      own.stdin.on("error", () => {});
      own.stderr.on("data", (data) => onLog(String(data)));
      onLines(own.stdout, (line) => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        if (message.ready) { clearTimeout(timer); resolve(message.tools); return; }
        const item = waiting.get(message.id);
        if (!item) return;
        waiting.delete(message.id);
        clearTimeout(item.timer);
        item.resolve(message.result);
      });
    });
    ready.catch(() => {});
    return ready;
  };

  const call = async (tool, args = {}, timeout = 20000) => {
    await start();
    return new Promise((resolve, reject) => {
      const id = ++next;
      const own = child;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new HandError("프로그램이 제때 답하지 않았어요.", "TIMEOUT"));
        // 멈춰 버린 손은 다음 부탁에 또 막힌다. 끝내고 다음 부탁 때 새로 띄운다 (함께 기다리던 부탁도 멈췄다고 알린다)
        if (child === own) { drop(new HandError("멈췄어요.", "STOPPED")); own.kill(); }
      }, timeout);
      waiting.set(id, { resolve, reject, timer });
      if (!own || child !== own) { clearTimeout(timer); waiting.delete(id); reject(new HandError("손 프로그램이 꺼졌어요.", "STOPPED")); return; }
      own.stdin.write(`${JSON.stringify({ id, tool, args })}\n`);
    });
  };

  return { start, call, pid: () => child?.pid, stop: () => { const own = child; if (own) { drop(new HandError("멈췄어요.", "STOPPED")); own.kill(); } } };
};

module.exports = { createHand, HandError };
