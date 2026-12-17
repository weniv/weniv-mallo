// 커서 여러 개를 움직인다. 요소의 transform만 바꿔 그려서(합성만) 화면 전체를 덮어도 가볍다.
// 움직임은 2026 제주 AI 컨퍼런스 첫 화면의 생각을 따른다: 한 곳에서 튀어나와 글줄을 따라 일하고, 끝나면 빨려 들어간다.
const COUNT = 5;
const FLIGHT = 420; // desktop/main/cursors.js와 같은 값
const GAP = 70;
const OUT = "cubic-bezier(0.16, 0.84, 0.3, 1)";
const OUT_Y = "cubic-bezier(0.3, 0.9, 0.35, 1.04)";
const IN = "cubic-bezier(0.6, 0, 0.9, 0.35)";
const still = matchMedia("(prefers-reduced-motion: reduce)");

const create = (name, parent, className) => {
  const node = document.createElement(name);
  node.className = className;
  parent.append(node);
  return node;
};

const crew = Array.from({ length: COUNT }, () => {
  const root = create("div", document.body, "cursor");
  const lift = create("div", root, "lift");
  const ring = create("div", lift, "ring");
  const body = create("div", lift, "body");
  body.insertAdjacentHTML("beforeend", '<svg class="arrow" viewBox="-1 -1 14 17.3"><path d="M0 0 L0 15.5 L4.8 11.2 L12 11 Z"/></svg>');
  return { root, lift, body, ring, label: create("span", body, "label"), x: 0, y: 0, out: false, used: 0 };
});
let clock = 0;

/** 지금 실제로 보이는 자리에서 이어 움직인다 (날아가는 도중에 다음 일이 와도 튀지 않게) */
const now = (cursor) => {
  const { left, top } = cursor.ring.getBoundingClientRect();
  return { x: left + 24, y: top + 24 };
};
const animate = (node, frames, options) => {
  node.getAnimations().forEach((animation) => animation.cancel());
  return node.animate(frames, { fill: "both", ...options });
};
const move = (cursor, x, y, { duration = FLIGHT, delay = 0, easeX = OUT, easeY = OUT_Y, from = now(cursor) } = {}) => {
  const time = still.matches ? { duration: 1, delay: 0 } : { duration, delay };
  animate(cursor.root, [{ transform: `translateX(${from.x}px)` }, { transform: `translateX(${x}px)` }], { ...time, easing: easeX });
  animate(cursor.lift, [{ transform: `translateY(${from.y}px)` }, { transform: `translateY(${y}px)` }], { ...time, easing: easeY });
  Object.assign(cursor, { x, y, used: (clock += 1) });
};
const tag = (cursor, text) => {
  cursor.label.classList.toggle("on", !!text);
  if (!text) return;
  cursor.label.textContent = text;
  cursor.label.classList.toggle("left", cursor.x > innerWidth - 220);
  cursor.label.classList.toggle("up", cursor.y > innerHeight - 70);
};
const clear = () => crew.forEach((cursor) => tag(cursor, ""));

/** 위젯에서 튀어나오거나, 있던 자리에서 날아간다 */
const fly = (cursor, home, x, y, delay = 0) => {
  if (!cursor.out) {
    cursor.out = true;
    cursor.root.classList.add("out");
    move(cursor, x, y, { delay, from: home });
    animate(cursor.body, [{ transform: "scale(0)" }, { transform: "scale(1)", offset: 0.45 }, { transform: "scale(1)" }], { duration: FLIGHT, delay, easing: "ease-out" });
  } else move(cursor, x, y, { delay });
};
/** 글줄을 따라 왼쪽에서 오른쪽으로 훑는다 */
const sweep = (cursor, rect, delay) => {
  if (still.matches || rect.w < 24) return;
  const { x, y } = cursor;
  setTimeout(() => {
    if (cursor.x !== x || cursor.y !== y || !cursor.out) return;
    move(cursor, rect.x + Math.min(rect.w, 900), y, { duration: Math.min(Math.max(rect.w * 1.6, 420), 1300), easeX: "cubic-bezier(0.35, 0, 0.35, 1)", easeY: "linear", from: { x, y } });
  }, delay);
};
const pulse = (cursor) => {
  if (still.matches) return;
  animate(cursor.ring, [{ opacity: 1, transform: "scale(0.2)" }, { opacity: 0, transform: "scale(1.25)" }], { duration: 480, delay: FLIGHT, easing: "ease-out", fill: "none" });
  cursor.body.animate([{ transform: "scale(1)" }, { transform: "scale(0.82)" }, { transform: "scale(1)" }], { duration: 190, delay: FLIGHT - 40 });
};
/** 가장 가까이 있는 커서. 나와 있는 것이 없으면 첫째 */
const nearest = (x, y) => crew.filter((cursor) => cursor.out).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0] || crew[0];
const oldest = () => crew.find((cursor) => !cursor.out) || [...crew].sort((a, b) => a.used - b.used)[0];
/** 자리 가운데 다른 커서의 이름표와 겹치지 않는 곳 */
const free = ({ x, y }, cursor) => crew.every((other) => other === cursor || !other.out || Math.abs(other.x - x) > 190 || Math.abs(other.y - y) > 48);
const apart = (rects, cursor) => rects.find((rect) => free(rect, cursor)) || rects[0];
/** 보이는 창이 없는 일(뒤에서 하는 일)은 위젯 둘레에서 한다 */
const around = ({ x, y }, index) => {
  const up = y > innerHeight / 2 ? -1 : 1;
  const angle = [-0.5, 0.5, -0.16, 0.2, 0.84][index % COUNT] * 1.25;
  return { x: x + Math.sin(angle) * 300, y: y + up * (56 + Math.cos(angle) * 70) };
};

/** 자리에 머무는 동안에도 하나씩 조금 움직여, 멈춘 것이 아니라 일하는 중임을 보인다 */
let drifting = null;
const drift = () => {
  clearTimeout(drifting);
  if (still.matches) return;
  drifting = setTimeout(() => {
    const team = crew.filter((cursor) => cursor.out);
    if (!team.length) return;
    const cursor = team[Math.floor(Math.random() * team.length)];
    const x = Math.min(Math.max(cursor.x + (Math.random() - 0.4) * 180, 20), innerWidth - 60);
    const y = Math.min(Math.max(cursor.y + (Math.random() - 0.5) * 46, 20), innerHeight - 80);
    const { used } = cursor;
    if (free({ x, y }, cursor)) move(cursor, x, y, { duration: 900, easeX: "cubic-bezier(0.4, 0, 0.2, 1)", easeY: "cubic-bezier(0.4, 0, 0.2, 1)" });
    cursor.used = used;
    drift();
  }, 900 + Math.random() * 700);
};

const acts = {
  read({ label, rects, home, center }) {
    if (!rects.length) return acts.near({ label, home, center });
    clear();
    const team = crew.slice(0, rects.length);
    team.forEach((cursor, index) => {
      const rect = rects[index];
      fly(cursor, home, rect.x, rect.y + rect.h / 2, index * GAP);
      sweep(cursor, rect, FLIGHT + index * GAP);
    });
    tag(team[0], label);
  },
  near({ label, home, center }) {
    clear();
    const count = crew.some((cursor) => cursor.out) ? 1 : 3;
    for (let i = 0; i < count; i += 1) {
      const cursor = count === 1 ? oldest() : crew[i];
      const spot = around(center, crew.indexOf(cursor));
      fly(cursor, home, spot.x, spot.y, i * GAP);
      if (!i) tag(cursor, label);
    }
  },
  click({ label, rects, home, center }) {
    if (!rects.length) return acts.near({ label, home, center });
    clear();
    const x = rects[0].x + rects[0].w / 2;
    const y = rects[0].y + rects[0].h / 2;
    const cursor = nearest(x, y);
    fly(cursor, home, x, y);
    pulse(cursor);
    tag(cursor, label);
  },
  type({ label, rects, home, center }) {
    if (!rects.length) return acts.near({ label, home, center });
    clear();
    const rect = { ...rects[0], x: rects[0].x + 12, w: Math.max(rects[0].w - 40, 0) };
    const y = rect.y + Math.min(rect.h / 2, 24);
    const cursor = nearest(rect.x, y);
    fly(cursor, home, rect.x, y);
    sweep(cursor, rect, FLIGHT);
    tag(cursor, label);
  },
  /** 위니브 앱의 일: 할 때마다 다른 커서가 나와 이름표를 달고 앉는다. 앞의 이름표도 남겨 여럿이 일하는 모습이 된다 */
  app({ label, rects, home, center }) {
    const cursor = oldest();
    const spot = apart(rects, cursor) || around(center, crew.indexOf(cursor));
    crew.filter((other) => other.label.classList.contains("on")).sort((a, b) => b.used - a.used).slice(2).forEach((other) => tag(other, ""));
    fly(cursor, home, spot.x, spot.y);
    tag(cursor, label);
    // 처음 나올 때는 이름표 없는 커서 둘이 함께 나와 거든다
    if (crew.filter((item) => item.out).length === 1) rects.slice(1, 3).forEach((rect, index) => fly(oldest(), home, rect.x, rect.y, (index + 1) * GAP));
  },
  stay({ label, home, center }) {
    const cursor = [...crew].filter((item) => item.out).sort((a, b) => b.used - a.used)[0];
    if (!cursor) return acts.near({ label, home, center });
    clear();
    tag(cursor, label);
  },
  think() {
    clear();
  },
  home({ home }) {
    clear();
    crew.filter((cursor) => cursor.out).forEach((cursor, index) => {
      cursor.out = false;
      const delay = index * 45;
      move(cursor, home.x, home.y, { duration: 440, delay, easeX: IN, easeY: IN });
      animate(cursor.body, [{ transform: "scale(1)" }, { transform: "scale(1)", offset: 0.4 }, { transform: "scale(0)" }], { duration: 440, delay, easing: "ease-in" });
      setTimeout(() => !cursor.out && cursor.root.classList.remove("out"), 460 + delay);
    });
  },
};

window.cursors.on((message) => {
  if (message.fresh) crew.forEach((cursor) => { cursor.out = false; cursor.root.classList.remove("out"); });
  acts[message.type]?.(message);
  if (message.type === "home") clearTimeout(drifting);
  else drift();
});
