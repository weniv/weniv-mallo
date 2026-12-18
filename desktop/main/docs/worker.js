// 문서의 글을 꺼내는 일꾼. 깨졌거나 아주 큰 파일에 걸려도 앱은 멈추지 않는다
const { parentPort } = require("node:worker_threads");
const { readDocument } = require("./read");

parentPort.on("message", async ({ id, file }) => {
  try {
    parentPort.postMessage({ id, text: await readDocument(file) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.message || error).slice(0, 200) });
  }
});
