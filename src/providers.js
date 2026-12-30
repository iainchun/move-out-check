// The four AIs the app can use. Each one gets the same instructions and the same
// answer format, and every answer goes through the same checks afterwards.
//
// The company decides which AIs are available by adding their keys to .env.
// The person using the app picks one of those on the What changed screen.
import Anthropic from '@anthropic-ai/sdk';

export const PROVIDERS = {
  claude: { name: 'Claude', keyName: 'ANTHROPIC_API_KEY', modelName: 'CLAUDE_MODEL', defaultModel: 'claude-sonnet-5-6', ask: askClaude },
  gemini: { name: 'Gemini', keyName: 'GEMINI_API_KEY', modelName: 'GEMINI_MODEL', defaultModel: 'gemini-3.8-flash', ask: askGemini },
  chatgpt: { name: 'ChatGPT', keyName: 'OPENAI_API_KEY', modelName: 'OPENAI_MODEL', defaultModel: 'gpt-6.2-sol', ask: askChatGPT },
  groq: { name: 'Groq', keyName: 'GROQ_API_KEY', modelName: 'GROQ_MODEL', defaultModel: 'qwen/qwen3.8-27b', ask: askGroq, itemsAtOnce: 5 },
};

const setting = (name) => (process.env[name] ?? '').trim();
export const isConnected = (id) => Object.hasOwn(PROVIDERS, id) && setting(PROVIDERS[id].keyName) !== '';
export const connected = () => Object.keys(PROVIDERS).filter(isConnected);
export const modelFor = (id) => setting(PROVIDERS[id].modelName) || PROVIDERS[id].defaultModel;

// Which AI to use: the person's choice, then the company's default, then any with a key.
export function pickProvider(choice) {
  return [choice, setting('AI').toLowerCase()].find(isConnected) ?? connected()[0] ?? null;
}

// A problem with the AI service, in words that say what to do. It never includes the key.
export class AIError extends Error {}

// Asks one AI. "parts" is a list of { text } and { jpeg }. Returns the answer as an object.
export async function askProvider(id, { system, parts, schema }) {
  const provider = PROVIDERS[id];
  const model = modelFor(id);
  let text;
  try {
    text = await provider.ask({ key: setting(provider.keyName), model, system, parts, schema });
  } catch (error) {
    throw error instanceof AIError ? error : new AIError(explain(provider, model, error));
  }
  try { return JSON.parse(text); } catch { throw new AIError(`${provider.name}’s reply couldn’t be read. Try again.`); }
}

function explain(provider, model, { status, code = '' }) {
  const { name, keyName, modelName } = provider;
  // Gemini's free limit also mentions billing, so only look for words that mean "no credit".
  if (/insufficient_quota|credit/i.test(code)) return `Your ${name} account has no credit left. Add credit, or choose another AI.`;
  if (status === 401 || status === 403 || /api.?key/i.test(code)) return `${name} didn’t accept the key. Check ${keyName} in .env, then restart the app.`;
  if (status === 404) return `${name} doesn’t have a model called ${model}. Set ${modelName} in .env to one it has, then restart the app.`;
  if (status === 429) return `${name} has reached its limit for now. Wait a minute and try again, or choose another AI.`;
  if (status >= 500) return `${name} is busy or down. Try again soon, or choose another AI.`;
  if (status) return `${name} refused the request (error ${status}). Try again, or choose another AI.`;
  return `Can’t reach ${name}. Check the internet connection and try again.`;
}

// Sends a request and tries again, up to twice, if the service is briefly down or
// says its limit will clear within a minute.
async function post(url, headers, body) {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
    if (res.ok) return res.json();
    const limited = res.status === 429;
    const wait = limited ? Number(res.headers.get('retry-after')) : attempt;
    const tryAgain = limited ? wait > 0 && wait <= 60 : res.status >= 500;
    if (!tryAgain || attempt === 3) {
      const { error } = await res.json().catch(() => ({}));
      throw { status: res.status, code: `${error?.code ?? ''} ${error?.message ?? ''}` };
    }
    await new Promise((done) => { setTimeout(done, wait * 1000); });
  }
}

const base64 = (jpeg) => jpeg.toString('base64');

// ---------- Claude, by Anthropic ----------
async function askClaude({ key, model, system, parts, schema }) {
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 });
  let reply;
  try {
    reply = await client.messages.create({
      model,
      max_tokens: 16000,
      system,
      messages: [{
        role: 'user',
        content: parts.map((p) => (p.jpeg
          ? { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: base64(p.jpeg) } }
          : { type: 'text', text: p.text })),
      }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    });
  } catch (error) { throw { status: error.status, code: error.message }; }
  if (reply.stop_reason !== 'end_turn') throw new AIError('Claude stopped before it finished. Try again.');
  return reply.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

// ---------- Gemini, by Google ----------
async function askGemini({ key, model, system, parts, schema }) {
  const reply = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': key },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{
        role: 'user',
        parts: parts.map((p) => (p.jpeg ? { inlineData: { mimeType: 'image/jpeg', data: base64(p.jpeg) } } : { text: p.text })),
      }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
    },
  );
  const answer = reply.candidates?.[0];
  if (answer?.finishReason !== 'STOP') throw new AIError('Gemini stopped before it finished. Try again.');
  return (answer.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
}

// ---------- ChatGPT, by OpenAI ----------
async function askChatGPT({ key, model, system, parts, schema }) {
  const reply = await post(
    'https://api.openai.com/v1/responses',
    { authorization: `Bearer ${key}` },
    {
      model,
      store: false,
      input: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: parts.map((p) => (p.jpeg
            ? { type: 'input_image', image_url: `data:image/jpeg;base64,${base64(p.jpeg)}` }
            : { type: 'input_text', text: p.text })),
        },
      ],
      text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } },
    },
  );
  if (reply.status !== 'completed') throw new AIError('ChatGPT stopped before it finished. Try again.');
  return (reply.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content)
    .filter((c) => c.type === 'output_text').map((c) => c.text).join('');
}

// ---------- Groq, a company that runs open models. The model here is Qwen, by Alibaba ----------
async function askGroq({ key, model, system, parts, schema }) {
  const reply = await post(
    'https://api.groq.com/openai/v1/chat/completions',
    { authorization: `Bearer ${key}` },
    {
      model,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: parts.map((p) => (p.jpeg
            ? { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64(p.jpeg)}` } }
            : { type: 'text', text: p.text })),
        },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } },
      // The free plan allows 1,000 tokens of writing a minute. Without a maximum here, Groq
      // guesses too high and refuses. "none" turns off Qwen's thinking, which would use it up.
      max_completion_tokens: 600,
      reasoning_effort: 'none',
    },
  );
  const answer = reply.choices?.[0];
  if (answer?.finish_reason !== 'stop') throw new AIError('Groq stopped before it finished. Try again.');
  return answer.message?.content ?? '';
}
