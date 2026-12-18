// 위키 그래프. 위키 쪽·업무 폴더의 문서·지난 대화·만든 파일·여러 번 나온 낱말을 점으로, 서로 나온 곳을 선으로 그린다.
// 점 크기는 이어진 수다. 마우스를 올리면 이웃만 밝히고, 누르면 그 쪽이나 대화를 연다. (force-graph, MIT)
const KINDS = {
  page: { label: "위키 쪽", color: "#5ccf8f" },
  doc: { label: "업무 문서", color: "#6ea0ff" },
  folder: { label: "폴더", color: "#57c7d4" },
  word: { label: "낱말", color: "#f2b25c" },
  topic: { label: "대화", color: "#f08fb0" },
  file: { label: "만든 파일", color: "#c09cf5" },
};
const REL = 3.4;

/**
 * @param {{ el: HTMLElement, onPick: (node: object) => void, calm: () => boolean }} options calm: 움직임을 줄인다
 */
const createGraph = ({ el, onPick, calm }) => {
  const stage = document.createElement("div");
  stage.className = "graph-stage";
  const legend = document.createElement("div");
  legend.className = "graph-legend";
  const stats = document.createElement("p");
  stats.className = "graph-stats";
  const empty = document.createElement("p");
  empty.className = "graph-empty";
  empty.textContent = "아직 이을 기록이 없어요. 업무 폴더를 고르거나 부탁을 하면 문서·대화·자주 나온 낱말이 점으로 생기고, AI가 위키를 적으면 서로 이어져요.";
  const card = document.createElement("div");
  card.className = "graph-card";
  card.hidden = true;
  el.replaceChildren(stage, legend, stats, empty, card);

  let data = { nodes: [], links: [] };
  let near = new Map();
  let hover = null;
  let picked = new Set();
  let lit = new Set();
  const hidden = new Set();
  let fitted = false;
  let shownKey = "";
  // 늘 이름표를 붙이는 점: 위키 쪽 모두와 많이 이어진 낱말
  let named = new Set();
  // 이름표를 붙이는 차례: 고른 점, 쪽, 폴더, 낱말, 그다음은 많이 이어진 것부터
  let ranked = [];
  const rankLabels = () => {
    const turn = { page: 0, folder: 1, word: 2 };
    const first = (node) => (hover?.id === node.id || picked.has(node.id) ? -1 : turn[node.kind] ?? 3);
    ranked = [...graph.graphData().nodes].sort((a, b) => first(a) - first(b) || b.degree - a.degree);
  };

  const valOf = (node) =>
    node.kind === "page" ? 4 + Math.sqrt(node.degree) * 1.8 : node.kind === "folder" ? 2 + Math.sqrt(node.degree) * 0.9 : node.kind === "word" ? 1.2 + Math.sqrt(node.degree) * 1.1 : node.kind === "file" ? 0.8 + Math.sqrt(node.degree) * 0.3 : 0.8 + Math.sqrt(node.degree) * 0.3;
  const radius = (node) => Math.sqrt(valOf(node)) * REL;
  const idOf = (end) => (typeof end === "object" ? end.id : end);

  const relight = () => {
    lit = new Set();
    const focus = hover ? [hover.id] : [...picked];
    for (const id of focus) {
      lit.add(id);
      near.get(id)?.forEach((other) => lit.add(other));
    }
    rankLabels();
  };

  /** 마우스를 올리거나 고른 점의 이름과 이웃을 오른쪽 위에 보여 준다 */
  const drawCard = () => {
    const id = hover?.id || [...picked][0];
    const node = id && data.nodes.find((item) => item.id === id);
    card.hidden = !node;
    if (!node) return;
    const others = [...(near.get(id) || [])].map((other) => data.nodes.find((item) => item.id === other)).filter(Boolean);
    const head = document.createElement("div");
    head.className = "card-head";
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.style.background = KINDS[node.kind].color;
    head.append(dot, KINDS[node.kind].label);
    const name = document.createElement("b");
    name.textContent = node.name;
    const sum = document.createElement("p");
    sum.textContent = `이어진 점 ${others.length}개 · ${Object.entries(KINDS).map(([kind, { label }]) => [label, others.filter((other) => other.kind === kind).length]).filter(([, n]) => n).map(([label, n]) => `${label} ${n}`).join(" · ") || "없음"}`;
    const list = document.createElement("p");
    list.className = "card-near";
    list.textContent = others.sort((a, b) => b.degree - a.degree).slice(0, 6).map((other) => other.name).join(", ");
    card.replaceChildren(head, name, sum, ...(others.length ? [list] : []));
  };
  const graph = ForceGraph()(stage)
    .backgroundColor("rgba(0, 0, 0, 0)")
    .nodeId("id")
    .nodeVal(valOf)
    .nodeRelSize(REL)
    .nodeLabel(() => "")
    .linkColor((link) => {
      const focus = hover ? [hover.id] : [...picked];
      const from = idOf(link.source);
      const to = idOf(link.target);
      if (focus.includes(from) || focus.includes(to)) {
        // 고른 점에서 나가는 선은 건너편 점의 색으로 칠한다
        const other = typeof link.source === "object" ? (focus.includes(from) ? link.target : link.source) : null;
        return other ? `${KINDS[other.kind].color}e6` : "rgba(170, 190, 255, 0.9)";
      }
      if (lit.size) return "rgba(255, 255, 255, 0.05)";
      return link.kind === "word" || link.kind === "about" ? "rgba(255, 255, 255, 0.10)" : "rgba(255, 255, 255, 0.22)";
    })
    .linkWidth((link) => {
      const focus = hover ? [hover.id] : [...picked];
      return focus.includes(idOf(link.source)) || focus.includes(idOf(link.target)) ? (lit.size > 40 ? 1.3 : 2.2) : 0.7;
    })
    .nodeCanvasObject((node, ctx, scale) => {
      const focus = hover?.id === node.id || picked.has(node.id);
      const r = radius(node) * (focus ? 1.35 : 1);
      const dim = lit.size && !lit.has(node.id);
      const { color } = KINDS[node.kind];
      ctx.globalAlpha = dim ? 0.24 : 1;
      // 위키 쪽과 낱말은 빛이 번지게, 고른 점과 이웃은 더 밝게
      if (!dim && (node.kind === "page" || node.kind === "word" || node.kind === "folder" || lit.has(node.id))) {
        ctx.shadowColor = color;
        ctx.shadowBlur = focus ? 28 : lit.has(node.id) ? 16 : node.kind === "page" ? 14 : 8;
      }
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.shadowBlur = 0;
      if (node.kind === "page" && !dim) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 3, 0, 2 * Math.PI);
        ctx.strokeStyle = `${color}55`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      if (focus) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 1.5, 0, 2 * Math.PI);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.4 / scale;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    })
    // 이름표는 점을 다 그린 뒤에 중요한 것부터 붙이고, 먼저 붙인 이름표를 가리는 것은 건너뛴다
    .onRenderFramePost((ctx, scale) => {
      const taken = [];
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.strokeStyle = "#12141a";
      for (const node of ranked) {
        const focus = hover?.id === node.id || picked.has(node.id);
        const show = lit.size ? lit.has(node.id) : named.has(node.id) || (node.kind === "word" && Math.sqrt(node.degree) * scale >= 4) || (node.kind === "folder" && scale > 1.6) || scale > 3;
        if (!show || !Number.isFinite(node.x)) continue;
        const name = node.name.length > 22 ? `${node.name.slice(0, 21)}…` : node.name;
        const size = Math.max((focus ? 14 : node.kind === "page" ? 12 : 11) / scale, node.kind === "page" ? 4.4 : 3.4);
        ctx.font = `${focus || ["page", "word", "folder"].includes(node.kind) ? 700 : 500} ${size}px Pretendard, "Malgun Gothic", sans-serif`;
        const half = ctx.measureText(name).width / 2 + 2 / scale;
        const top = node.y + radius(node) * (focus ? 1.35 : 1) + 2;
        const box = [node.x - half, top, node.x + half, top + size * 1.2];
        if (focus) taken.push([node.x - radius(node) * 1.5, node.y - radius(node) * 1.5, node.x + radius(node) * 1.5, node.y + radius(node) * 1.5]);
        if (!focus && taken.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1])) continue;
        taken.push(box);
        ctx.lineWidth = 3.5 / scale;
        ctx.strokeText(name, node.x, top);
        ctx.fillStyle = focus ? "#ffffff" : ["topic", "file", "doc"].includes(node.kind) ? "#b9c0cf" : "#eef0f5";
        ctx.fillText(name, node.x, top);
      }
    })
    .nodePointerAreaPaint((node, color, ctx) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius(node) + 2, 0, 2 * Math.PI);
      ctx.fill();
    })
    .onNodeHover((node) => {
      hover = node || null;
      stage.style.cursor = node ? "pointer" : "";
      relight();
      drawCard();
      repaint();
    })
    .onNodeClick((node) => {
      picked = new Set([node.id]);
      relight();
      drawCard();
      repaint();
      onPick(node);
    })
    .onBackgroundClick(() => {
      picked = new Set();
      relight();
      drawCard();
      repaint();
      onPick(null);
    })
    .d3VelocityDecay(0.32)
    // 자리는 그리기 전에 다 잡아 둔다. 열 때 점이 날아다니지 않는다 (끌어 옮긴 점만 움직인다)
    .warmupTicks(320)
    .cooldownTicks(0);
  graph.d3Force("charge").strength((node) => (node.kind === "page" ? -110 : node.kind === "folder" ? -70 : node.kind === "word" ? -60 : -22));
  graph.d3Force("link").distance((link) => (link.kind === "page" ? 64 : link.kind === "about" ? 60 : link.kind === "word" ? 38 : 20)).strength((link) => (link.kind === "about" ? 0.03 : link.kind === "word" ? 0.05 : 0.3));
  // 점끼리 겹치지 않게 민다 (이름표 자리도 조금 둔다)
  let pool = [];
  let big = 0;
  const apart = (alpha) => {
    // 큰 점을 앞에 모아 두었다. 작은 점끼리는 저희끼리 밀어내는 힘이면 되어 재지 않는다 (문서가 수백 개여도 빨리 그린다)
    for (let a = 0; a < big; a += 1) {
      for (let b = a + 1; b < pool.length; b += 1) {
        const one = pool[a];
        const two = pool[b];
        const need = radius(one) + radius(two) + (one.kind === "page" && two.kind === "page" ? 34 : 10); // 쪽은 이름표가 서로 가리지 않게 더 띄운다
        const dx = two.x - one.x || 0.01;
        const dy = two.y - one.y || 0.01;
        const far = Math.hypot(dx, dy);
        if (far >= need) continue;
        const push = ((need - far) / far) * 0.5 * Math.min(1, alpha * 4);
        one.x -= dx * push;
        one.y -= dy * push;
        two.x += dx * push;
        two.y += dy * push;
      }
    }
  };
  const isBig = (node) => ["page", "word", "folder"].includes(node.kind);
  apart.initialize = (nodes) => {
    pool = [...nodes].sort((a, b) => isBig(b) - isBig(a));
    const hubs = pool.filter(isBig).length;
    big = nodes.length > 150 ? hubs : pool.length;
  };
  graph.d3Force("apart", apart);
  // 홀로 떨어진 점이 멀리 날아가지 않게 가운데로 조금 당긴다
  // 칸이 옆으로 넓으니 위아래로 더 세게 당겨 옆으로 퍼지게 한다
  const gravity = (alpha) => {
    const wide = Math.min(2.4, Math.max(1, (stage.clientWidth || 2) / (stage.clientHeight || 1)));
    for (const node of pool) {
      node.vx -= node.x * (0.08 / wide) * alpha;
      node.vy -= node.y * 0.08 * wide * alpha;
    }
  };
  graph.d3Force("gravity", gravity);

  // 밖에서 고르기를 바꾸면 한 번 다시 그린다 (멈춰 있으면 저절로 다시 그리지 않는다)
  const repaint = () => graph.linkWidth(graph.linkWidth());
  // 처음 그릴 때와 새 점이 생겼을 때 모두 보이게 맞춘다. 사용자가 키우거나 옮긴 뒤에는 그대로 둔다
  const fit = () => {
    if (fitted || !stage.clientWidth || !stage.clientHeight || !graph.graphData().nodes.length) return;
    fitted = true;
    // 크기를 먼저 맞춰야 한다. 크기가 0일 때 맞추면 배율이 깨진다
    graph.width(stage.clientWidth).height(stage.clientHeight);
    // 점 자리는 force-graph가 다음 차례에 잡는다. 자리가 생긴 뒤에 맞춘다
    const tryFit = (left) => {
      const box = graph.getGraphBbox();
      if (box && [...box.x, ...box.y].every(Number.isFinite)) {
        graph.centerAt((box.x[0] + box.x[1]) / 2, (box.y[0] + box.y[1]) / 2);
        graph.zoomToFit(0, 36);
      } else if (left) requestAnimationFrame(() => tryFit(left - 1));
      else fitted = false;
    };
    requestAnimationFrame(() => tryFit(30));
  };
  // 숨어 있을 때(크기 0)는 크기를 넣지 않는다. 0을 넣으면 force-graph의 화면 좌표가 깨진다
  const resize = () => {
    if (!stage.clientWidth || !stage.clientHeight) return;
    const changed = graph.width() !== stage.clientWidth || graph.height() !== stage.clientHeight;
    graph.width(stage.clientWidth).height(stage.clientHeight);
    if (changed && !moved) fitted = false;
    fit();
  };
  // 사용자가 키우거나 옮기기 전에는 칸 크기가 바뀔 때마다 다시 맞춘다
  let moved = false;
  stage.addEventListener("wheel", () => (moved = true), { passive: true });
  stage.addEventListener("pointermove", ({ buttons }) => buttons && (moved = true));
  new ResizeObserver(resize).observe(stage);

  const drawLegend = () => {
    const counts = {};
    for (const node of data.nodes) counts[node.kind] = (counts[node.kind] || 0) + 1;
    legend.replaceChildren(
      ...Object.entries(KINDS).map(([kind, { label, color }]) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.setAttribute("aria-pressed", String(!hidden.has(kind)));
        chip.disabled = !counts[kind];
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.style.background = color;
        chip.append(dot, `${label} ${counts[kind] || 0}`);
        chip.addEventListener("click", () => {
          if (hidden.has(kind)) hidden.delete(kind);
          else hidden.add(kind);
          apply();
          drawLegend();
        });
        return chip;
      }),
    );
  };

  /** 보이는 종류만 넣는다. 다시 그려도 있던 점은 제자리에 둔다 */
  const apply = () => {
    const before = new Map(graph.graphData().nodes.map((node) => [node.id, node]));
    const nodes = data.nodes.filter((node) => !hidden.has(node.kind)).map((node) => Object.assign(before.get(node.id) || {}, node)).sort((a, b) => (a.kind === "page") - (b.kind === "page")); // 쪽을 맨 위에 그려 이름표가 가려지지 않게 한다
    const ids = new Set(nodes.map((node) => node.id));
    const links = data.links.filter((link) => ids.has(link.source) && ids.has(link.target)).map((link) => ({ ...link }));
    // 같은 그물이면 다시 넣지 않는다 (넣을 때마다 자리를 다시 잡는다)
    const key = `${nodes.map((node) => node.id).join("\n")}\n\n${links.map((link) => `${link.source}>${link.target}`).join("\n")}`;
    if (key !== shownKey) {
      shownKey = key;
      if (nodes.some((node) => !before.has(node.id)) || nodes.length !== before.size) fitted = false;
      graph.graphData({ nodes, links });
    } else repaint();
    rankLabels();
    fit();
    stats.textContent = `점 ${nodes.length} · 선 ${links.length}`;
  };

  return {
    /** @param {{ nodes: object[], links: object[] }} next */
    draw(next) {
      data = next;
      near = new Map(next.nodes.map((node) => [node.id, new Set()]));
      for (const { source, target } of next.links) {
        near.get(source)?.add(target);
        near.get(target)?.add(source);
      }
      named = new Set([
        ...next.nodes.filter((node) => node.kind === "page").map((node) => node.id),
        ...next.nodes.filter((node) => node.kind === "word").sort((a, b) => b.degree - a.degree).slice(0, 12).map((node) => node.id),
      ]);
      picked = new Set([...picked].filter((id) => near.has(id)));
      relight();
      empty.hidden = next.nodes.length > 0;
      el.setAttribute("aria-label", `위키 그래프. ${Object.entries(KINDS).map(([kind, { label }]) => `${label} ${next.nodes.filter((node) => node.kind === kind).length}개`).join(", ")}, 선 ${next.links.length}개`);
      drawLegend();
      apply();
      resize();
    },
    /** 위키 쪽 하나를 고른다 (빈 이름이면 고르기를 푼다) */
    pick(title) {
      picked = title ? new Set([`p:${title}`]) : new Set();
      relight();
      drawCard();
      repaint();
    },
    /** 위키 쪽 여럿을 밝힌다 */
    light(titles) {
      picked = new Set(titles.map((title) => `p:${title}`));
      relight();
      drawCard();
      repaint();
    },
  };
};
