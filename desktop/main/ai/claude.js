// Claude에게 묻기 (Anthropic 공식 SDK, 사용자가 넣은 API 키).
// Claude 구독(claude.ai 로그인)은 다른 앱이 대신 받을 수 없어 쓰지 않는다. 구독자는 Claude Desktop·Claude Code에 weniv mallo를 연결해 쓴다 (desktop/mcp).
const Anthropic = require("@anthropic-ai/sdk").default;
const { AIError } = require("./chatgpt");
const { plainWhy } = require("./steps");

const MODELS = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
];
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

const toError = (error) => {
  if (error instanceof AIError || error.code === "STOPPED") return error;
  if (error instanceof Anthropic.APIUserAbortError) return Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
  if (error instanceof Anthropic.AuthenticationError) return new AIError("Claude API 키가 맞지 않아요. 설정에서 다시 넣어 주세요.", "SIGNED_OUT");
  if (error instanceof Anthropic.PermissionDeniedError) return new AIError("이 Claude API 키로는 고른 모델을 쓸 수 없어요.", "PERMISSION");
  if (error instanceof Anthropic.RateLimitError) return new AIError("Claude가 지금은 더 받지 않아요. 잠시 뒤 다시 해 주세요.", "RATE");
  if (error instanceof Anthropic.APIConnectionError) return new AIError("Claude에 연결하지 못했어요. 인터넷을 확인해 주세요.", "NETWORK");
  // 영어 오류 글은 보이지 않고, 쉬운 말로 바꾼다 (원문은 error.detail에 둔다)
  if (error instanceof Anthropic.APIError) return new AIError(`Claude가 답하지 못했어요 (${error.status ?? "끊김"}). ${plainWhy(error.message, error.status)}`, "CLAUDE", { status: error.status, detail: error.message });
  // 받던 답이 깨졌다 (SDK가 영어 구문 오류를 낸다)
  if (error instanceof Error && /JSON|stream|parse/i.test(error.message)) return new AIError("Claude의 답이 중간에 깨져서 왔어요. 다시 해 주세요.", "INTERRUPTED", { detail: error.message });
  return error;
};

const createClaude = ({ fetch, getKey }) => {
  const client = () => {
    const apiKey = getKey();
    if (!apiKey) throw new AIError("Claude API 키를 먼저 넣어 주세요.", "SIGNED_OUT");
    // 키는 앱 설정에서만 받는다. 컴퓨터의 환경 변수·다른 프로그램의 로그인은 쓰지 않는다
    return new Anthropic({ apiKey, authToken: null, baseURL: "https://api.anthropic.com", fetch });
  };

  /** 키가 맞는지 (모델 목록은 요금이 들지 않는다) */
  const check = async () => {
    try {
      await client().models.list({ limit: 1 });
      return true;
    } catch (error) {
      throw toError(error);
    }
  };

  const createConversation = ({ system, tools, model = MODELS[0].id, effort = "medium", history = [] }) => {
    // 지난 대화는 부탁이 바뀌어도 앞부분이 같다. 그 끝에 표시를 두어 읽어 둔 것을 다시 쓰게 한다
    const messages = history.flatMap(({ user, ai }, index) => [
      { role: "user", content: user },
      { role: "assistant", content: index === history.length - 1 ? [{ type: "text", text: ai.trim(), cache_control: { type: "ephemeral" } }] : ai.trim() },
    ]);
    const wireTools = tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters, eager_input_streaming: true }));

    const once = ({ signal, onText, plain }) => {
      const stream = client().beta.messages.stream(
        {
          model: typeof model === "function" ? model() : model,
          max_tokens: 32000,
          system,
          tools: wireTools,
          tool_choice: plain ? { type: "none" } : { type: "auto", disable_parallel_tool_use: true },
          thinking: { type: "adaptive" },
          output_config: { effort },
          cache_control: { type: "ephemeral" },
          // 안전 판정으로 답을 멈추면 같은 요청을 Anthropic의 다른 모델이 이어받는다
          betas: [FALLBACK_BETA],
          fallbacks: "default",
          messages,
        },
        { signal },
      );
      if (onText) stream.on("text", onText);
      return stream.finalMessage();
    };

    return {
      /** images: 사용자가 붙인 그림 [{ mime, data(base64) }] */
      addUser(text, images = []) {
        messages.push({ role: "user", content: images.length ? [...images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.mime, data: image.data } })), { type: "text", text }] : text });
      },
      addResults(results) {
        messages.push({
          role: "user",
          content: results.map((result) => ({
            type: "tool_result",
            tool_use_id: result.id,
            ...(result.error ? { is_error: true } : {}),
            content: result.image ? [{ type: "text", text: result.text }, { type: "image", source: { type: "base64", media_type: result.image.mime, data: result.image.data } }] : result.text,
          })),
        });
      },
      async next({ signal, onText, plain } = {}) {
        let message;
        for (let attempt = 0; ; attempt += 1) {
          try {
            message = await once({ signal, onText, plain });
            break;
          } catch (error) {
            // 도구 값을 끝까지 읽지 못했거나 중간에 끊긴 때(SDK의 API 오류가 아닌 것)만 다시 묻는다
            if (signal?.aborted || error instanceof Anthropic.APIError || error instanceof AIError || attempt >= 2) throw toError(error);
          }
        }
        if (message.stop_reason === "refusal") throw new AIError("Claude가 안전을 이유로 이 부탁을 돕지 않았어요.", "REFUSAL");
        if (message.stop_reason === "max_tokens") throw new AIError("Claude의 답이 너무 길어 끊겼어요. 부탁을 나눠 주세요.", "INCOMPLETE");
        // 생각 조각까지 받은 그대로 돌려줘야 다음 물음이 이어진다
        // 글도 도구도 없는 빈 답은 쌓지 않는다 (빈 답 뒤에 이어 물으면 거절된다)
        if (message.content.some((block) => (block.type === "text" && block.text.trim()) || block.type === "tool_use")) messages.push({ role: "assistant", content: message.content });
        return {
          text: message.content.filter((block) => block.type === "text").map((block) => block.text).join(""),
          calls: message.content.filter((block) => block.type === "tool_use").map((block) => ({ id: block.id, name: block.name, args: block.input })),
        };
      },
    };
  };

  return { check, createConversation, listModels: async () => MODELS };
};

module.exports = { createClaude, MODELS };
