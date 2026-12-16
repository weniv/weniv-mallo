// 귀(음성 인식)를 resources/에 받아 둔다: whisper.cpp의 whisper-cli와 한국어를 잘 알아듣는 모델(574MB). 설치판에 그대로 들어간다.
// 그래픽 카드판: Vulkan SDK(환경 변수 VULKAN_SDK)와 Visual Studio C++ 도구, cmake, ninja가 있으면 소스로 만든다. 배포판은 이것이다.
//   그래픽 카드가 없는 컴퓨터에서는 저절로 CPU로 돈다.
// CPU판: Vulkan SDK가 없으면 whisper.cpp 공식 배포 파일을 받는다. 잘 되지만 느리다.
// 사용: npm run engines   (이미 있으면 건너뛴다. -- --force로 다시 받고, -- --cpu로 CPU판을 받는다)
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const RELEASE = "b5454";
const WINDOWS = {
  url: `https://github.com/ggml-org/whisper.cpp/releases/download/${RELEASE}/whisper-bin-x64.zip`,
  sha256: "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb",
};
const MODEL = {
  name: "ggml-large-v3-turbo-q5_0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
};
const keep = (name) => name === "whisper-cli.exe" || /^(whisper|ggml|ggml-base|ggml-vulkan|ggml-cpu-[\w-]+)\.dll$/i.test(name);
const force = process.argv.includes("--force");
const cpuOnly = process.argv.includes("--cpu");
const target = path.join(root, "resources", "engines");
const exe = path.join(target, "whisper-cli.exe");

const download = async (url) => {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`받지 못했어요 (HTTP ${response.status}): ${url}`);
  return Buffer.from(await response.arrayBuffer());
};
const windowsTar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");

/** Visual Studio C++ 도구의 vcvars64.bat (cl이 이미 PATH에 있으면 null) */
const findVcvars = () => {
  try {
    execFileSync("where", ["cl"], { stdio: "ignore" });
    return null;
  } catch {
    // 개발자 명령 창이 아니다
  }
  const vswhere = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!fs.existsSync(vswhere)) throw new Error("Visual Studio C++ 도구를 찾지 못했어요 (vswhere.exe 없음).");
  const install = execFileSync(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"], { encoding: "utf8" }).trim();
  const vcvars = path.join(install, "VC", "Auxiliary", "Build", "vcvars64.bat");
  if (!install || !fs.existsSync(vcvars)) throw new Error("Visual Studio C++ 도구(vcvars64.bat)를 찾지 못했어요.");
  return vcvars;
};

/** Windows Vulkan판: 소스를 받아 만든다. 결과 bin 폴더를 돌려준다. */
const buildWindowsVulkan = async (work, sdk) => {
  const tarball = await download(`https://github.com/ggml-org/whisper.cpp/archive/refs/tags/${RELEASE}.tar.gz`);
  fs.writeFileSync(path.join(work, "src.tar.gz"), tarball);
  execFileSync(windowsTar, ["-xzf", "src.tar.gz"], { cwd: work });
  const src = fs.readdirSync(work).map((name) => path.join(work, name)).find((dir) => fs.existsSync(path.join(dir, "CMakeLists.txt")));
  if (!src) throw new Error("받은 소스에서 CMakeLists.txt를 찾지 못했어요.");
  const build = path.join(src, "build");
  const configure = [
    "cmake", "-S", `"${src}"`, "-B", `"${build}"`, "-G", "Ninja",
    "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=ON", "-DGGML_NATIVE=OFF",
    // 그래픽 카드 엔진과 CPU 엔진(세대별)을 따로 DLL로 만들어, 실행할 때 이 컴퓨터에 맞는 것을 고른다
    "-DGGML_BACKEND_DL=ON", "-DGGML_CPU_ALL_VARIANTS=ON", "-DGGML_VULKAN=ON",
    "-DWHISPER_BUILD_TESTS=OFF", "-DWHISPER_SDL2=OFF", `"-DCMAKE_PREFIX_PATH=${sdk}"`,
  ].join(" ");
  // whisper-cli는 백엔드 DLL을 링크하지 않으므로(실행할 때 읽음) 전체를 만든다
  const steps = `${configure} && cmake --build "${build}"`;
  const vcvars = findVcvars();
  // 경로가 길면 Vulkan 셰이더 도구를 만드는 하위 빌드가 Windows 경로 길이 제한(260자)에 걸린다. 임시 폴더는 짧은 편이 좋다.
  execFileSync("cmd.exe", ["/d", "/s", "/c", vcvars ? `"call "${vcvars}" >nul && ${steps}"` : `"${steps}"`], { stdio: "inherit", windowsVerbatimArguments: true });
  return path.join(build, "bin");
};

// whisper-cli는 명령줄 글자를 시스템 코드 페이지(한국어 Windows는 CP949)로 읽는다. 단어장(--prompt)의 한글이 깨지지 않게
// 실행 파일에 'UTF-8로 읽기' 설정(activeCodePage)을 넣는다. Windows 10 1903 이상에서 듣는다. stt.cjs는 VERSION.txt의 utf8 표시를 보고 단어장을 넘긴다.
const UTF8_MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
    <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
  </windowsSettings></application>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>
    <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
  </requestedPrivileges></security></trustInfo>
</assembly>
`;

/** Windows SDK의 mt.exe (가장 새 판). 없으면 null */
const findMt = () => {
  const kits = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  try {
    const versions = fs.readdirSync(kits).filter((name) => /^10\./.test(name)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).reverse();
    for (const version of versions) {
      const mt = path.join(kits, version, "x64", "mt.exe");
      if (fs.existsSync(mt)) return mt;
    }
  } catch {
    // Windows SDK가 없다
  }
  return null;
};

const fetchEngine = async () => {
  if (fs.existsSync(exe) && !force) return console.log(`엔진이 이미 있어요: ${exe}`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "weh-eng-"));
  try {
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    const sdk = process.env.VULKAN_SDK;
    let from;
    let flavor;
    if (sdk && !cpuOnly) {
      if (!fs.existsSync(sdk)) throw new Error(`VULKAN_SDK 폴더가 없어요: ${sdk}`);
      from = await buildWindowsVulkan(work, sdk);
      if (!fs.existsSync(path.join(from, "ggml-vulkan.dll"))) throw new Error("ggml-vulkan.dll이 만들어지지 않았어요.");
      flavor = "vulkan";
    } else {
      if (!cpuOnly) console.warn("Vulkan SDK(VULKAN_SDK)가 없어 CPU판 엔진을 받아요. 그래픽 카드를 쓰지 않아 느려요.");
      const zip = await download(WINDOWS.url);
      const hash = crypto.createHash("sha256").update(zip).digest("hex");
      if (hash !== WINDOWS.sha256) throw new Error(`확인 값이 달라요: ${hash}`);
      fs.writeFileSync(path.join(work, "engine.zip"), zip);
      execFileSync(windowsTar, ["-xf", path.join(work, "engine.zip"), "-C", work]);
      from = path.join(work, "Release");
      flavor = "cpu";
    }
    for (const name of fs.readdirSync(from).filter(keep)) fs.copyFileSync(path.join(from, name), path.join(target, name));
    const mt = findMt();
    if (mt) {
      const manifest = path.join(work, "utf8.manifest");
      fs.writeFileSync(manifest, UTF8_MANIFEST);
      execFileSync(mt, ["-nologo", "-manifest", manifest, `-outputresource:${exe};#1`], { stdio: "inherit" });
      flavor += " utf8";
    }
    fs.writeFileSync(path.join(target, "VERSION.txt"), `whisper.cpp ${RELEASE} ${flavor} (MIT) https://github.com/ggml-org/whisper.cpp\n`);
    console.log(`엔진을 받았어요 (${flavor}): ${target}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

const fetchModel = async () => {
  const file = path.join(root, "resources", "models", MODEL.name);
  if (fs.existsSync(file) && !force) return console.log(`모델이 이미 있어요: ${file}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  console.log("음성 인식 모델(574MB)을 받는 중이에요.");
  const response = await fetch(MODEL.url, { redirect: "follow" });
  if (!response.ok) throw new Error(`받지 못했어요 (HTTP ${response.status}): ${MODEL.url}`);
  const hash = crypto.createHash("sha256");
  const part = `${file}.part`;
  await pipeline(
    Readable.fromWeb(response.body),
    async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk);
        yield chunk;
      }
    },
    fs.createWriteStream(part),
  );
  const got = hash.digest("hex");
  if (got !== MODEL.sha256) {
    fs.rmSync(part, { force: true });
    throw new Error(`모델의 확인 값이 달라요: ${got}`);
  }
  fs.renameSync(part, file);
  console.log(`모델을 받았어요: ${file}`);
};

if (process.platform !== "win32") throw new Error("지금은 Windows만 됩니다.");
await fetchEngine();
await fetchModel();
