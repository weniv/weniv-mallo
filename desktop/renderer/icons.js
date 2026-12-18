// 아이콘. 단추에 data-icon="이름"을 적으면 그 아이콘을 앞에 넣는다 (20×20, currentColor)
// 이 파일은 아이콘 세트에서 만든다. 아이콘을 고칠 때는 세트를 고치고 다시 만든다
const ICONS = {
  "new": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M10 3v14M3 10h14\"/></g>",
  "talk": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5.5 2.75h5A3.25 3.25 0 0 1 13.75 6v2.65a3.25 3.25 0 0 1-3.25 3.25H6.9l-3.48 2.27a.6.6 0 0 1-.92-.56l.35-3.08a3.23 3.23 0 0 1-.6-1.88V6A3.25 3.25 0 0 1 5.5 2.75ZM13.75 7.2h.9a3.1 3.1 0 0 1 3.1 3.1v2a3.1 3.1 0 0 1-.53 1.73l.3 2.65a.6.6 0 0 1-.91.58l-3.05-1.86H10a3.1 3.1 0 0 1-3.1-3.1v-.4\"/></g>",
  "history": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"10\" cy=\"10\" r=\"7.65\"/><path d=\"M10 5.5V10l3.15 2\"/></g>",
  "settings": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.5 5.65h8m4.5 0h2.5M2.5 14.35H5m4.5 0h8\"/><circle cx=\"12.75\" cy=\"5.65\" r=\"2.25\"/><circle cx=\"7.25\" cy=\"14.35\" r=\"2.25\"/></g>",
  "minimize": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3.75 7L10 13.25 16.25 7\"/></g>",
  "close": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 4l12 12M16 4 4 16\"/></g>",
  "back": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M12.75 3.75 6.5 10l6.25 6.25\"/></g>",
  "mic": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M7.15 5.2a2.85 2.85 0 0 1 5.7 0v4a2.85 2.85 0 0 1-5.7 0Z\"/><path d=\"M4 9.1a6 6 0 0 0 12 0M10 15.1v2.6\"/></g>",
  "send": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M10 17V3m-6 6 6-6 6 6\"/></g>",
  "stop": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5.5 3.5h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z\"/></g>",
  "image": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 3.25h10A2.75 2.75 0 0 1 17.75 6v8A2.75 2.75 0 0 1 15 16.75H5A2.75 2.75 0 0 1 2.25 14V6A2.75 2.75 0 0 1 5 3.25Z\"/><circle cx=\"6.85\" cy=\"7.28\" r=\"0.8\"/><path d=\"M2.35 14.7l3.41-3.42a1.1 1.1 0 0 1 1.56 0l1.55 1.55 3.56-3.56a1.1 1.1 0 0 1 1.56 0l3.76 3.76\"/></g>",
  "wiki": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5.01 5.52 7.74 7.92M11.53 7.88l3.23-2.98M11.61 11.23l3.4 2.83M8.38 11.81l-1.76 3.09\"/><circle cx=\"3.85\" cy=\"4.5\" r=\"1.55\"/><circle cx=\"15.9\" cy=\"3.85\" r=\"1.55\"/><circle cx=\"16.2\" cy=\"15.05\" r=\"1.55\"/><circle cx=\"5.85\" cy=\"16.25\" r=\"1.55\"/><circle cx=\"9.65\" cy=\"9.6\" r=\"2.55\"/></g>",
  "search": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"8.6\" cy=\"8.6\" r=\"6.1\"/><path d=\"M13 13l4.5 4.5\"/></g>",
  "rename": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3.36 12.05 12.5 2.91a2.05 2.05 0 0 1 2.9 0l1.69 1.69a2.05 2.05 0 0 1 0 2.9l-9.14 9.14-5.45.86ZM10.8 4.61l4.59 4.59\"/></g>",
  "delete": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.8 5.45h14.4M7.2 5.45V4a1.5 1.5 0 0 1 1.5-1.5h2.6A1.5 1.5 0 0 1 12.8 4v1.45M4.35 5.45l.74 10.06a2.05 2.05 0 0 0 2.05 1.89h5.72a2.05 2.05 0 0 0 2.05-1.89l.74-10.06M8.2 8.7l.23 5.15m3.37-5.15-.23 5.15\"/></g>",
  "folder": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M16 8.5V7.15a1.8 1.8 0 0 0-1.8-1.8H9.55L7.93 3.8a1.8 1.8 0 0 0-1.25-.5H4.1a1.9 1.9 0 0 0-1.9 1.9v9.6a1.9 1.9 0 0 0 1.9 1.9M2.38 15.63 4.2 9.7a1.7 1.7 0 0 1 1.63-1.2h10.86a1.2 1.2 0 0 1 1.15 1.55l-1.61 5.24a2 2 0 0 1-1.91 1.41H4.1\"/></g>",
  "tidy": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M13.36 7.49l4.24-4.95M7.4 7.85 9.25 6a1.85 1.85 0 0 1 2.62 0l2.98 2.98a1.85 1.85 0 0 1 0 2.62L13 13.45M7.4 7.85C6.1 10.38 4.6 11.9 2.1 12.7c2.72 3.43 6.76 5 12.08 4.64A6.38 6.38 0 0 1 13 13.45ZM6.02 15.88l2.1-2.29\"/></g>",
  "phone": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M7.1 2.2h5.8a2.5 2.5 0 0 1 2.5 2.5v10.6a2.5 2.5 0 0 1-2.5 2.5H7.1a2.5 2.5 0 0 1-2.5-2.5V4.7a2.5 2.5 0 0 1 2.5-2.5Z\"/><path d=\"M8.6 14.75h2.8\"/></g>",
  "open": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M8.1 3.55H5.2A2.5 2.5 0 0 0 2.7 6.05v8.75a2.5 2.5 0 0 0 2.5 2.5h8.75a2.5 2.5 0 0 0 2.5-2.5v-2.9M11.95 2.7h5.35v5.35M17.3 2.7l-8.25 8.25\"/></g>",
  "check": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.8 10.15 7.55 15 17.2 5\"/></g>",
  "queue": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4.6 2.6v1.32c0 3.22 2.22 4.32 4.23 6.08-2.01 1.76-4.23 2.86-4.23 6.08v1.32h10.8v-1.32c0-3.22-2.22-4.32-4.23-6.08 2.01-1.76 4.23-2.86 4.23-6.08V2.6ZM3.4 2.6h13.2M3.4 17.4h13.2\"/></g>",
  "key": "<g fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M8.08 8.31a4.87 4.87 0 1 1 3.61 3.61L9.6 14.01H7.3v2.3l-1.14 1.14H2.55v-3.61Z\"/><circle cx=\"13.95\" cy=\"6.05\" r=\"0.72\"/></g>"
};
const iconOf = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "ic");
  svg.innerHTML = ICONS[name] || "";
  return svg;
};
/** root 안의 [data-icon] 요소에 아이콘을 넣는다. 이미 넣은 것은 바꾼다 */
const iconize = (root = document) => {
  for (const node of root.querySelectorAll ? [...(root.matches?.("[data-icon]") ? [root] : []), ...root.querySelectorAll("[data-icon]")] : []) {
    node.querySelector(":scope > svg.ic")?.remove();
    node.prepend(iconOf(node.dataset.icon));
  }
  return root;
};
iconize();
