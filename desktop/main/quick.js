// 바로 하는 말: "유튜브 열어 줘"처럼 뜻이 하나뿐인 짧은 부탁은 AI를 거치지 않고 바로 한다.
// 부탁 전체가 아래 이름 하나와 "열어 줘"일 때만이다. 다른 말이 섞이면 AI가 한다.
const SITES = [
  [/^유튜브$|^youtube$/, "유튜브", "https://www.youtube.com/"],
  [/^네이버$|^naver$/, "네이버", "https://www.naver.com/"],
  [/^구글$|^google$/, "구글", "https://www.google.com/"],
  [/^(구글)?(지메일|gmail)$/, "지메일", "https://mail.google.com/"],
  [/^(구글)(캘린더|달력)$/, "구글 캘린더", "https://calendar.google.com/"],
  [/^구글드라이브$/, "구글 드라이브", "https://drive.google.com/"],
  [/^네이버메일$/, "네이버 메일", "https://mail.naver.com/"],
  [/^네이버지도$/, "네이버 지도", "https://map.naver.com/"],
  [/^위니버시티$/, "위니버시티", "https://weniversity.co.kr/"],
];
const APPS = [
  [/^바탕화면(폴더)?$/, "바탕 화면"],
  [/^다운로드(폴더)?$/, "다운로드"],
  [/^(내)?문서(폴더)?$/, "문서"],
  [/^(내)?동영상(폴더)?$/, "동영상"],
  [/^메모장$/, "메모장"],
  [/^계산기$/, "계산기"],
  [/^(카카오톡|카톡)$/, "카카오톡"],
  [/^(디스코드|discord)$/, "Discord"],
];
const OPEN = /^(.{2,14}?)(을|를)?(좀)?(열어|켜|띄워|틀어)(줘|줘요|주세요|줄래|봐)?$/;

/** @returns {{ tool: string, args: object, say: string }|null} */
const quickOf = (text) => {
  const said = String(text || "").normalize("NFC").toLowerCase().replace(/[\s.,!~]+/g, "");
  const name = OPEN.exec(said)?.[1];
  if (!name) return null;
  const site = SITES.find(([pattern]) => pattern.test(name));
  if (site) return { tool: "open_url", args: { url: site[2] }, say: `${site[1]} 열었어요.` };
  const app = APPS.find(([pattern]) => pattern.test(name));
  return app ? { tool: "open_app", args: { name: app[1] }, say: `${app[1]} 열었어요.` } : null;
};
/** 정말 열렸는지. 아니면 AI에게 맡긴다 */
const isDone = (result) => !result?.error && result?.ok !== false && /열었어요|열려 있어요/.test(result?.text || "");

module.exports = { quickOf, isDone };
