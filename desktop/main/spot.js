// 위젯의 자리 계산. 동그라미(spot)는 펴고 접고 옮겨도 화면의 그 자리에 있고, 시트만 위나 아래로, 왼쪽이나 오른쪽으로 편다.
// 창은 동그라미를 한가운데 둔 넉넉한 크기로 늘 같게 둔다. 펴는 쪽이 바뀌어도 창이 움직이지 않아, 그림이 늦게 따라와 엉뚱한 자리에 깜빡이는 일이 없다.
const PAD = 22; // 그림자가 들어갈 둘레
const PILL = 56;
const EDGE = PILL / 2 + PAD; // 시트를 그리는 칸의 가장자리에서 동그라미 가운데까지

/** 두 네모가 겹치는 넓이 */
const shared = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * @param {{ spot: {x,y}, size: {width,height}, area: object, scale: number, displays?: {bounds,scaleFactor}[], tight?: boolean }} input
 * @returns {{ side: "up"|"down", flip: boolean, window: object, box: {top,right,bottom,left} }} window: 창의 자리, box: 창의 네 변에서 시트를 그리는 칸까지
 */
const layout = ({ spot, size, area, scale, displays = [], tight = false }) => {
  // 위쪽 절반에 두면 아래로, 아래쪽 절반에 두면 위로 편다
  const side = spot.y < area.y + area.height / 2 ? "down" : "up";
  const room = side === "up" ? spot.y + EDGE - area.y : area.y + area.height - spot.y + EDGE;
  const height = Math.round(Math.min(size.height, room));
  // 동그라미 오른쪽으로 편다. 오른쪽에 자리가 없으면 왼쪽으로 편다. 어느 쪽도 모자라면 넓은 쪽으로, 화면 안에 들어오는 만큼만 편다
  const right = area.x + area.width - spot.x + EDGE + PAD;
  const left = spot.x - area.x + EDGE + PAD;
  const flip = size.width > right && left > right;
  const width = Math.round(Math.min(size.width, flip ? left : right));
  const [cx, cy] = [Math.round(spot.x), Math.round(spot.y)];
  const inner = { width, height, x: flip ? cx + EDGE - width : cx - EDGE, y: side === "up" ? cy + EDGE - height : cy - EDGE };
  const [w, h] = [size.width - EDGE, size.height - EDGE];
  const wide = { x: cx - w, y: cy - h, width: w * 2, height: h * 2 };
  // Windows는 창이 가장 많이 걸친 모니터의 배율을 쓴다. 배율이 다른 모니터에 더 걸칠 만하면 보이는 칸만큼만 잡는다
  const on = (same) => Math.max(0, ...displays.filter((item) => (item.scaleFactor === scale) === same).map((item) => shared(wide, item.bounds)));
  const mixed = on(false) > on(true) * 0.9;
  const window = tight || mixed ? inner : wide;
  return { side, flip, window, box: { top: inner.y - window.y, left: inner.x - window.x, right: window.x + window.width - inner.x - inner.width, bottom: window.y + window.height - inner.y - inner.height } };
};

module.exports = { layout, PAD, PILL };
