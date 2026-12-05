import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buy, newState, tally } from './lib/checkout.js';
import { activityLabel } from './lib/labels.js';
import { pick, realtimeTools, runTool } from './lib/tools.js';

const root = new URL('.', import.meta.url);
const webRoot = fileURLToPath(new URL('web', root));
const port = Number(process.env.PORT ?? 5180);
let state = newState();
let activityTimer;
// Money only moves on a deliberate tap: Buy needs the review card on screen for a moment.
const buyGuardMs = Number(process.env.BUY_GUARD_MS ?? 600);
let shownCard = 'null';
let reviewShownAt = 0;
const subscribers = new Set();
const statuses = new Set(['idle', 'connecting', 'listening', 'thinking', 'speaking']);
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };

function json(res, code, value) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function trackCard() {
  const key = JSON.stringify(state.card ?? null);
  if (key === shownCard) return;
  shownCard = key;
  if (state.card?.type === 'review') reviewShownAt = Date.now();
}

function broadcast(event = 'state', value = state) {
  if (event === 'state') {
    trackCard();
    tally(state);
  }
  const message = `event: ${event}\ndata: ${JSON.stringify(value)}\n\n`;
  for (const subscriber of subscribers) subscriber.write(message);
}

function events(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  res.write(`event: state\ndata: ${JSON.stringify(tally(state))}\n\n`);
  subscribers.add(res);
  const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15_000);
  res.on('close', () => {
    subscribers.delete(res);
    clearInterval(heartbeat);
  });
}

async function token(res) {
  const env = await readFile(new URL('.env', root), 'utf8').catch(() => '');
  const match = env.match(/^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s#]+))/m);
  const key = match?.[1] ?? match?.[2] ?? match?.[3];
  if (!key) return json(res, 500, { error: 'OPENAI_API_KEY is missing from .env.' });
  const instructions = await readFile(new URL('lib/prompt.md', root), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return 'You are Momo. Help Grandma Mary shop one step at a time and ask her to tap Buy when ready.';
  });
  const response = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ session: {
      type: 'realtime', model: 'gpt-realtime-2.1', instructions, tools: realtimeTools,
      output_modalities: ['audio'],
      audio: {
        input: { transcription: { model: 'gpt-live-transcribe' },
          turn_detection: { type: 'server_vad', threshold: 0.7, create_response: true, interrupt_response: true } },
        output: { voice: 'marin' },
      },
    } }),
  });
  if (!response.ok) return json(res, 502, { error: `Realtime token request failed (HTTP ${response.status}).` });
  const { value, expires_at } = await response.json();
  if (typeof value !== 'string' || !value || !Number.isFinite(expires_at)) {
    return json(res, 502, { error: 'Realtime did not return a client secret.' });
  }
  json(res, 200, { value, expires_at });
}

async function body(req) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64_000) throw Object.assign(new Error(), { status: 413 });
  }
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw Object.assign(new Error(), { status: 400 });
  }
}

function tool(res, { name, args }) {
  args = args && typeof args === 'object' ? args : {};
  clearTimeout(activityTimer);
  state.agent.activity = activityLabel(name, args);
  broadcast();
  try {
    const output = runTool(state, name, args);
    broadcast();
    json(res, 200, { output: JSON.stringify(output) });
  } finally {
    activityTimer = setTimeout(() => {
      state.agent.activity = null;
      broadcast();
    }, 1200);
  }
}

async function post(req, res, path) {
  const data = await body(req);
  switch (path) {
    case '/api/tool':
      return tool(res, data);
    case '/api/pick': {
      const reason = pick(state, data.step, data.value);
      if (reason) return json(res, 409, { error: reason });
      if (data.step !== 'reorder') delete state.reorder_result;
      state.session.taps += 1;
      break;
    }
    case '/api/buy':
      if (state.step === 'done') return json(res, 409, { error: 'Already ordered.', code: 'already_ordered' });
      if (state.step !== 'review' || state.card?.type !== 'review' || state.paused_step) return json(res, 409, { error: 'Review the order before buying.', code: 'not_at_review' });
      trackCard();
      if (Date.now() - reviewShownAt < buyGuardMs) return json(res, 409, { error: 'Tap Buy when you are ready.', code: 'too_soon' });
      buy(state);
      state.session.taps += 1;
      break;
    case '/api/mode':
      if (!['busy', 'simple'].includes(data.mode)) return json(res, 400, { error: 'Invalid shop mode.' });
      state.mode = data.mode;
      if (data.mode === 'simple') state.session.started_at ??= Date.now();
      break;
    case '/api/reset':
      clearTimeout(activityTimer);
      state = newState();
      shownCard = 'null';
      reviewShownAt = 0;
      break;
    case '/api/caption':
      if (!['momo', 'nenek'].includes(data.role) || typeof data.text !== 'string' || !data.text.trim()) {
        return json(res, 400, { error: 'Enter a caption with a valid role.' });
      }
      state.caption = { role: data.role, text: data.text.trim() };
      state.transcript.push(state.caption);
      broadcast();
      return res.writeHead(204).end();
    case '/api/agent':
      if (!statuses.has(data.status)) return json(res, 400, { error: 'Invalid agent status.' });
      state.agent.status = data.status;
      if (data.status !== 'idle') state.session.started_at ??= Date.now();
      broadcast();
      return res.writeHead(204).end();
    case '/api/say':
      if (typeof data.text !== 'string' || !data.text.trim()) return json(res, 400, { error: 'Enter a message.' });
      // Grandma's first typed line while the busy shop is up: switch to Simple mode, as if she'd tapped it.
      if (state.mode !== 'simple') {
        state.mode = 'simple';
        state.session.started_at ??= Date.now();
        broadcast();
      }
      broadcast('inject', { text: data.text.trim() });
      return res.writeHead(204).end();
    default:
      return json(res, 404, { error: 'Page unavailable.' });
  }
  broadcast();
  json(res, 200, state);
}

async function staticFile(res, path, method) {
  const file = resolve(webRoot, '.' + (path === '/' ? '/index.html' : path));
  const type = types[extname(file)];
  if (!file.startsWith(webRoot + sep) || !type) return json(res, 404, { error: 'Page unavailable.' });
  const content = await readFile(file).catch(error => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'EISDIR') return null;
    throw error;
  });
  if (!content) return json(res, 404, { error: 'Page unavailable.' });
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': content.length, 'Cache-Control': 'no-cache' });
  res.end(method === 'HEAD' ? undefined : content);
}

createServer(async (req, res) => {
  try {
    let path;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return json(res, 400, { error: 'Invalid path.' });
    }
    if (req.method === 'POST' && path.startsWith('/api/')) return await post(req, res, path);
    if (req.method === 'GET') {
      if (path === '/api/state') return json(res, 200, tally(state));
      if (path === '/api/events') return events(res);
      if (path === '/api/token') return await token(res);
    }
    if (req.method === 'GET' || req.method === 'HEAD') return await staticFile(res, path, req.method);
    return json(res, 404, { error: 'Page unavailable.' });
  } catch (error) {
    const status = error.status ?? 500;
    json(res, status, { error: status >= 500 ? 'Server request failed.' : 'Invalid request body.' });
  }
}).listen(port, () => console.log(`Clearcart listening on http://localhost:${port}`));
