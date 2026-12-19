// 이 컴퓨터에서 도는 AI에게 묻기. Ollama는 자기 방식(/api)으로, LM Studio·llama.cpp 등은 OpenAI 호환 방식(/v1)으로 이야기한다.
// 이 컴퓨터 안의 주소(127.0.0.1)로만 보낸다 (net.js). Ollama의 클라우드 모델은 밖으로 나가므로 목록에서 뺀다.
const { AIError, readEvents } = require("./chatgpt");
const { plainWhy } = require("./steps");

const PLACES = ["http://127.0.0.1:11434", "http://127.0.0.1:1234"]; // Ollama, LM Studio
const CONTEXT = 32768; // 한 번에 읽는 길이. Ollama의 기본값(4096)으로는 지시문과 화면 하나도 다 들어가지 않고 말없이 잘린다
const ENOUGH = 24576;
const ANSWER = 6144;
const ROOM = 7000; // 화면 하나를 더 읽을 자리

/** 사용자가 적은 주소를 다듬는다. 이 컴퓨터 안의 주소가 아니면 null */
const homeOf = (address) => {
  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `http://${address}`);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
};

async function* readLines(body) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) yield JSON.parse(line);
  }
  if (buffer.trim()) yield JSON.parse(buffer);
}

/** 작은 모델은 숫자를 글로 적을 때가 많다 ("3" → 3) */
const straighten = (args, tool) => {
  for (const [key, rule] of Object.entries(tool?.parameters.properties || {})) {
    if (typeof args[key] !== "string") continue;
    const text = args[key].trim();
    if (["integer", "number"].includes(rule.type) && /^-?\d+(\.\d+)?$/.test(text)) args[key] = Number(text);
    else if (rule.type === "boolean" && /^(true|false)$/i.test(text)) args[key] = text.toLowerCase() === "true";
    else if (["object", "array"].includes(rule.type)) {
      try { args[key] = JSON.parse(text); } catch { /* 검사에서 AI에게 알린다 */ }
    }
  }
  return args;
};

/**
 * 작은 모델은 도구를 부르는 대신 부르는 모양을 글로 적을 때가 있다: {"name": "look", "arguments": {}} (코드 블록·<tool_call>로 감싸기도 한다).
 * 글 전체가 그것뿐이고 이름이 우리 도구일 때만 도구 호출로 되살린다. 설명 글 속의 JSON은 건드리지 않는다
 */
const lift = (text, tools) => {
  const body = String(text || "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "").replace(/^<tool_call>\s*|\s*<\/tool_call>$/g, "").trim();
  if (!body.startsWith("{") || !body.endsWith("}")) return null;
  try {
    const call = JSON.parse(body);
    const name = call.name || call.function?.name;
    const args = call.arguments ?? call.parameters ?? call.function?.arguments; // 값 자리가 없으면 호출이 아니라 그냥 JSON이다
    // 없는 도구 이름이어도 호출 모양(name+arguments)이면 되살린다. 검사에서 "모르는 도구예요"라고 돌려보내 AI가 다시 고르게 한다
    return typeof name === "string" && name && args && typeof args === "object" && !Array.isArray(args) ? { name, args } : null;
  } catch {
    return null;
  }
};

/** 작은 AI는 같은 말을 끝없이 되풀이할 때가 있다. 같은 글이 잇달아 여섯 번 넘게 나오면 멈춘다 */
const looping = (text) => text.length > 400 && /([^]{12,200}?)\1{5,}$/.test(text.slice(-1400));

/** 생각하는 글(<think>…</think>)은 보여 주지 않는다. 조각으로 나뉘어 와도 걸러 낸다 */
const hideThinking = (onText = () => {}) => {
  let all = "";
  let shown = 0;
  let checked = 0;
  const clean = (done) => {
    // 생각만 하는 모델(Qwen3 thinking)은 <think>를 프롬프트에 미리 열어 두어, 답에는 닫는 </think>만 온다
    let text = all.replace(/<think>[\s\S]*?(<\/think>\s*|$)/g, "");
    if (!/<think>/.test(all) && /<\/think>/.test(all)) text = all.slice(all.indexOf("</think>") + 8);
    if (!done) text = text.replace(/<[a-z]{0,5}$/, "");
    return text.trimStart();
  };
  return {
    add(piece) {
      all += piece;
      const text = clean(false);
      if (text.length > shown) onText(text.slice(shown));
      shown = Math.max(shown, text.length);
    },
    text: () => clean(true),
    /** 같은 말을 되풀이하고 있는지 (100자마다 한 번 본다) */
    stuck() {
      if (all.length - checked < 100) return false;
      checked = all.length;
      return looping(all);
    },
  };
};

const createLocal = ({ fetch, places = PLACES }) => {
  const down = (error) => (error instanceof AIError || error.name === "AbortError" ? error : new AIError("이 컴퓨터의 AI 프로그램이 답하지 않아요. Ollama나 LM Studio가 켜져 있는지 확인해 주세요.", "LOCAL_DOWN"));
  const ask = async (url, { body, signal, wait } = {}) => {
    let response;
    try {
      response = await fetch(url, { method: body ? "POST" : "GET", signal: wait ? AbortSignal.timeout(wait) : signal, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    } catch (error) {
      throw signal?.aborted ? error : down(error);
    }
    if (response.ok) return response;
    const text = await response.text().catch(() => "");
    let detail = text;
    try {
      const { error } = JSON.parse(text);
      detail = typeof error === "string" ? error : error?.message || text;
    } catch {
      // JSON이 아닌 답
    }
    if (/context|n_ctx|too long/i.test(detail)) throw new AIError("한 번에 읽을 수 있는 길이를 넘었어요. 부탁을 나누거나, AI 프로그램에서 문맥 길이를 늘려 주세요.", "LOCAL_CONTEXT");
    if (/memory|allocate|vram/i.test(detail)) throw new AIError("메모리가 모자라 이 모델을 켜지 못했어요. 더 작은 모델을 골라 주세요.", "LOCAL_MEMORY");
    if (response.status === 404 || /model.*not found|try pulling it/i.test(detail)) throw new AIError("고른 모델이 AI 프로그램에 없어요. 모델을 받았는지 확인하고, 설정에서 다시 골라 주세요.", "LOCAL_MODEL", { status: response.status, detail });
    // 영어 오류 글은 보이지 않는다 (원문은 error.detail)
    throw new AIError(`이 컴퓨터의 AI가 답하지 못했어요 (${response.status}). ${response.status >= 500 ? "AI 프로그램이 멈췄을 수 있어요. 프로그램을 다시 켜 보거나 더 작은 모델을 골라 주세요" : plainWhy(detail, response.status)}`, "LOCAL", { status: response.status, detail: detail.slice(0, 300) });
  };
  const json = async (url, options) => (await ask(url, options)).json();

  const ollama = async (home) => {
    const { models } = await json(`${home}/api/tags`, { wait: 2500 });
    if (!Array.isArray(models)) throw new AIError("Ollama가 아니에요.");
    const own = models.filter((model) => !model.remote_host && !model.remote_model && !/[:-]cloud$/.test(model.name));
    const list = [];
    for (const { name } of own.slice(0, 40)) {
      const info = await json(`${home}/api/show`, { body: { model: name }, wait: 5000 }).catch(() => ({}));
      const can = info.capabilities || [];
      if (info.remote_host || (can.length && !can.includes("completion"))) continue;
      const max = Object.entries(info.model_info || {}).find(([key]) => key.endsWith(".context_length"))?.[1] || CONTEXT;
      list.push({ id: `${home}|${name}`, name, home, kind: "ollama", program: "Ollama", tools: !can.length || can.includes("tools"), vision: can.includes("vision"), thinking: can.includes("thinking"), thinkOnly: /assistant\s*\n<think>\s*\n?\s*\{\{-?\s*end/.test(String(info.template || "")), context: Math.min(max, CONTEXT) });
    }
    return list;
  };
  const lmStudio = async (home) => {
    const { models } = await json(`${home}/api/v1/models`, { wait: 2500 });
    if (!Array.isArray(models) || !models.every((model) => model.key)) throw new AIError("LM Studio가 아니에요.");
    return models.filter((model) => model.type === "llm").map((model) => {
      const loaded = model.loaded_instances?.[0];
      return { id: `${home}|${model.key}`, name: model.display_name || model.key, model: loaded?.id || model.key, home, kind: "openai", program: "LM Studio", tools: model.capabilities?.trained_for_tool_use !== false, vision: !!model.capabilities?.vision, load: !loaded, context: loaded ? loaded.config?.context_length || CONTEXT : Math.min(model.max_context_length || CONTEXT, CONTEXT) };
    });
  };
  const others = async (home) => {
    const { data } = await json(`${home}/v1/models`, { wait: 2500 });
    if (!Array.isArray(data)) throw new AIError("AI 프로그램이 아니에요.");
    return data.map((model) => ({ id: `${home}|${model.id}`, name: model.id.split(/[\\/]/).pop().replace(/\.gguf$/i, ""), model: model.id, home, kind: "openai", program: "로컬 AI", tools: true, vision: !!model.architecture?.input_modalities?.includes("image"), context: model.meta?.n_ctx || model.max_model_len || CONTEXT }));
  };

  let known = [];
  /** 켜져 있는 AI 프로그램과 모델을 찾는다 */
  const listModels = async (address = "") => {
    const own = address ? homeOf(address) : "";
    if (own === null) throw new AIError("이 컴퓨터 안의 주소(127.0.0.1)만 쓸 수 있어요.", "LOCAL_ADDRESS");
    const found = await Promise.all([...new Set([own, ...places].filter(Boolean))].map(async (home) => {
      for (const look of [ollama, lmStudio, others]) {
        try {
          return await look(home);
        } catch (error) {
          if (error.code === "LOCAL_DOWN") return [];
        }
      }
      return [];
    }));
    known = found.flat();
    return known;
  };

  const createConversation = ({ system, tools, model, history = [] }) => {
    const messages = [{ role: "system", content: system }, ...history.flatMap(({ user, ai }) => [{ role: "user", content: user }, { role: "assistant", content: ai }])];
    const wireTools = tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));
    let turn = 0;
    let tokens = 0;
    /** 프로그램이 알려 주지 않거나, 외워 둔 앞부분을 빼고 알려 줄 때는 글자 수로 친다 */
    const guess = () => Math.round((JSON.stringify(messages).length + JSON.stringify(wireTools).length) * 0.5);
    let context = CONTEXT;
    let chosen = null;
    const stats = { lifted: 0, retried: 0, again: 0 }; // 시험이 보는 숫자: 글로 적은 도구 호출을 되살린 수, 깨진 값을 한 번 더 시킨 수, 되풀이로 다시 시킨 수

    const pick = async (signal) => {
      const id = typeof model === "function" ? await model() : model;
      chosen = known.find((item) => item.id === id);
      if (!chosen) throw new AIError("고른 모델을 찾지 못했어요. 설정에서 다시 골라 주세요.", "LOCAL_MODEL");
      if (!chosen.tools) throw new AIError("고른 모델은 컴퓨터를 다루는 도구를 쓸 수 없어요. 설정에서 다른 모델을 골라 주세요.", "LOCAL_TOOLS");
      context = chosen.context;
      if (context < ENOUGH) throw new AIError(`이 모델이 한 번에 읽는 길이(${context})가 너무 짧아요. ${chosen.program}에서 문맥 길이를 ${CONTEXT}로 늘려 다시 켜 주세요.`, "LOCAL_CONTEXT");
      if (chosen.load) {
        const { instance_id: name } = await json(`${chosen.home}/api/v1/models/load`, { signal, body: { model: chosen.model, context_length: context } });
        Object.assign(chosen, { load: false, model: name || chosen.model });
      }
    };

    const viaOllama = async ({ signal, plain, out, again }) => {
      const response = await ask(`${chosen.home}/api/chat`, { signal, body: { model: chosen.name, messages, ...(plain ? {} : { tools: wireTools }), ...(chosen.thinking ? { think: !!chosen.thinkOnly } : {}), options: { num_ctx: context, num_predict: ANSWER, temperature: again ? 0.6 : 0.2, ...(again ? { repeat_penalty: 1.2 } : {}) }, keep_alive: "10m", stream: true } });
      const calls = [];
      let end = null;
      for await (const event of readLines(response.body)) {
        if (event.error) throw new AIError(`이 컴퓨터의 AI가 답하지 못했어요. ${String(event.error).slice(0, 200)}`, "LOCAL");
        if (event.message?.content) out.add(event.message.content);
        if (out.stuck()) return { calls: [], reason: "length" };
        for (const call of event.message?.tool_calls || []) calls.push({ name: call.function?.name || "", args: call.function?.arguments || {} });
        if (event.done) end = event;
      }
      if (end) tokens = (end.prompt_eval_count || 0) + (end.eval_count || 0);
      return { calls, reason: end?.done_reason || "" };
    };
    const viaOpenAI = async ({ signal, plain, out, again }) => {
      const response = await ask(`${chosen.home}/v1/chat/completions`, { signal, body: { model: chosen.model, messages, tools: wireTools, tool_choice: plain ? "none" : "auto", parallel_tool_calls: false, max_tokens: ANSWER, temperature: again ? 0.6 : 0.2, ...(again ? { frequency_penalty: 0.5 } : {}), stream: true, stream_options: { include_usage: true }, chat_template_kwargs: { enable_thinking: false } } });
      const calls = [];
      let reason = "";
      for await (const event of readEvents(response.body)) {
        if (event.error) throw new AIError(`이 컴퓨터의 AI가 답하지 못했어요. ${String(event.error.message || event.error).slice(0, 200)}`, "LOCAL");
        if (event.usage) tokens = event.usage.total_tokens || 0;
        const choice = event.choices?.[0];
        if (choice?.delta?.content) out.add(choice.delta.content);
        if (out.stuck()) return { calls: [], reason: "length" };
        for (const part of choice?.delta?.tool_calls || []) {
          const call = (calls[part.index ?? 0] ||= { id: "", name: "", args: "" });
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name += part.function.name;
          if (part.function?.arguments) call.args += part.function.arguments;
        }
        if (choice?.finish_reason) reason = choice.finish_reason;
      }
      return { calls: calls.filter(Boolean), reason };
    };

    return {
      // 그림을 볼 수 있는 모델인지는 처음 물을 때 고른 뒤에야 안다. 그때 모양을 바꾼다
      addUser: (content, images = []) => messages.push(images.length ? { role: "user", content, pictures: images } : { role: "user", content }),
      addResults(results) {
        for (const { id, name, text } of results) messages.push(chosen.kind === "ollama" ? { role: "tool", tool_name: name, content: text } : { role: "tool", tool_call_id: id, content: text });
        for (const { image } of results) {
          if (!image) continue;
          const text = chosen.vision ? "앞의 도구가 보여 준 화면 그림이다." : "(이 모델은 그림을 볼 수 없다. 글로 된 화면만 보고 한다.)";
          if (!chosen.vision) messages.push({ role: "user", content: text });
          else if (chosen.kind === "ollama") messages.push({ role: "user", content: text, images: [image.data] });
          else messages.push({ role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data}` } }] });
        }
      },
      stats,
      small: true, // 작은 AI를 거드는 규칙(coach.js)을 켠다
      /** 읽을 수 있는 길이를 거의 다 썼는지 (agent가 메모로 줄인다) */
      crowded: () => Math.max(tokens, guess()) > context - ROOM - ANSWER,
      async next({ signal, onText, onRedo, plain } = {}) {
        if (!chosen) await pick(signal);
        for (const message of messages) {
          if (!message.pictures) continue;
          const { pictures, content } = message;
          delete message.pictures;
          if (!chosen.vision) message.content = `${content}\n(사용자가 그림 ${pictures.length}장을 붙였지만 이 모델은 그림을 볼 수 없다. 그림을 못 봤다고 말한다.)`;
          else if (chosen.kind === "ollama") message.images = pictures.map((image) => image.data);
          else message.content = [{ type: "text", text: content }, ...pictures.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data}` } }))];
        }
        let out = hideThinking(onText);
        let result;
        const run = (again = false) => (chosen.kind === "ollama" ? viaOllama : viaOpenAI)({ signal, plain, out, again });
        try {
          result = await run().catch((error) => {
            // 모델이 도구의 값을 쓰다 만 것이면 프로그램이 오류를 낸다. 한 번 더 시키면 대개 된다
            if (signal?.aborted || error.code !== "LOCAL" || !/tool.?call|JSON/i.test(`${error.message} ${error.detail || ""}`) || out.text()) throw error;
            out = hideThinking(onText);
            stats.retried += 1;
            return run();
          });
          // 같은 말을 되풀이하다 길이를 다 썼으면 쓰던 글을 지우고 조금 다르게 한 번 더 시킨다
          if (result.reason === "length") {
            if (out.text()) onRedo?.();
            out = hideThinking(onText);
            stats.again += 1;
            result = await run(true);
          }
        } catch (error) {
          if (signal?.aborted) throw Object.assign(new Error("사용자가 멈췄어요."), { code: "STOPPED" });
          throw error instanceof AIError ? error : new AIError("이 컴퓨터의 AI가 답하다 멈췄어요. Ollama나 LM Studio가 꺼졌는지 확인하고 다시 해 주세요.", "LOCAL");
        }
        if (result.reason === "length") throw new AIError("답이 너무 길어 끊겼어요. 부탁을 나눠 주세요.", "INCOMPLETE");
        turn += 1;
        let text = out.text();
        let found = plain ? [] : result.calls;
        // 도구 부르는 모양을 글로 적었으면 도구 호출로 되살리고, 화면에 비친 그 글은 지운다
        const lifted = !plain && !found.length ? lift(text, tools) : null;
        if (lifted) {
          stats.lifted += 1;
          onRedo?.();
          found = [lifted];
          text = "";
        }
        const calls = found.map((call, index) => {
          const id = call.id || `call_${turn}_${index}`;
          try {
            const args = typeof call.args === "string" ? JSON.parse(call.args || "{}") : call.args;
            return { id, name: call.name, args: straighten(args, tools.find((tool) => tool.name === call.name)) };
          } catch {
            return { id, name: call.name, args: {}, error: "값이 올바른 JSON이 아니에요. 다시 부르세요." };
          }
        });
        messages.push({
          role: "assistant",
          content: text,
          ...(calls.length ? { tool_calls: calls.map(({ id, name, args }) => (chosen.kind === "ollama" ? { function: { name, arguments: args } } : { id, type: "function", function: { name, arguments: JSON.stringify(args) } })) } : {}),
        });
        return { text, calls };
      },
    };
  };

  return { listModels, createConversation };
};

module.exports = { createLocal, lift, looping, homeOf, hideThinking, straighten, CONTEXT };
