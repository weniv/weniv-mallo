// 위니브 앱의 가장 새 설치 파일을 desktop/main/installers.json에 적는다 (주소·크기·sha256). 출시 전에 한 번 돌린다.
//   node scripts/update-installers.mjs
import fs from "node:fs";

const NAMES = ["wedocs", "wesheet", "wepdf", "wecut", "wenote", "wepick", "weplay", "wezoom"];
const releases = [];
for (let page = 1; page <= 3; page += 1) {
  const response = await fetch(`https://api.github.com/repos/weniv/wenote-releases/releases?per_page=100&page=${page}`);
  if (!response.ok) throw new Error(`GitHub ${response.status}`);
  releases.push(...(await response.json()));
}
const order = (tag) => tag.replace(/^.*-v/, "").split(".").map(Number);
const newer = (a, b) => order(b.tag_name).reduce((answer, part, index) => answer || part - order(a.tag_name)[index], 0);
const result = {};
for (const name of NAMES) {
  const release = releases.filter((item) => !item.draft && !item.prerelease && new RegExp(`^${name}-v\\d+\\.\\d+\\.\\d+$`).test(item.tag_name)).sort(newer)[0];
  const asset = release?.assets.find((item) => /windows.*setup\.exe$/.test(item.name));
  if (!asset?.digest?.startsWith("sha256:")) throw new Error(`${name}: 설치 파일이나 sha256이 없어요`);
  result[name] = { version: release.tag_name.replace(/^.*-v/, ""), url: asset.browser_download_url, size: asset.size, sha256: asset.digest.slice(7) };
  console.log(name, result[name].version, asset.name, asset.size);
}
fs.writeFileSync(new URL("../desktop/main/installers.json", import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
