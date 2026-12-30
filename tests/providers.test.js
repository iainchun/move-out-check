// Tests the connections to Claude, Gemini, ChatGPT and Groq without calling them. "fetch" is
// replaced, so these check what the app sends and how it reads a reply in each
// company's documented format. They say nothing about how good the AIs are.
import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { AIError, PROVIDERS, askProvider, connected, modelFor, pickProvider } from '../src/providers.js';

const realFetch = globalThis.fetch;
const KEYS = { claude: 'claude-test-key', gemini: 'gemini-test-key', chatgpt: 'chatgpt-test-key', groq: 'groq-test-key' };
const schema = { type: 'object', additionalProperties: false, required: ['x'], properties: { x: { type: 'integer' } } };
const photo = Buffer.from('photo');
const question = { system: 'Rules', parts: [{ text: 'Hello' }, { jpeg: photo }], schema };
let sent;

beforeEach(() => {
  for (const [id, p] of Object.entries(PROVIDERS)) { process.env[p.keyName] = KEYS[id]; process.env[p.modelName] = ''; }
  process.env.AI = '';
  sent = [];
});
after(() => { globalThis.fetch = realFetch; });

// Answers each request with the next reply in the list. The last one repeats.
function reply(...list) {
  globalThis.fetch = async (url, options) => {
    sent.push({ url: String(url), headers: new Headers(options.headers), body: JSON.parse(options.body) });
    const { status = 200, body, headers = {} } = list[Math.min(sent.length, list.length) - 1];
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  };
}
const GOOD = {
  claude: { type: 'message', role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: '{"x":1}' }], stop_reason: 'end_turn', usage: {} },
  gemini: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking', thought: true }, { text: '{"x":1}' }] } }] },
  chatgpt: { status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: '{"x":1}' }] }] },
  groq: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', reasoning: 'thinking', content: '{"x":1}' } }] },
};
const CUT_SHORT = {
  claude: { ...GOOD.claude, stop_reason: 'max_tokens' },
  gemini: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"x"' }] } }] },
  chatgpt: { ...GOOD.chatgpt, status: 'incomplete' },
  groq: { choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '{"x"' } }] },
};

for (const id of Object.keys(PROVIDERS)) {
  const { name } = PROVIDERS[id];
  test(`${name}: reads the answer and skips the thinking`, async () => {
    reply({ body: GOOD[id] });
    assert.deepEqual(await askProvider(id, question), { x: 1 });
  });
  test(`${name}: never puts the key in the address or the message`, async () => {
    reply({ body: GOOD[id] });
    await askProvider(id, question);
    assert.ok(!sent[0].url.includes(KEYS[id]));
    assert.ok(!JSON.stringify(sent[0].body).includes(KEYS[id]));
    assert.ok([...sent[0].headers.values()].some((v) => v.includes(KEYS[id])));
  });
  test(`${name}: says what to do when something is wrong, without showing the key`, async () => {
    const problem = async (status, error) => {
      reply({ status, body: { error } });
      const e = await askProvider(id, question).then(() => null, (x) => x);
      assert.ok(e instanceof AIError);
      assert.ok(!e.message.includes(KEYS[id]));
      return e.message;
    };
    assert.match(await problem(401, { message: `Incorrect API key provided: ${KEYS[id]}` }), /didn’t accept the key/);
    assert.match(await problem(404, { message: 'not found' }), new RegExp(PROVIDERS[id].modelName));
    assert.match(await problem(418, { message: 'odd' }), /error 418/);
  });
  test(`${name}: refuses an answer that was cut short or can’t be read`, async () => {
    reply({ body: CUT_SHORT[id] });
    await assert.rejects(askProvider(id, question), /stopped before it finished/);
    reply({ body: JSON.parse(JSON.stringify(GOOD[id]).replace('{\\"x\\":1}', 'Sure! Here it is')) });
    await assert.rejects(askProvider(id, question), /couldn’t be read/);
  });
}

test('sends each company its documented format', async () => {
  const b64 = photo.toString('base64');
  reply({ body: GOOD.claude }); await askProvider('claude', question);
  reply({ body: GOOD.gemini }); await askProvider('gemini', question);
  reply({ body: GOOD.chatgpt }); await askProvider('chatgpt', question);
  reply({ body: GOOD.groq }); await askProvider('groq', question);
  const [claude, gemini, chatgpt, groq] = sent;

  assert.match(claude.url, /api\.anthropic\.com\/v1\/messages/);
  assert.equal(claude.body.output_config.format.type, 'json_schema');
  assert.equal(claude.body.messages[0].content[1].source.data, b64);

  assert.equal(gemini.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(gemini.headers.get('x-goog-api-key'), KEYS.gemini);
  assert.equal(gemini.body.systemInstruction.parts[0].text, 'Rules');
  assert.deepEqual(gemini.body.contents[0].parts, [{ text: 'Hello' }, { inlineData: { mimeType: 'image/jpeg', data: b64 } }]);
  assert.deepEqual(gemini.body.generationConfig, { responseMimeType: 'application/json', responseJsonSchema: schema });

  assert.equal(chatgpt.url, 'https://api.openai.com/v1/responses');
  assert.equal(chatgpt.headers.get('authorization'), `Bearer ${KEYS.chatgpt}`);
  assert.equal(chatgpt.body.store, false);
  assert.deepEqual(chatgpt.body.input[1].content, [{ type: 'input_text', text: 'Hello' }, { type: 'input_image', image_url: `data:image/jpeg;base64,${b64}` }]);
  assert.deepEqual(chatgpt.body.text.format, { type: 'json_schema', name: 'answer', strict: true, schema });

  assert.equal(groq.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(groq.headers.get('authorization'), `Bearer ${KEYS.groq}`);
  assert.equal(groq.body.model, 'qwen/qwen3.8-27b');
  assert.deepEqual(groq.body.messages, [
    { role: 'system', content: 'Rules' },
    { role: 'user', content: [{ type: 'text', text: 'Hello' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }] },
  ]);
  assert.equal(groq.body.max_completion_tokens, 600);
  assert.equal(groq.body.reasoning_effort, 'none');
  assert.deepEqual(groq.body.response_format, { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } });
});

test('tells a free limit apart from an empty account', async () => {
  reply({ status: 429, body: { error: { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.' } } });
  await assert.rejects(askProvider('gemini', question), /reached its limit/);
  reply({ status: 429, body: { error: { code: 'rate_limit_exceeded', message: 'Rate limit reached on tokens per minute (TPM). Need more tokens? Upgrade at https://console.groq.com/settings/billing' } } });
  await assert.rejects(askProvider('groq', question), /reached its limit/);
  reply({ status: 429, body: { error: { code: 'insufficient_quota', message: 'You exceeded your current quota.' } } });
  await assert.rejects(askProvider('chatgpt', question), /no credit left/);
  reply({ status: 400, body: { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } } });
  await assert.rejects(askProvider('gemini', question), /didn’t accept the key/);
});

test('tries again when the service is briefly down', async () => {
  reply({ status: 503, body: { error: { message: 'overloaded' } } }, { body: GOOD.gemini });
  assert.deepEqual(await askProvider('gemini', question), { x: 1 });
  assert.equal(sent.length, 2);
});

test('waits for a short limit to pass, but not for a long one', async () => {
  const limit = (seconds) => ({ status: 429, headers: { 'retry-after': seconds }, body: { error: { message: 'Rate limit reached' } } });
  reply(limit('0.01'), { body: GOOD.groq });
  assert.deepEqual(await askProvider('groq', question), { x: 1 });
  assert.equal(sent.length, 2);
  sent = [];
  reply(limit('3600'));
  await assert.rejects(askProvider('groq', question), /reached its limit/);
  assert.equal(sent.length, 1);
});

test('the company decides which AIs are available, and the person picks one', () => {
  assert.deepEqual(connected(), ['claude', 'gemini', 'chatgpt', 'groq']);
  assert.equal(pickProvider(undefined), 'claude');
  process.env.AI = 'Gemini';
  assert.equal(pickProvider(undefined), 'gemini'); // the company's default
  assert.equal(pickProvider('chatgpt'), 'chatgpt'); // the person's choice wins
  process.env.OPENAI_API_KEY = '';
  assert.equal(pickProvider('chatgpt'), 'gemini'); // but only if the company added its key
  assert.equal(pickProvider('constructor'), 'gemini');
  process.env.ANTHROPIC_API_KEY = ''; process.env.GEMINI_API_KEY = ' ';
  assert.equal(pickProvider('gemini'), 'groq'); // the only one left
  process.env.GROQ_API_KEY = '';
  assert.equal(pickProvider('gemini'), null);
});

test('the model can be changed in .env', () => {
  assert.equal(modelFor('gemini'), 'gemini-3.8-flash');
  process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
  assert.equal(modelFor('gemini'), 'gemini-3.5-flash-lite');
});
