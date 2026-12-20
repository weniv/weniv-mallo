const test = require("node:test");
const assert = require("node:assert/strict");
const { layout, PAD, PILL } = require("../desktop/main/spot");

const area = { x: 0, y: 0, width: 1920, height: 1032 };
const size = { width: 480, height: 680 };
const one = [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.5 }];
const at = (x, y, more = {}) => layout({ spot: { x, y }, size, area, scale: 1.5, displays: one, ...more });
/** 화면에서 시트를 그리는 칸 */
const boxOf = ({ window: w, box }) => ({ left: w.x + box.left, top: w.y + box.top, right: w.x + w.width - box.right, bottom: w.y + w.height - box.bottom });

test("어디로 옮겨도 동그라미는 창의 같은 자리에 있고 창 크기가 같다 (펴는 쪽이 바뀔 때 깜빡이지 않게)", () => {
  const spots = [[400, 900], [400, 100], [1850, 900], [1850, 100], [960, 515], [960, 517]];
  const seen = new Set(spots.map(([x, y]) => { const { window: w } = at(x, y); return [x - w.x, y - w.y, w.width, w.height].join(); }));
  assert.equal(seen.size, 1);
});

test("펴는 칸은 화면 안에 있고, 동그라미는 그 칸의 모서리에 있다", () => {
  for (const [x, y] of [[400, 900], [400, 100], [1850, 900], [1850, 100], [60, 516]]) {
    const result = at(x, y);
    const box = boxOf(result);
    assert.ok(box.top >= -PAD && box.bottom <= area.height + PAD && box.right <= area.width + PAD && box.left >= -PAD, `${x},${y}`);
    const edge = PAD + PILL / 2;
    assert.equal(result.flip ? box.right - x : x - box.left, edge);
    assert.equal(result.side === "up" ? box.bottom - y : y - box.top, edge);
  }
});

test("배율이 다른 모니터에 더 걸치거나 큰 창을 못 만들면 보이는 칸만큼만 잡는다", () => {
  const none = { top: 0, left: 0, right: 0, bottom: 0 };
  const beside = [...one, { bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }];
  assert.deepEqual(at(1905, 900, { displays: beside }).box, none);
  // 조금 걸친 것은 괜찮다 (가장 많이 걸친 모니터의 배율을 쓴다)
  assert.notDeepEqual(at(1800, 900, { displays: beside }).box, none);
  assert.notDeepEqual(at(400, 900, { displays: beside }).box, none);
  assert.deepEqual(at(400, 900, { tight: true }).box, none);
});

test("크게 보기처럼 넓은 칸도 좁은 화면에서는 화면 안에 들어오는 만큼만 편다", () => {
  const wide = { width: 720, height: 860 };
  for (const width of [800, 1024, 1280, 1366]) {
    const small = { x: 0, y: 0, width, height: 600 };
    for (let x = 40; x <= width - 40; x += 20) for (const y of [40, 560]) {
      const box = boxOf(layout({ spot: { x, y }, size: wide, area: small, scale: 1, displays: [{ bounds: small, scaleFactor: 1 }] }));
      assert.ok(box.left >= -PAD && box.right <= width + PAD && box.top >= -PAD && box.bottom <= small.height + PAD, `${width}: ${x},${y}`);
      assert.ok(box.right - box.left >= Math.min(720, width / 2), `${width}: ${x} 너무 좁다`);
    }
  }
});
