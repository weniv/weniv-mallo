// 위키를 그물로 그린다. 쪽은 점, 글 속의 [[쪽 이름]]은 선, 가운데는 사용자다. 적힌 것만 그린다.
// 자리를 다 잡으면 멈춘다. 점을 끌면 이어진 점이 따라온다.
const GRAPH = { width: 400, height: 270, names: 14 };
const GHOSTS = ["자주 연락하는 사람", "되풀이하는 일", "일하는 순서", "좋아하는 문서 모양", "만든 파일"];
const ME = "나";

const svgNode = (name, values = {}, text = "") => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(values)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
};

const shorten = (title) => (title.length > 11 ? `${title.slice(0, 10)}…` : title);
/** 쪽과 선을 찾는다. 사용자는 덩어리마다 가장 많이 이어진 쪽에 잇는다 */
const readGraph = (pages) => {
  const titles = new Set(pages.map((page) => page.title));
  const links = new Map();
  for (const { title, text } of pages) {
    for (const [, raw] of text.matchAll(/\[\[([^\]|#]+)/g)) {
      const name = raw.trim();
      if (titles.has(name) && name !== title) links.set([title, name].sort().join("\n"), [title, name]);
    }
  }
  const near = new Map(pages.map(({ title }) => [title, new Set()]));
  for (const [a, b] of links.values()) {
    near.get(a).add(b);
    near.get(b).add(a);
  }
  const mine = [];
  const seen = new Set();
  for (const { title } of [...pages].sort((a, b) => near.get(b.title).size - near.get(a.title).size)) {
    if (seen.has(title)) continue;
    mine.push(title);
    const queue = [title];
    while (queue.length) {
      const page = queue.pop();
      if (seen.has(page)) continue;
      seen.add(page);
      queue.push(...near.get(page));
    }
  }
  return { links: [...links.values()], near, mine };
};

/** 점과 이름표가 차지하는 네모 (가로 절반, 위, 아래) */
const boxOf = ({ me, size, name }) => ({ side: Math.max(size + 3, me || !name ? 0 : [...name].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 255 ? 11 : 6.6), 0) / 2 + 3), up: size + 3, down: me || !name ? size + 3 : size + 18 });

/** 자리를 조금 옮긴다. 이어진 점은 당기고, 나머지는 밀고, 이름표가 겹치면 떼어 놓는다 */
const moveNodes = (nodes, lines, heat, held = null) => {
  const { width, height } = GRAPH;
  const ideal = 0.74 * Math.sqrt((width * height) / nodes.length);
  for (const node of nodes) {
    node.vx = (width / 2 - node.x) * 0.02;
    node.vy = (height / 2 - node.y) * 0.05;
  }
  for (let a = 0; a < nodes.length; a += 1) {
    for (let b = a + 1; b < nodes.length; b += 1) {
      const one = nodes[a];
      const two = nodes[b];
      const dx = (one.x - two.x || 0.5) * 0.72; // 칸이 넓으니 옆으로 더 벌린다
      const dy = one.y - two.y || 0.5;
      const far = Math.max(6, Math.hypot(dx, dy));
      const push = Math.min(14, (ideal * ideal) / far / 12);
      one.vx += (dx / far) * push;
      one.vy += (dy / far) * push;
      two.vx -= (dx / far) * push;
      two.vy -= (dy / far) * push;
    }
  }
  for (const { from, to } of lines) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const far = Math.hypot(dx, dy) || 1;
    const pull = (far * far) / ideal / 14;
    from.vx += (dx / far) * pull;
    from.vy += (dy / far) * pull;
    to.vx -= (dx / far) * pull;
    to.vy -= (dy / far) * pull;
  }
  const most = 2 + 12 * heat;
  for (const node of nodes) {
    if (node === held || node.me) continue;
    const speed = Math.hypot(node.vx, node.vy) || 1;
    const go = Math.min(speed, most) / speed * Math.min(1, heat * 1.6);
    node.x += node.vx * go;
    node.y += node.vy * go;
  }
  for (let a = 0; a < nodes.length; a += 1) {
    for (let b = a + 1; b < nodes.length; b += 1) {
      const one = nodes[a];
      const two = nodes[b];
      const wide = one.box.side + two.box.side - Math.abs(one.x - two.x);
      const tall = one.y < two.y ? one.box.down + two.box.up - (two.y - one.y) : two.box.down + one.box.up - (one.y - two.y);
      if (wide <= 0 || tall <= 0) continue;
      const flat = tall <= wide * 1.4; // 위아래로 떼는 편이 조금만 움직여도 된다
      const gap = (flat ? tall : wide) * 0.5;
      const sign = (flat ? one.y <= two.y : one.x <= two.x) ? -1 : 1;
      const first = one === held || one.me ? 0 : two === held || two.me ? 1 : 0.5;
      one[flat ? "y" : "x"] += sign * gap * first;
      two[flat ? "y" : "x"] -= sign * gap * (one === held || one.me ? 1 : two === held || two.me ? 0 : 0.5);
    }
  }
  for (const node of nodes) {
    if (node === held) continue;
    if (node.me) [node.x, node.y] = [width / 2, height / 2 - 4]; // 사용자는 늘 가운데
    node.x = Math.min(width - node.box.side - 4, Math.max(node.box.side + 4, node.x));
    node.y = Math.min(height - node.box.down - 4, Math.max(node.box.up + 4, node.y));
  }
};

/**
 * @param {{ svg: SVGElement, onPick: (title: string) => void, calm: () => boolean }} options calm: 움직임을 줄인다
 */
const createGraph = ({ svg, onPick, calm }) => {
  const { width, height } = GRAPH;
  const step = () => {
    moveNodes(nodes, lines, heat, held);
    heat *= 0.982;
  };
  const kept = new Map(); // 다시 그려도 점이 제자리에 있게 한다
  let nodes = [];
  let lines = [];
  let heat = 0;
  let frame = 0;
  let picked = "";
  let held = null;

  const paint = () => {
    for (const { from, to, line } of lines) for (const [key, value] of [["x1", from.x], ["y1", from.y], ["x2", to.x], ["y2", to.y]]) line.setAttribute(key, value.toFixed(1));
    for (const { x, y, group } of nodes) group.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  };
  const run = (warm) => {
    heat = Math.max(heat, warm);
    cancelAnimationFrame(frame);
    if (calm() && !held) {
      while (heat > 0.03) step();
      paint();
      return;
    }
    const tick = () => {
      step();
      step();
      paint();
      for (const node of nodes) kept.set(node.title, [node.x, node.y]);
      if (heat > 0.03 || held) frame = requestAnimationFrame(tick);
    };
    tick();
  };

  /** 고른 쪽과 이어진 쪽만 밝게 둔다 */
  const light = (titles) => {
    const on = new Set(titles);
    const near = new Set(on);
    for (const { from, to, line } of lines) {
      const lit = on.has(from.title) || on.has(to.title);
      line.classList.toggle("lit", on.size > 0 && lit);
      line.classList.toggle("dim", on.size > 0 && !lit);
      if (lit) near.add(from.title).add(to.title);
    }
    for (const { title, group } of nodes) {
      group.classList.toggle("on", on.has(title));
      group.classList.toggle("dim", on.size > 0 && !near.has(title));
    }
  };

  const place = (event) => new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());
  const grab = (node) => {
    let start = null;
    if (node.me) return;
    node.group.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      start = place(event);
      node.group.setPointerCapture(event.pointerId);
    });
    node.group.addEventListener("pointermove", (event) => {
      if (!start) return;
      const at = place(event);
      if (!held && Math.hypot(at.x - start.x, at.y - start.y) < 4) return;
      const first = !held;
      held = node;
      node.x = Math.min(width - 10, Math.max(10, at.x));
      node.y = Math.min(height - 10, Math.max(10, at.y));
      node.vx = 0;
      node.vy = 0;
      heat = 0.35;
      if (first) run(0.35);
    });
    const drop = (event) => {
      if (!start) return;
      const moved = held === node;
      start = null;
      held = null;
      if (moved) run(0.2);
      else if (event.type === "pointerup" && !node.ghost) onPick(node.title);
    };
    node.group.addEventListener("pointerup", drop);
    node.group.addEventListener("pointercancel", drop);
    if (node.ghost) return;
    node.group.addEventListener("pointerenter", () => held || light([node.title]));
    node.group.addEventListener("pointerleave", () => held || light(picked ? [picked] : []));
    node.group.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onPick(node.title);
    });
  };

  return {
    /** @param {{ title: string, text: string }[]} pages */
    draw(pages) {
      const ghost = !pages.length;
      const list = ghost ? GHOSTS.map((title) => ({ title, text: "" })) : pages;
      const { links, near, mine } = readGraph(list);
      const named = new Set([...list].sort((a, b) => near.get(b.title).size - near.get(a.title).size || b.text.length - a.text.length).slice(0, GRAPH.names).map((page) => page.title));
      svg.classList.toggle("ghost", ghost);
      svg.setAttribute("aria-label", ghost ? "위키 그래프 견본. 아직 적어 둔 쪽이 없어요" : `위키 그래프. 쪽 ${pages.length}개, 이어진 선 ${links.length}개`);
      const make = (title, index, extra) => {
        const angle = (index / list.length) * Math.PI * 2 - Math.PI / 2;
        const [x, y] = kept.get(title) || [width / 2 + Math.cos(angle) * 40, height / 2 + Math.sin(angle) * 28];
        return { title, x, y, vx: 0, vy: 0, ...extra };
      };
      const me = make(ME, 0, { me: true, size: 15, x: width / 2, y: height / 2 });
      const fresh = list.some(({ title }) => !kept.has(title)) || kept.size !== list.length + 1;
      nodes = [me, ...list.map(({ title, text }, index) => make(title, index, { ghost, size: (6 + Math.min(6, near.get(title).size * 1.4) + Math.min(3, text.length / 500)) * (list.length > 20 ? 0.72 : 1) }))];
      const of = new Map(nodes.slice(1).map((node) => [node.title, node]));
      lines = [...mine.map((title) => ({ from: me, to: of.get(title), mine: true })), ...links.map(([a, b]) => ({ from: of.get(a), to: of.get(b) }))];
      for (const item of lines) item.line = svgNode("line", item.mine ? { class: "mine" } : {});
      for (const node of nodes) {
        const { title, size } = node;
        node.name = named.has(title) ? shorten(title) : "";
        node.box = boxOf(node);
        node.group = svgNode("g", node.me ? { class: "me", "aria-hidden": "true" } : ghost ? { "aria-hidden": "true" } : { tabindex: "0", role: "button", "aria-label": `${title}, 이어진 쪽 ${near.get(title).size}개` });
        node.group.append(svgNode("circle", { r: size }));
        if (node.me) node.group.append(svgNode("text", { y: 4.5 }, ME));
        else node.group.append(svgNode("text", { y: size + 13, class: named.has(title) ? "" : "quiet" }, shorten(title)));
        grab(node);
      }
      svg.replaceChildren(...lines.map((item) => item.line), ...nodes.map((node) => node.group));
      for (const title of [...kept.keys()]) if (title !== ME && !of.has(title)) kept.delete(title);
      if (!of.has(picked)) picked = "";
      light(picked ? [picked] : []);
      run(fresh ? 1 : 0.04);
      for (const node of nodes) kept.set(node.title, [node.x, node.y]);
    },
    pick(title) {
      picked = title;
      light(title ? [title] : []);
    },
    light,
  };
};
