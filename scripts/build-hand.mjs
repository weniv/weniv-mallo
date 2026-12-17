// 손과 귀(native/hand의 mallo-hand·mallo-ear)를 만들어 resources/hand/에 둔다. Rust와 Visual Studio C++ 도구가 있어야 한다.
// 사용: npm run hand
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// 경로가 길면 Windows 길이 제한(260자)에 걸리는 패키지가 있어 만드는 곳을 짧은 곳으로 정할 수 있다
const targetDir = path.resolve(process.env.CARGO_TARGET_DIR || path.join(root, "native", "hand", "target"));
const jobs = Math.max(1, Math.floor(os.cpus().length / 2));
execFileSync("cargo", ["build", "--release", "--locked", "-j", String(jobs)], { cwd: path.join(root, "native", "hand"), stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
const out = path.join(root, "resources", "hand");
fs.mkdirSync(out, { recursive: true });
for (const name of ["mallo-hand.exe", "mallo-ear.exe"]) fs.copyFileSync(path.join(targetDir, "release", name), path.join(out, name));
console.log(`손과 귀를 만들었어요: ${out}`);
