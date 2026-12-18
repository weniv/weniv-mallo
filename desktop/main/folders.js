// 위니브 앱이 "AI가 이 폴더를 보려고 해요 [허락] [거절]" 하고 물을 때, mallo가 물을 일인지 먼저 정한다.
// 사용자의 문서·바탕 화면처럼 늘 쓰는 폴더는 묻지 않고 mallo가 [허락]을 대신 누른다. 아무도 안 보는 창에서 몇 분씩 멈춰 있지 않게 한다.
// 드라이브 전체, 비밀번호나 열쇠가 든 폴더, 다른 컴퓨터의 폴더는 늘 사용자에게 묻거나 하지 않는다.
const fs = require("node:fs");
const path = require("node:path");
const { secretFile } = require("./safety");

const { win32 } = path;
const fold = (folder) => win32.resolve(String(folder)).replace(/[\\/]+$/, "").toLowerCase();
const inside = (root, folder) => {
  const [a, b] = [fold(root), fold(folder)];
  return a === b || b.startsWith(`${a}\\`);
};
/** 이음(정션)으로 다른 곳을 가리키는 폴더도 실제 자리로 판단한다 */
const realOf = (folder) => {
  try { return fs.realpathSync.native(folder); } catch { return win32.resolve(folder); }
};

/**
 * @param {string} folder 실제 자리
 * @param {{ known?: string[], userHome: string, free?: boolean }} options known: 묻지 않아도 되는 폴더들, free: '묻지 않고 바로 하기'
 * @returns {{ verdict: "allow"|"ask"|"deny", reason?: string }}
 */
const judgeFolder = (folder, { known = [], userHome, free = false }) => {
  if (!/^[a-z]:[\\/]/i.test(folder)) return { verdict: "deny", reason: "이 컴퓨터에 있는 폴더만 열어 줄 수 있어요. 폴더의 전체 경로(C:\\부터)를 주세요." };
  const root = fold(win32.parse(win32.resolve(folder)).root);
  if (fold(folder) === root || inside(folder, userHome)) return { verdict: "ask", reason: "드라이브나 사용자 폴더 전체예요. 문서가 든 폴더만 고르는 편이 안전해요." };
  if (secretFile([`${win32.resolve(folder)}\\`])) return { verdict: "ask", reason: "비밀번호나 열쇠가 들었을 수 있는 폴더예요." };
  if (free || known.some((item) => item && inside(item, folder))) return { verdict: "allow" };
  return { verdict: "ask", reason: "AI가 이 폴더의 문서를 읽고 고치려고 해요." };
};

module.exports = { judgeFolder, realOf, inside };
