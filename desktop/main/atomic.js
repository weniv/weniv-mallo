// 사용자 자료 파일을 안전하게 쓴다: 같은 폴더의 임시 파일에 다 쓴 뒤 이름을 바꿔 덮는다 (쓰다 꺼져도 옛 파일이 그대로 남는다).
// Windows에서는 백신·동기화·미리보기가 대상 파일을 잠깐 잡고 있으면 이름 바꾸기가 EPERM·EBUSY·EACCES로 실패한다. 잠깐씩 쉬며 다시 해 본다.
const fs = require("node:fs");
const path = require("node:path");

const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let serial = 0;

/**
 * @param {string} file
 * @param {string|Buffer} data
 * @param {{ mode?: number, encoding?: string, tries?: number, wait?: number, rename?: typeof fs.renameSync }} [options]
 */
const writeAtomic = (file, data, { mode = 0o600, encoding, tries = 8, wait = 40, rename = fs.renameSync } = {}) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${(serial += 1)}.tmp`;
  try {
    fs.writeFileSync(temp, data, { mode, ...(encoding ? { encoding } : {}) });
    for (let attempt = 1; ; attempt += 1) {
      try {
        rename(temp, file);
        return;
      } catch (error) {
        if (!BUSY.has(error.code)) throw error;
        if (attempt >= tries) {
          // 끝내 잡혀 있으면 임시 파일(이미 다 쓴 것)을 대상 위에 복사한다. 이름 바꾸기보다 덜 안전해도, 저장을 잃는 것보다 낫다
          try { fs.copyFileSync(temp, file); return; } catch { throw error; }
        }
        nap(wait * attempt);
      }
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
};

module.exports = { writeAtomic };
