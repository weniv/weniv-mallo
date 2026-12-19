// 귀: 말을 글로 바꾼다. whisper.cpp(MIT)를 이 컴퓨터에서 돌린다. 소리는 밖으로 나가지 않고, 다 바꾸면 바로 지운다.
// 엔진(engines/win32-x64)과 모델(models/)이 설치 파일에 함께 들어 있어 처음 쓸 때 내려받는 것도 없다.
// 듣는 동안에는 귀(native/hand의 mallo-ear)를 켜 두고 모델을 한 번만 읽는다. 귀가 안 되는 컴퓨터에서는 whisper-cli를 그때그때 띄운다.
// whisper-cli는 Windows에서 한글 경로를 잘 읽지 못해, 작업 폴더를 정하고 영어로 된 상대 경로만 준다.
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { onLines } = require("./lines");

const MODEL = "ggml-large-v3-turbo-q5_0.bin";
// 이름만 적는다. "검색해 줘" 같은 부탁을 적어 두면 잡음만 들렸을 때 그 부탁을 지어낸다
const PROMPT = "카카오톡, 카톡, 디스코드, 크롬, 메모장, 엑셀, 유튜브, 네이버, 나와의 채팅";
/** 조용할 때 지어내는 말 (자막에서 배운 버릇) */
const PHANTOM = /^(시청해\s*주셔서\s*감사합니다|구독과?\s*좋아요.*|감사합니다|고맙습니다|MBC 뉴스.*|(한글\s*)?자막\s*(제공|by).*|[가-힣]+,|thank you( for watching)?|you|아|어|음)[.!\s]*$/i;

const THREADS = Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)));

class SttError extends Error {
  constructor(message, code = "STT") {
    super(message);
    this.code = code;
  }
}

const tidy = (text) => {
  const clean = text.replace(/\uFFFD/g, "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  return PHANTOM.test(clean) ? "" : clean;
};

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

/** 켜 두는 귀. 소리를 파일로 쓰지 않고 바로 넘긴다 */
const createEar = ({ file, engineDir, model, spawnImpl = spawn, idleMs = 30_000 }) => {
  let own = null;
  let broken = !file || !fs.existsSync(file);

  const close = () => {
    const ear = own;
    own = null;
    if (!ear) return;
    clearTimeout(ear.idle);
    ear.child.kill();
    for (const { reject } of ear.waiting.values()) reject(new SttError("그만뒀어요.", "ABORT"));
    ear.waiting.clear();
  };

  const open = () => {
    if (own) return own;
    const child = spawnImpl(file, [path.relative(engineDir, model)], { cwd: engineDir, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const ear = { child, waiting: new Map(), next: 0, slow: false, idle: null };
    own = ear;
    ear.ready = new Promise((resolve, reject) => {
      const fail = (error) => {
        clearTimeout(timer);
        reject(error);
        // 스스로 꺼졌으면 고장이다. 다음부터는 whisper-cli로 한다
        if (own === ear) {
          broken = true;
          close();
        }
      };
      const timer = setTimeout(() => fail(new SttError("귀가 켜지지 않았어요.")), 20_000);
      child.on("error", fail);
      child.on("exit", () => fail(new SttError("귀가 꺼졌어요.")));
      child.stdin.on("error", () => {});
      onLines(child.stdout, (line) => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        if (message.ready) {
          clearTimeout(timer);
          resolve();
          return;
        }
        const item = ear.waiting.get(message.id);
        if (!item) return;
        ear.waiting.delete(message.id);
        if (typeof message.text === "string") item.resolve(message.text);
        else item.reject(new SttError(message.error || "음성 인식이 끝까지 돌지 못했어요."));
      });
    });
    ear.ready.catch(() => {});
    return ear;
  };

  const hear = async (pcm, signal) => {
    // 느린 컴퓨터에서 하던 것을 그만두게 하려면 귀를 다시 켜는 편이 빠르다
    if (own?.slow && own.waiting.size) close();
    const ear = open();
    // 켜는 동안과 글로 바꾸는 동안에는 쉬는 시간을 세지 않는다. 느린 컴퓨터에서 한 번이 쉬는 시간보다 길어도 중간에 끊지 않는다
    clearTimeout(ear.idle);
    ear.idle = setTimeout(close, idleMs * 2);
    await ear.ready;
    if (signal?.aborted || own !== ear) throw new SttError("그만뒀어요.", "ABORT");
    clearTimeout(ear.idle);
    const begun = Date.now();
    try {
      const text = await new Promise((resolve, reject) => {
        const id = ++ear.next;
        ear.waiting.set(id, { resolve, reject });
        ear.child.stdin.write(`${JSON.stringify({ id, bytes: pcm.length, threads: THREADS, prompt: PROMPT })}\n`);
        ear.child.stdin.write(pcm);
      });
      ear.slow = Date.now() - begun > 1500;
      return text;
    } finally {
      // 다 바꾸면 그때부터 쉬는 시간을 센다 (다른 것이 아직 바꾸는 중이면 그것이 끝날 때)
      if (own === ear && !ear.waiting.size) {
        clearTimeout(ear.idle);
        ear.idle = setTimeout(close, idleMs);
      }
    }
  };

  return { hear, close, works: () => !broken, warm: () => { if (!broken) { const ear = open(); clearTimeout(ear.idle); ear.idle = setTimeout(close, idleMs * 4); } } };
};

const createStt = ({ engineDir, modelDir, workDir, earFile, spawnImpl = spawn }) => {
  const engine = path.join(engineDir, process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
  const model = path.join(modelDir, MODEL);
  const ear = createEar({ file: earFile, engineDir, model, spawnImpl });
  let gpu = true;

  const ready = () => fs.existsSync(engine) && fs.existsSync(model);

  const run = (wav, useGpu, short, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new SttError("그만뒀어요.", "ABORT"));
      const base = wav.replace(/\.wav$/, "");
      const args = ["-m", path.relative(workDir, model), "-f", path.basename(wav), "-l", "ko", "-t", String(THREADS), "-nt", "-np", "-mc", "0", "-otxt", "-of", path.basename(base), "--prompt", PROMPT, ...(useGpu ? [] : ["-ng", ...(short ? ["-ac", "768"] : [])])];
      const child = spawnImpl(engine, args, { cwd: workDir, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
      let log = "";
      const timer = setTimeout(() => child.kill(), 120_000);
      signal?.addEventListener("abort", () => child.kill(), { once: true });
      child.stderr.on("data", (data) => { log = (log + data).slice(-2000); });
      child.on("error", (error) => { clearTimeout(timer); reject(new SttError(`음성 인식을 켜지 못했어요: ${error.message}`)); });
      child.on("exit", (code) => {
        clearTimeout(timer);
        const file = `${base}.txt`;
        if (signal?.aborted) {
          fs.rmSync(file, { force: true });
          reject(new SttError("그만뒀어요.", "ABORT"));
        } else if (code !== 0 || !fs.existsSync(file)) reject(new SttError(`음성 인식이 끝까지 돌지 못했어요 (${code}). ${log.split("\n").filter(Boolean).pop() || ""}`.trim()));
        else {
          const text = fs.readFileSync(file, "utf8");
          fs.rmSync(file, { force: true });
          resolve(text);
        }
      });
    });

  /** @param {Buffer} pcm 16kHz 한 줄기 16비트. signal로 도중에 그만둘 수 있다 (말하는 동안 미리 바꿔 볼 때) */
  const transcribe = async (pcm, { signal } = {}) => {
    if (!ready()) throw new SttError("음성 인식 파일이 없어요. weniv mallo를 다시 설치해 주세요.", "MISSING");
    if (pcm.length < 16000 * 2 * 0.3) return "";
    // 귀는 120초까지만 받고, 넘기면 스스로 꺼진다 (그러면 앱을 다시 켤 때까지 느린 whisper-cli로만 한다)
    if (ear.works() && pcm.length <= 16000 * 2 * 120) {
      try {
        return tidy(await ear.hear(pcm, signal));
      } catch (error) {
        if (signal?.aborted) throw error;
        // 귀가 안 되면 아래의 whisper-cli로
      }
    }
    // 12초 안쪽의 말은 CPU로 할 때 계산을 절반만 한다 (모델은 늘 30초 몫을 계산한다)
    const short = pcm.length < 16000 * 2 * 12;
    fs.mkdirSync(workDir, { recursive: true });
    const wav = path.join(workDir, `voice-${crypto.randomBytes(6).toString("hex")}.wav`);
    fs.writeFileSync(wav, Buffer.concat([wavHeader(pcm.length), pcm]));
    try {
      let text;
      try {
        text = await run(wav, gpu, short, signal);
      } catch (error) {
        if (!gpu || error.code === "ABORT") throw error;
        // 그래픽 카드로 안 되면 CPU로 (이 앱이 켜져 있는 동안 계속)
        gpu = false;
        text = await run(wav, false, short, signal);
      }
      return tidy(text);
    } finally {
      fs.rmSync(wav, { force: true });
    }
  };

  /** 설치하고 처음 한 번은 그래픽 카드가 계산을 준비하느라 10초쯤 걸린다. 앱을 켤 때 미리 해 둔다 */
  const prime = async (flag, version) => {
    if (!ready() || !ear.works() || (fs.existsSync(flag) && fs.readFileSync(flag, "utf8") === version)) return;
    await transcribe(Buffer.alloc(32000)).catch(() => {});
    if (ear.works()) fs.writeFileSync(flag, version);
  };

  return { ready, transcribe, prime, warm: () => ready() && ear.warm(), close: ear.close, usesEar: ear.works, usesGpu: () => gpu };
};

module.exports = { createStt, createEar, wavHeader, SttError, MODEL };
