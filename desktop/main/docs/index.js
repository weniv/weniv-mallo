// 문서를 하나씩 읽는다. 한 파일에 오래 걸리면 일꾼을 끝내고 다음 파일로 간다
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const createDocReader = ({ limit = 20_000 } = {}) => {
  let worker = null;
  let count = 0;
  const close = () => {
    worker?.terminate();
    worker = null;
  };
  const read = (file) =>
    new Promise((resolve, reject) => {
      const id = (count += 1);
      worker ||= new Worker(path.join(__dirname, "worker.js"), { resourceLimits: { maxOldGenerationSizeMb: 700 } });
      const me = worker;
      const done = (action, value, broken) => {
        clearTimeout(timer);
        me.off("message", hear);
        me.off("error", fail);
        me.off("exit", gone);
        if (broken && worker === me) close();
        action(value);
      };
      const hear = (message) => message.id === id && (message.error ? done(reject, new Error(message.error)) : done(resolve, message.text));
      const fail = (error) => done(reject, error, true);
      const gone = () => done(reject, new Error("읽다가 멈춘 파일"), true);
      const timer = setTimeout(() => done(reject, new Error("읽는 데 너무 오래 걸리는 파일"), true), limit);
      me.on("message", hear);
      me.on("error", fail);
      me.on("exit", gone);
      me.postMessage({ id, file });
    });
  return { read, close };
};

module.exports = { createDocReader };
