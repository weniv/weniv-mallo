const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(path.join(__dirname, "../desktop/renderer/talk.css"), "utf8");
const rule = (selector) => css.split("}").find((block) => block.split("{")[0].trim() === selector) || "";

// 키보드로 옮겨 다니는 사람이 어디에 있는지 보이게: 입력 칸의 초점 표시는 눈에 띄는 색이어야 한다 (회색 테두리 한 줄로는 안 보인다)
test("대화 창 찾기 칸은 초점이 오면 눈에 띄는 테두리를 보인다", () => {
  const block = rule(".find input:focus");
  assert.match(block, /outline:\s*2px solid var\(--primaryA11y\)/);
});

test("대화 창 입력 막대는 초점이 오면 눈에 띄는 색 테두리를 보인다", () => {
  assert.match(rule(".input:focus-within"), /border-color:\s*var\(--primaryA11y\)/);
});

// 화면은 인라인 스타일을 막는다(CSP style-src 'self'). 그래프 라이브러리가 <style>을 끼워 넣으면 콘솔에 오류가 난다
test("force-graph는 스스로 <style>을 끼워 넣지 않고, 필요한 스타일은 talk.css에 있다", () => {
  const lib = fs.readFileSync(path.join(__dirname, "../desktop/renderer/vendor/force-graph.min.js"), "utf8");
  assert.ok(!lib.includes('createElement("style")'));
  assert.match(css, /\.force-graph-container canvas/);
  assert.match(css, /\.force-graph-container \.grabbable/);
});
