// 일하는 커서 하나를 그린다. 누르거나 쓰는 자리에 나타나고, 다음 자리로 갈 때만 움직인다. 꾸밈으로 움직이지 않는다.
const create = (name, parent, className) => {
  const node = document.createElement(name);
  node.className = className;
  parent.append(node);
  return node;
};
const cursor = create("div", document.body, "cursor");
const ring = create("div", cursor, "ring");
cursor.insertAdjacentHTML("beforeend", '<svg class="arrow" viewBox="-1 -1 14 17.3"><path d="M0 0 L0 15.5 L4.8 11.2 L12 11 Z"/></svg>');
const label = create("span", cursor, "label");

const put = ({ type, text, x, y, fresh }) => {
  // 숨어 있었으면 그 자리에 바로 나타난다 (다른 데서 날아오지 않는다)
  const hidden = fresh || !cursor.classList.contains("out");
  cursor.classList.toggle("jump", hidden);
  cursor.style.transform = `translate(${x}px, ${y}px)`;
  if (hidden) cursor.getBoundingClientRect(); // 자리를 먼저 정하고 나서 보이게 한다
  cursor.classList.add("out");
  label.textContent = text;
  label.classList.toggle("left", x > innerWidth - 220);
  label.classList.toggle("up", y > innerHeight - 70);
  ring.classList.remove("on");
  if (type === "click") {
    ring.getBoundingClientRect();
    ring.classList.add("on");
  }
};

window.cursors.on((message) => {
  if (message.type === "hide") cursor.classList.remove("out");
  else put(message);
});
