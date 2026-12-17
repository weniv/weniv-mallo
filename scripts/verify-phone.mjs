// 지금 떠 있는 휴대폰 화면이 이 저장소의 소스와 글자 하나까지 같은지 본다: npm run phone:verify [주소]
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const origin = process.argv[2] || "https://mallo.wenivops.co.kr";
const folder = fileURLToPath(new URL("../phone/public/", import.meta.url));
const sha = (data) => createHash("sha256").update(data).digest("hex");
const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => `${item.parentPath}/${item.name}`.replace(/\\/g, "/").slice(folder.replace(/\\/g, "/").length).replace(/^\//, ""));
let different = 0;
for (const file of [...files, ""]) {
  const response = await fetch(`${origin}/${file}`);
  const there = Buffer.from(await response.arrayBuffer());
  const same = response.ok && sha(there) === sha(readFileSync(folder + (file || "index.html")));
  if (!same) different += 1;
  console.log(same ? "같음  " : "다름  ", `/${file}`);
}
console.log(different ? `${different}개가 이 소스와 달라요. 저장소의 판이 다르면 새로 받아 다시 해 보세요.` : "떠 있는 화면이 이 소스와 같아요.");
process.exitCode = different ? 1 : 0;
