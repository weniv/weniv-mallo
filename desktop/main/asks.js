const { wordFor } = require("./spoken");

// 물을 때 보이는 말. 이 컴퓨터의 화면과 휴대폰 화면이 함께 쓴다.
const ASKS = {
  send: ["보낼까요?", "보내기"],
  file: ["이 파일을 보낼까요?", "보내기"],
  delete: ["지우거나 닫을까요?", "그렇게 하기"],
  pay: ["결제로 이어질 수 있어요. 누를까요?", "누르기"],
  grant: ["허락하는 단추예요. 누를까요?", "누르기"],
  paste: ["붙여 넣을까요?", "붙여 넣기"],
  url: ["이 주소로 갈까요?", "가기"],
  type: ["이 페이지에 글을 넣을까요?", "넣기"],
  login: ["저장해 둔 계정으로 로그인할까요?", "로그인하기"],
  open: ["열어도 될까요?", "열기"],
  change: ["이대로 바꿀까요?", "바꾸기"],
  create: ["새 파일을 만들까요?", "만들기"],
  peek: ["파일이나 폴더를 살펴봐도 될까요?", "살펴보기"],
  tool: ["다른 도구를 써도 될까요?", "쓰기"],
  save: ["원래 파일에 저장할까요?", "저장하기"],
  see: ["화면 그림을 AI에게 보일까요?", "보이기"],
  install: ["앱을 설치할까요?", "설치하기"],
  update: ["새 판으로 바꿀까요?", "업데이트하기"],
  folder: ["이 폴더를 봐도 될까요?", "허락하기"],
  skill: ["이 스킬을 넣을까요?", "넣기"],
  run: ["이 명령을 실행할까요?", "실행하기"],
  human: ["사람인지 확인하는 칸이 나왔어요. 직접 해 주시겠어요?", "했어요, 이어서 하기"],
  unknown: ["눌러도 될까요?", "누르기"],
};
const CAREFUL = new Set(["delete", "pay", "grant", "run"]);

/** 물음에 제목과 단추 글을 붙인다. runs: 프로그램이나 명령이 실행될 수 있는 일 (safety.js) */
const wordAsk = ({ id, kind, reason, rows, runs = false }) => {
  const [title, yes] = ASKS[kind] || ASKS.unknown;
  return { id, kind, title, yes, say: wordFor(kind), runs: !!runs, careful: CAREFUL.has(kind), reason, rows };
};

module.exports = { ASKS, wordAsk };
