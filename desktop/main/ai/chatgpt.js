// ChatGPT에게 묻기 (Responses API, 사용자의 ChatGPT 요금제). store: false라 OpenAI 쪽에 대화를 저장해 두지 않고, 이어 가는 데 필요한 것은 앱이 들고 있다가 보낸다.
// 공식 설명: https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
const BASE = "https://api.openai.com/v1";
const USAGE_URL = "https://chatgpt.com/settings/usage";
const NAMESPACE = "mallo"; // "computer"는 OpenAI가 미리 정해 둔 이름이라 쓸 수 없다

class AIError extends Error {
  constructor(message, code = "AI", extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

const MESSAGES = {
  subscription_sharing_user_not_eligible: "이 ChatGPT 계정(또는 회사 설정)에서는 다른 앱에서 요금제를 쓸 수 없어요. Go·Plus·Pro·Business 요금제인지 확인해 주세요.",
  subscription_sharing_usage_limit_exceeded: "ChatGPT 사용 한도에 닿았어요. ChatGPT 설정의 사용량에서 확인해 주세요.",
  subscription_sharing_usage_unavailable: "ChatGPT 사용량을 확인하지 못했어요. 잠시 뒤 다시 해 주세요.",
  subscription_sharing_user_unavailable: "ChatGPT 계정 정보를 잠시 읽지 못했어요. 잠시 뒤 다시 해 주세요.",
  subscription_sharing_invalid_user: "ChatGPT 연결을 확인하지 못했어요. 설정에서 다시 연결해 주세요.",
  subscription_sharing_unsupported_capability: "고른 모델이 이 일을 할 수 없어요. 설정에서 다른 모델을 골라 주세요.",
};

const { plainWhy } = require("./steps");

const toError = (status, body, requestId) => {
  const error = body?.error && typeof body.error === "object" ? body.error : {};
  const code = error.code || "";
  const detail = error.message || (typeof body?.detail === "string" ? body.detail : "");
  const param = error.param ? ` [${error.param}]` : "";
  const message = MESSAGES[code] || (status === 401 ? "ChatGPT 연결이 풀렸어요. 설정에서 다시 연결해 주세요." : status === 429 ? "ChatGPT가 지금은 더 받지 않아요. 잠시 뒤 다시 해 주세요." : `ChatGPT가 답하지 못했어요 (${status || "중간에 끊김"}). ${plainWhy(detail, status)}`);
  return new AIError(message, code || `HTTP_${status}`, { status, requestId, manageUrl: /usage_limit/.test(code) ? USAGE_URL : undefined, detail: `${detail}${param}` });
};

/** 깨진 JSON이 오면 영어 구문 오류 대신 쉬운 말로 알린다 (처음부터 다시 받으면 대개 된다) */
const parseEvent = (data) => {
  try {
    return JSON.parse(data);
  } catch {
    throw new AIError("AI의 답이 중간에 깨져서 왔어요. 다시 해 주세요.", "INTERRUPTED");
  }
};

/** 서버가 흘려보내는 글(SSE)을 사건 하나씩으로 나눈다 */
async function* readEvents(body) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let match = /\r?\n\r?\n/.exec(buffer);
    while (match) {
      const block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
      if (data && data !== "[DONE]") yield parseEvent(data);
      match = /\r?\n\r?\n/.exec(buffer);
    }
  }
}

/** 인터넷이 끊기면 fetch는 영어 TypeError("fetch failed"·"terminated")를 던진다. 쉬운 말로 바꾸고, 글이 나오기 전이면 다시 해 볼 수 있게 한다 */
const netError = (error, signal, started) => {
  if (signal?.aborted || error instanceof AIError || error?.name === "AbortError") return error;
  if (error?.name === "TypeError" || error?.name === "SyntaxError" || error?.cause) return new AIError("ChatGPT에 연결하지 못했어요. 인터넷을 확인하고 다시 해 주세요.", "NETWORK", { started });
  return error;
};

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });

const createChatGPT = ({ fetch, auth }) => {
  const request = async (path, init = {}) => {
    const send = async (force) => fetch(`${BASE}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await auth.accessToken({ force })}` } });
    try {
      const response = await send(false);
      // 열쇠가 막 만료된 때만 한 번 새로 받아 다시 보낸다
      return response.status === 401 ? await send(true) : response;
    } catch (error) {
      throw netError(error, init.signal, false);
    }
  };
  const fail = async (response) => {
    const text = await response.text().catch(() => "");
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      // JSON이 아닌 답
    }
    return toError(response.status, body, response.headers.get("x-request-id"));
  };

  /** 이 계정이 쓸 수 있는 모델 (서버가 준 차례 그대로) */
  const listModels = async () => {
    const response = await request("/models");
    if (!response.ok) throw await fail(response);
    const body = await response.json();
    return (body.models || []).filter((model) => model.visibility === "list").map((model) => ({ id: model.slug, name: model.display_name || model.slug }));
  };

  const createConversation = ({ system, tools, model, effort = "low", history = [] }) => {
    const input = history.flatMap(({ user, ai }) => [
      { role: "user", content: [{ type: "input_text", text: user }] },
      { role: "assistant", content: [{ type: "output_text", text: ai }] },
    ]);
    const wireTools = [{
      type: "namespace",
      name: NAMESPACE,
      description: "사용자의 Windows 컴퓨터를 보고 다루는 도구",
      tools: tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.parameters, strict: false })),
    }];

    const once = async ({ signal, onText, plain }) => {
      let started = false;
      try {
        return await receive({ signal, onText, plain }, () => { started = true; });
      } catch (error) {
        throw netError(error, signal, started);
      }
    };
    const receive = async ({ signal, onText, plain }, begin) => {
      let started = false;
      const response = await request("/responses", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          model: typeof model === "function" ? await model() : model,
          instructions: system,
          input,
          tools: wireTools,
          parallel_tool_calls: false,
          ...(plain ? { tool_choice: "none" } : {}),
          reasoning: { effort },
          include: ["reasoning.encrypted_content"],
          store: false,
          stream: true,
        }),
      });
      if (!response.ok) throw await fail(response);
      const items = [];
      let completed = null;
      for await (const event of readEvents(response.body)) {
        if (event.type === "response.output_text.delta") {
          started = true;
          begin();
          onText?.(event.delta);
        } else if (event.type === "response.output_item.done") items[event.output_index ?? items.length] = event.item;
        else if (event.type === "response.failed") throw Object.assign(toError(0, event.response), { started });
        else if (event.type === "response.incomplete") throw new AIError(`답이 중간에 끊겼어요 (${event.response?.incomplete_details?.reason || "이유 모름"}).`, "INCOMPLETE");
        else if (event.type === "error") throw Object.assign(toError(0, { error: event.error || event }), { started });
        else if (event.type === "response.completed") completed = event.response;
      }
      if (!completed) throw new AIError("ChatGPT의 답이 중간에 끊겼어요. 다시 해 주세요.", "INTERRUPTED", { started });
      return items.filter(Boolean).length ? items.filter(Boolean) : completed.output || [];
    };

    return {
      addUser(text, images = []) {
        input.push({ role: "user", content: [{ type: "input_text", text }, ...images.map((image) => ({ type: "input_image", image_url: `data:${image.mime};base64,${image.data}` }))] });
      },
      addResults(results) {
        for (const result of results) {
          input.push({
            type: "function_call_output",
            call_id: result.id,
            output: result.image ? [{ type: "input_text", text: result.text }, { type: "input_image", image_url: `data:${result.image.mime};base64,${result.image.data}` }] : result.text,
          });
        }
      },
      async next({ signal, onText, plain } = {}) {
        let output;
        for (let attempt = 0; ; attempt += 1) {
          try {
            output = await once({ signal, onText, plain });
            break;
          } catch (error) {
            const temporary = error.status === 503 || error.status === 502 || error.status === 500 || /usage_unavailable|user_unavailable|server_error|INTERRUPTED|NETWORK/.test(error.code || "");
            // 멈춘 것은 다른 연결(Claude·로컬)과 같이 STOPPED로 알린다
            if (signal?.aborted) throw Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
            if (!temporary || error.started || attempt >= 2) throw error;
            await sleep(1500 * 2 ** attempt, signal);
          }
        }
        // 생각만 있고 글도 도구도 없는 빈 답은 쌓지 않는다
        if (output.some((item) => item.type === "message" || item.type === "function_call")) input.push(...output);
        const text = output.filter((item) => item.type === "message").flatMap((item) => item.content || []).map((part) => part.text || part.refusal || "").join("");
        const calls = output.filter((item) => item.type === "function_call").map((item) => {
          try {
            return { id: item.call_id, name: item.name, args: JSON.parse(item.arguments || "{}") };
          } catch {
            return { id: item.call_id, name: item.name, args: {}, error: "값이 올바른 JSON이 아니에요. 다시 부르세요." };
          }
        });
        return { text, calls };
      },
    };
  };

  return { listModels, createConversation };
};

module.exports = { createChatGPT, readEvents, AIError, USAGE_URL };
