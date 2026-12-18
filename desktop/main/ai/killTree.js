// 자식 프로세스와 그 아래에서 돌던 프로세스까지 함께 끝낸다. 앱을 끌 때 Claude Code·Codex가 남아 일하지 않게 한다.
const { execFile } = require("node:child_process");

/** Windows는 taskkill /T /F로 아래 프로세스까지, 그 밖에는 kill로 */
const killTree = (child) => {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    try {
      execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
      return;
    } catch {
      // taskkill을 못 부르면 아래 kill로
    }
  }
  try {
    child.kill();
  } catch {
    // 이미 끝났다
  }
};

module.exports = { killTree };
