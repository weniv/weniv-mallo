// 위키 그래프의 배치 (화면 코드라 vm으로 읽는다)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { GRAPH, readGraph, boxOf, moveNodes } = vm.runInNewContext(`${fs.readFileSync(path.join(__dirname, "../desktop/renderer/graph.js"), "utf8")}\n({ GRAPH, readGraph, boxOf, moveNodes })`);
const page = (title, ...to) => ({ title, text: to.map((name) => `[[${name}]]`).join(" ") });

test("글 속의 [[쪽 이름]]만 선이 되고, 사용자는 덩어리마다 한 번 이어진다", () => {
  const { links, mine, near } = readGraph([page("가", "나비", "없는 쪽", "가"), page("나비", "가|다르게 적은 이름"), page("홀로")]);
  assert.equal(links.length, 1);
  assert.deepEqual([...near.get("가")], ["나비"]);
  assert.deepEqual([...mine].sort(), ["가", "홀로"]);
});

test("자리를 잡으면 이름표가 겹치지 않고, 칸을 벗어나지 않고, 멈춘다", () => {
  const names = ["하늘상사", "바다물산", "결과보고서 쓰는 법", "견적서 쓰는 법", "문서 모양", "만든 파일", "메일 답장 말투", "주간 회의", "월말 정리", "세금계산서"];
  const pages = names.map((name, index) => page(name, names[(index * 3 + 1) % 4]));
  const { links, mine } = readGraph(pages);
  const { width, height } = GRAPH;
  const me = { title: "나", me: true, size: 15, x: width / 2, y: height / 2 };
  const nodes = [me, ...pages.map(({ title }, index) => ({ title, name: title, size: 8, x: width / 2 + index, y: height / 2 - index }))];
  for (const node of nodes) node.box = boxOf(node);
  const of = new Map(nodes.map((node) => [node.title, node]));
  const lines = [...mine.map((title) => ({ from: me, to: of.get(title) })), ...links.map(([a, b]) => ({ from: of.get(a), to: of.get(b) }))];
  let last = 0;
  for (let heat = 1; heat > 0.03; heat *= 0.982) {
    const was = nodes.map(({ x, y }) => [x, y]);
    moveNodes(nodes, lines, heat);
    last = Math.max(...nodes.map(({ x, y }, index) => Math.hypot(x - was[index][0], y - was[index][1])));
  }
  assert.ok(last < 0.5, `끝에 ${last}만큼 움직였다`);
  for (const one of nodes) {
    assert.ok(one.x - one.box.side >= 0 && one.x + one.box.side <= width && one.y - one.box.up >= 0 && one.y + one.box.down <= height, `${one.title}이 칸을 벗어났다`);
    for (const two of nodes) {
      if (one === two || one.y > two.y) continue;
      assert.ok(one.box.side + two.box.side - Math.abs(one.x - two.x) < 3 || one.box.down + two.box.up - (two.y - one.y) < 3, `${one.title}과 ${two.title}이 겹쳤다`);
    }
  }
});
