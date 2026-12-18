// 위키 그래프에 그릴 점과 선을 만든다. 위키 쪽만이 아니라 지난 대화(주제)·만든 파일·여러 번 나온 낱말도
// 점으로 두어, 위키가 아직 비어 있어도 쌓인 기록이 그물로 보이게 한다. 적힌 것만 쓰고 지어내지 않는다.

const LIMITS = { topics: 200, files: 120, words: 36 };
// 낱말 끝에 붙은 조사. 긴 것부터 떼고, 떼고 나서 두 글자 이상 남을 때만 뗀다
const JOSA = ["에서는", "으로는", "에게서", "한테서", "까지는", "이라고", "에서", "으로", "에게", "한테", "까지", "부터", "처럼", "보다", "이랑", "하고", "라고", "께서", "와", "과", "의", "을", "를", "은", "는", "이", "가", "에", "로", "도", "만", "랑"];
// 부탁에 늘 나오는 말이라 이어 봐야 뜻이 없는 것
const PLAIN = new Set(
  "보낸 만든 받은 쓴 본 준 온 연 낸 오늘 내일 어제 지금 이거 그거 저거 이것 그것 여기 거기 저기 다시 그대로 천천히 모두 전부 하나 이번 지난 지난번 다음 같이 먼저 바로 그냥 알겠어요 네 응 위해 대해 이렇게 그렇게 어떻게 무엇 뭐 것 거 수 등 및 또 더 다 잘 안 못 왜 때 중 후 전 날 분 번 개 장 좀 꼭 제일 가장 아까 방금 요즘 나 내 저 제 우리 너 니 거기서 여기서 어디 누구 언제 정도 부분 내용 관련 경우 사용자 말 일 것들 파일 폴더 창 화면 컴퓨터 weniv mallo"
    .split(" "),
);
// 움직임을 나타내는 끝 (정리해, 만들어, 보내 줘, 찾아서 …)
const DOING = /(해|해줘|줘|주세요|하고|하는|하게|하|한|할|했|했어|해요|어요|아요|어서|아서|어줘|아줘|어|아|여|워|와|봐|꿔|려|내|는|은|을|를|된|될|네요|게|면|서|니|지|자|기|음|던|든|대로|며|고|요|다|까)$/;
// 움직임처럼 끝나지만 이름인 것
const NAMES = /(서류|계산서|견적서|보고서|신청서|명세서|문서|주소|요금|영수증|안내|사내|회의|자료|과자|팀장|부장|사장|회장|대표|과장|차장|실장)$/;

const tokens = (text) => {
  const found = new Set();
  for (const raw of String(text || "").match(/[가-힣A-Za-z][가-힣A-Za-z0-9+#.-]*/g) || []) {
    let word = raw.replace(/[.-]+$/, "");
    if (PLAIN.has(word.toLowerCase())) continue;
    if (/[가-힣]/.test(word)) {
      for (const tail of JOSA) {
        if (word.endsWith(tail) && [...word].length - [...tail].length >= 2) {
          word = word.slice(0, -tail.length);
          break;
        }
      }
      if (DOING.test(word) && !NAMES.test(word)) continue;
    } else if (word.length < 3) continue;
    const size = [...word].length;
    if (size < 2 || size > 14 || PLAIN.has(word.toLowerCase())) continue;
    found.add(word);
  }
  return found;
};

const baseName = (file) => String(file).split(/[\\/]/).pop();

/**
 * @param {{ topics: { id: number, title: string, text: string, files: string[] }[], pages: { title: string, text: string }[] }} input
 * @returns {{ nodes: { id: string, kind: "page"|"topic"|"file"|"word", name: string, ref: string|number, degree: number }[], links: { source: string, target: string, kind: string }[] }}
 */
const buildGraph = ({ topics = [], pages = [] }) => {
  const nodes = new Map();
  const links = new Map();
  const add = (id, kind, name, ref) => nodes.get(id) || nodes.set(id, { id, kind, name, ref, degree: 0 }).get(id);
  const tie = (a, b, kind) => {
    if (a === b || !nodes.has(a) || !nodes.has(b)) return;
    const key = [a, b].sort().join("\n");
    if (links.has(key)) return;
    links.set(key, { source: a, target: b, kind });
    nodes.get(a).degree += 1;
    nodes.get(b).degree += 1;
  };

  const shown = topics.slice(0, LIMITS.topics);
  const titles = new Set(pages.map((page) => page.title));
  for (const page of pages) add(`p:${page.title}`, "page", page.title, page.title);
  for (const page of pages) {
    for (const [, raw] of String(page.text).matchAll(/\[\[([^\]|#]+)/g)) if (titles.has(raw.trim())) tie(`p:${page.title}`, `p:${raw.trim()}`, "page");
  }

  // 파일: 여러 주제에서 만들었거나 고친 파일일수록 앞에 둔다
  const fileUse = new Map();
  for (const topic of shown) for (const file of new Set(topic.files || [])) fileUse.set(file, (fileUse.get(file) || 0) + 1);
  const files = new Set([...fileUse].sort((a, b) => b[1] - a[1]).slice(0, LIMITS.files).map(([file]) => file));

  // 낱말: 둘 이상의 주제·쪽에 나온 것만, 많이 나온 것부터
  const said = new Map();
  const words = new Map();
  const lowerTitles = new Set([...titles].map((title) => title.toLowerCase()));
  const count = (key, text) => {
    const set = tokens(text);
    said.set(key, set);
    for (const word of set) words.set(word, (words.get(word) || 0) + 1);
  };
  for (const topic of shown) count(`t:${topic.id}`, `${topic.title}\n${topic.text}`);
  for (const page of pages) count(`p:${page.title}`, `${page.title}\n${page.text}`);
  const chosen = new Set(
    [...words]
      .filter(([word, times]) => times >= 2 && !lowerTitles.has(word.toLowerCase()))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
      .slice(0, LIMITS.words)
      .map(([word]) => word),
  );

  for (const topic of shown) add(`t:${topic.id}`, "topic", topic.title, topic.id);
  for (const file of files) add(`f:${file}`, "file", baseName(file), file);
  for (const word of chosen) add(`w:${word}`, "word", word, word);

  for (const topic of shown) {
    const id = `t:${topic.id}`;
    for (const file of topic.files || []) if (files.has(file)) tie(id, `f:${file}`, "file");
    const text = `${topic.title}\n${topic.text}`.toLowerCase();
    for (const title of titles) if (title.length >= 2 && text.includes(title.toLowerCase())) tie(id, `p:${title}`, "page");
  }
  for (const [key, set] of said) for (const word of set) if (chosen.has(word)) tie(key, `w:${word}`, "word");

  return { nodes: [...nodes.values()], links: [...links.values()] };
};

module.exports = { buildGraph, tokens };
