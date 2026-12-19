// 위키 그래프에 그릴 점과 선을 만든다. 위키 쪽만이 아니라 지난 대화(주제)·만든 파일·여러 번 나온 낱말도
// 점으로 두어, 위키가 아직 비어 있어도 쌓인 기록이 그물로 보이게 한다. 적힌 것만 쓰고 지어내지 않는다.
// 업무 폴더로 위키를 만들었으면 그 폴더의 문서와 큰 갈래도 점으로 둔다. 문서는 이름과 자리만 쓰고 열지 않는다.

const LIMITS = { topics: 200, files: 120, words: 36, docs: 500, folders: 60 };
// 낱말 끝에 붙은 조사. 긴 것부터 떼고, 떼고 나서 두 글자 이상 남을 때만 뗀다
const JOSA = ["에서는", "으로는", "에게서", "한테서", "까지는", "이라고", "에서", "으로", "에게", "한테", "까지", "부터", "처럼", "보다", "이랑", "하고", "라고", "께서", "와", "과", "의", "을", "를", "은", "는", "이", "가", "에", "로", "도", "만", "랑", "임"];
// 부탁에 늘 나오는 말이라 이어 봐야 뜻이 없는 것
const PLAIN = new Set(
  "보낸 만든 받은 쓴 본 준 온 연 낸 오늘 내일 어제 지금 이거 그거 저거 이것 그것 여기 거기 저기 다시 그대로 천천히 모두 전부 하나 이번 지난 지난번 다음 같이 먼저 바로 그냥 알겠어요 네 응 위해 대해 이렇게 그렇게 어떻게 무엇 뭐 것 거 수 등 및 또 더 다 잘 안 못 왜 때 중 후 전 날 분 번 개 장 좀 꼭 제일 가장 아까 방금 요즘 나 내 저 제 우리 너 니 거기서 여기서 어디 누구 언제 정도 부분 내용 관련 경우 사용자 말 일 것들 파일 폴더 자리 함께 이틀 하루 창 화면 컴퓨터 제목 사항 작성 차례 구성 대상 기준 현황 수치 통계 사례 예시 방법 순서 말투 본보기 문서 자료 weniv mallo"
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

/** 쪽에 적힌 파일 자리는 낱말로 세지 않는다 (폴더 이름과 확장자가 낱말로 올라온다) */
const noPaths = (text) => String(text).replace(/[^:\n]*\\[^\n]*/g, " ").replace(/\S+\.(hwpx?|docx?|xlsx?|pptx?|pdf|md|txt|csv)\b/gi, " ");

const baseName = (file) => String(file).split(/[\\/]/).pop();
const plain = (text) => String(text).normalize("NFC").toLowerCase();
/** 쪽 이름에서 무엇에 관한 쪽인지만 남긴다 (결과보고서 쓰는 법 → 결과보고서) */
const aboutOf = (title) => plain(title).replace(/\s*(쓰는|만드는|보내는|하는|쓸 때|정리하는)?\s*(법|방법|순서|모양|절차)$/, "").trim();

/**
 * @param {{ topics: { id: number, title: string, text: string, files: string[] }[], pages: { title: string, text: string }[], docs?: string[] }} input docs: 업무 폴더 안의 자리
 * @returns {{ nodes: { id: string, kind: "page"|"topic"|"file"|"word"|"doc"|"folder", name: string, ref: string|number, degree: number }[], links: { source: string, target: string, kind: string }[] }}
 */
const buildGraph = ({ topics = [], pages = [], docs = [] }) => {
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
  for (const page of pages) count(`p:${page.title}`, `${page.title}\n${noPaths(page.text)}`);
  // 쪽이 많아지면 쪽이 주인공이다. 쪽 이름에 이미 있는 낱말과 거의 모든 쪽에 나오는 낱말은 이어도 뜻이 없다
  const rich = pages.length >= 8;
  const inTitles = new Set(rich ? [...titles].flatMap((title) => [...tokens(title)]) : []);
  const everywhere = rich ? (shown.length + pages.length) * 0.5 : Infinity;
  const chosen = new Set(
    [...words]
      .filter(([word, times]) => times >= 2 && times <= everywhere && !inTitles.has(word) && !lowerTitles.has(word.toLowerCase()))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko"))
      .slice(0, rich ? LIMITS.words / 2 : LIMITS.words)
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

  // 업무 폴더의 문서: 들어 있는 큰 갈래, 그 문서를 적은 쪽, 이름에 나온 거래처·문서 종류의 쪽과 잇는다
  const abouts = pages.map(({ title, text }) => ({ id: `p:${title}`, about: aboutOf(title), text: plain(text) })).filter(({ about }) => about.length >= 2);
  const listed = docs.slice(0, LIMITS.docs).map((rel) => ({ rel, parts: String(rel).split(/[\\/]/) }));
  const inside = new Map();
  for (const { parts } of listed) if (parts.length > 1) inside.set(parts[0], (inside.get(parts[0]) || 0) + 1);
  const folders = new Set([...inside].filter(([, many]) => many >= 2).sort((a, b) => b[1] - a[1]).slice(0, LIMITS.folders).map(([name]) => name));
  for (const name of folders) {
    add(`g:${name}`, "folder", name, name);
    for (const { id, about, text } of abouts) if (plain(name).includes(about) || text.includes(plain(name))) tie(`g:${name}`, id, "about");
  }
  for (const { rel, parts } of listed) {
    const id = `d:${rel}`;
    const name = parts[parts.length - 1];
    const ties = abouts.filter(({ about, text }) => plain(rel).includes(about) || text.includes(plain(name)));
    if (!ties.length && !folders.has(parts[0])) continue; // 이을 곳이 없는 문서는 그리지 않는다
    add(id, "doc", name, rel);
    if (folders.has(parts[0])) tie(id, `g:${parts[0]}`, "inside");
    for (const page of ties) tie(id, page.id, "about");
  }

  return { nodes: [...nodes.values()], links: [...links.values()] };
};

module.exports = { buildGraph, tokens };
