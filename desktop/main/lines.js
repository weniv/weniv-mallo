// 흘러오는 글을 줄바꿈(\n)으로만 자른다. node:readline은 메시지 속 특수 줄바꿈(U+2028·U+2029)에서도 잘라서, 카카오톡 같은 화면의 JSON이 깨진다.
const { StringDecoder } = require("node:string_decoder");

const onLines = (stream, handle) => {
  const decoder = new StringDecoder("utf8");
  let parts = [];
  stream.on("data", (chunk) => {
    const pieces = decoder.write(chunk).split("\n");
    parts.push(pieces[0]);
    for (const piece of pieces.slice(1)) {
      const line = parts.join("");
      parts = [piece];
      handle(line);
    }
  });
};

module.exports = { onLines };
