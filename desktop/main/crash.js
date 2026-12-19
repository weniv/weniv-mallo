// 앱 안 어딘가에서 아무도 받지 않은 오류가 나도 오류 창을 띄우거나 꺼지지 않게 한다.
// 한 일 기록에 남기고(글 내용 없이 오류 이름과 짧은 설명만), 일하던 중이면 그 일을 멈추고 사용자에게 알린다.
const clip = (value, size) => String(value ?? "").replace(/\s+/g, " ").slice(0, size);

/**
 * @param {{ proc?: NodeJS.Process | import("node:events").EventEmitter, log: { add: (entry: object) => void }, onFault?: (info: { kind: string, code: string }) => void }} options
 * @returns {() => void} 처리기를 다시 뗀다
 */
const installCrashGuard = ({ proc = process, log, onFault = () => {} }) => {
  const handle = (kind) => (error) => {
    try {
      const code = (error && typeof error === "object" && error.code) || (error && error.name) || "ERROR";
      const where = clip(String(error?.stack || "").split("\n").find((line) => /\sat\s/.test(line)) || "", 200).replace(/[A-Za-z]:[\\/]Users[\\/][^\\/]+/g, "~");
      log.add({ type: "crash", kind, code: clip(code, 40), message: clip(error?.message ?? error, 200), where });
    } catch {
      // 기록하다 실패해도 앱은 계속 산다
    }
    try {
      onFault({ kind, code: String(error?.code || "") });
    } catch {
      // 알리다 실패해도 앱은 계속 산다
    }
  };
  const rejection = handle("unhandledRejection");
  const exception = handle("uncaughtException");
  proc.on("unhandledRejection", rejection);
  proc.on("uncaughtException", exception);
  return () => {
    proc.off("unhandledRejection", rejection);
    proc.off("uncaughtException", exception);
  };
};

module.exports = { installCrashGuard };
