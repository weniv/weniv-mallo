// 귀: 말을 글로 바꾼다. whisper.cpp(MIT)를 이 컴퓨터에서 돌린다. 소리는 밖으로 나가지 않고, 다 바꾸면 바로 지운다.
// 엔진(engines/win32-x64)과 모델(models/)이 설치 파일에 함께 들어 있어 처음 쓸 때 내려받는 것도 없다.
// whisper-cli는 Windows에서 한글 경로를 잘 읽지 못해, 작업 폴더를 정하고 영어로 된 상대 경로만 준다.
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MODEL = "ggml-large-v3-turbo-q5_0.bin";
const PROMPT = "카카오톡, 디스코드, 크롬, 메모장, 엑셀, 유튜브, 네이버. 나와의 채팅 열어 줘. 검색해 줘. 적어 줘. 보내 줘.";
/** 조용할 때 지어내는 말 (자막에서 배운 버릇) */
const PHANTOM = /^(시청해\s*주셔서\s*감사합니다|구독과?\s*좋아요.*|감사합니다|고맙습니다|MBC 뉴스.*|자막\s*(제공|by).*|thank you( for watching)?|you)[.!\s]*$/i;

class SttError extends Error {
  constructor(message, code = "STT") {
    super(message);
    this.code = code;
  }
}

/** 16kHz 한 줄기 16비트 WAV 머리말 */
const wavHeader = (bytes, rate = 16000) => {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + bytes, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(bytes, 40);
  return head;
};

const createStt = ({ engineDir, modelDir, workDir, spawnImpl = spawn }) => {
  const engine = path.join(engineDir, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
  const model = path.join(modelDir, MODEL);
  let gpu = true;

  const ready = () => fs.existsSync(engine) && fs.existsSync(model);

  const run = (wav, useGpu, short) =>
    new Promise((resolve, reject) => {
      const base = wav.replace(/\.wav$/, "");
      const threads = Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)));
      const args = ["-m", path.relative(workDir, model), "-f", path.basename(wav), "-l", "ko", "-t", String(threads), "-nt", "-np", "-mc", "0", "-otxt", "-of", path.basename(base), "--prompt", PROMPT, ...(useGpu ? [] : ["-ng", ...(short ? ["-ac", "768"] : [])])];
      const child = spawnImpl(engine, args, { cwd: workDir, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      let log = "";
      const timer = setTimeout(() => child.kill(), 120_000);
      child.stderr.on("data", (data) => { log = (log + data).slice(-2000); });
      child.on("error", (error) => { clearTimeout(timer); reject(new SttError(`음성 인식을 켜지 못했어요: ${error.message}`)); });
      child.on("exit", (code) => {
        clearTimeout(timer);
        const file = `${base}.txt`;
        if (code !== 0 || !fs.existsSync(file)) reject(new SttError(`음성 인식이 끝까지 돌지 못했어요 (${code}). ${log.split("\n").filter(Boolean).pop() || ""}`.trim()));
        else {
          const text = fs.readFileSync(file, "utf8");
          fs.rmSync(file, { force: true });
          resolve(text);
        }
      });
    });

  /** @param {Buffer} pcm 16kHz 한 줄기 16비트 */
  const transcribe = async (pcm) => {
    if (!ready()) throw new SttError("음성 인식 파일이 없어요. weniv mallo를 다시 설치해 주세요.", "MISSING");
    if (pcm.length < 16000 * 2 * 0.3) return "";
    // 12초 안쪽의 말은 CPU로 할 때 계산을 절반만 한다 (모델은 늘 30초 몫을 계산한다)
    const short = pcm.length < 16000 * 2 * 12;
    fs.mkdirSync(workDir, { recursive: true });
    const wav = path.join(workDir, `voice-${crypto.randomBytes(6).toString("hex")}.wav`);
    fs.writeFileSync(wav, Buffer.concat([wavHeader(pcm.length), pcm]));
    try {
      let text;
      try {
        text = await run(wav, gpu, short);
      } catch (error) {
        if (!gpu) throw error;
        // 그래픽 카드로 안 되면 CPU로 (이 앱이 켜져 있는 동안 계속)
        gpu = false;
        text = await run(wav, false, short);
      }
      const clean = text.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
      return PHANTOM.test(clean) ? "" : clean;
    } finally {
      fs.rmSync(wav, { force: true });
    }
  };

  return { ready, transcribe, usesGpu: () => gpu };
};

module.exports = { createStt, wavHeader, SttError, MODEL };
