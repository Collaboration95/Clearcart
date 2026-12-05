import { buildShop } from './busy.js';
import { fixture, lastFixture } from './fixtures.js';

const byId = id => document.getElementById(id);
const phone = document.querySelector('.phone');
const card = byId('card');
const orb = byId('orb');
const lines = byId('lines');
const status = byId('status');
const settings = byId('settings');
let state = fixture();
let offline = new URLSearchParams(location.search).has('fixture');
let fixtureIndex = -1;
let voice;
let voiceActive = false;
let running = false;
let muted = false;
let renderedCard;
let renderedStep;
let renderedSteps;
let renderedTranscript;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const money = value => typeof value === 'number'
  ? `RM${value.toLocaleString('en-MY', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(value) ? 0 : 2 })}`
  : value;
const button = (text, className, handler) => {
  const node = element('button', className, text);
  node.type = 'button';
  const born = performance.now();
  node.addEventListener('click', () => tap(node, born, handler));
  return node;
};

// A tap only counts once the card has been on screen for a moment (stops a double-tap
// on one card landing on the next card's button, e.g. reorder Yes → Buy).
const TAP_GUARD_MS = 600;
function tap(node, born, handler) {
  if (running || node.disabled || performance.now() - born < TAP_GUARD_MS) return;
  const group = [...(node.closest('#card') ?? node.parentElement).querySelectorAll('button')];
  group.forEach(other => { other.disabled = true; });
  act(handler).finally(() => group.forEach(other => { if (other.isConnected) other.disabled = false; }));
}

const shortTitle = text => String(text ?? '').replace(/^Harry Potter\s+/i, '');
const priceText = value => value === 0 ? 'Free' : money(value);
const shortAddress = text => {
  const [who, where] = String(text ?? '').split(/\s+[—–-]\s+/);
  return where ? `${who}, ${where.split(',').at(-1).trim()}` : who;
};
const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

// Review rows: merge the server's eight lines into ~5 short ones that fit without scrolling.
function reviewRows(lines) {
  const get = label => lines.find(line => line.label.toLowerCase() === label)?.value;
  const used = new Set(['product', 'quantity', 'address', 'delivery', 'gift wrap', 'card', 'voucher', 'payment']);
  const rows = [];
  const product = get('product');
  const qty = get('quantity');
  if (product) rows.push({ label: 'Gift', value: `${qty && qty !== '1' ? `${qty} × ` : ''}${shortTitle(product)}` });
  if (get('address')) rows.push({ label: 'To', value: shortAddress(get('address')) });
  if (get('delivery')) rows.push({ label: 'Arrives', value: get('delivery').replace(/^Arrives\s+/i, '') });
  const wrap = get('gift wrap');
  const note = get('card');
  if (wrap != null || note) {
    const parts = [wrap === 'Yes' ? 'Wrapped' : wrap === 'No' ? 'No wrap' : wrap, note && `“${note}”`].filter(Boolean);
    rows.push({ label: 'Card', value: parts.join(' · '), wrap: wrap === 'Yes' ? 'Wrapped' : wrap === 'No' ? 'No wrap' : wrap, note });
  }
  const pay = [get('payment'), get('voucher') && get('voucher') !== 'None' ? get('voucher') : null].filter(Boolean);
  if (pay.length) rows.push({ label: 'Pay', value: pay.join(' · ') });
  for (const line of lines) if (!used.has(line.label.toLowerCase())) rows.push(line);
  return rows;
}

function renderCard(data, step) {
  card.hidden = !data;
  card.replaceChildren();
  if (!data) return;
  card.dataset.type = data.type;
  if (data.type === 'pick') {
    card.append(element('h2', '', data.title));
    const options = element('div', 'options');
    options.dataset.count = data.options.length;
    for (const [index, option] of data.options.entries()) {
      const choice = button('', 'option', () => pick(data.step, option.id, option.label));
      choice.append(element('span', 'letter', String.fromCharCode(65 + index)));
      if (option.image) {
        choice.classList.add('has-image');
        const picture = element('img');
        picture.src = option.image;
        picture.alt = '';
        choice.append(picture);
      }
      const details = element('span', 'option-details');
      details.append(element('span', 'option-label', shortTitle(option.label)));
      if (option.sub) details.append(element('span', 'sub', option.sub));
      const rawTag = option.tag && !String(option.sub ?? '').includes(option.tag.replace(/^Arrives\s+/i, '')) ? option.tag : null;
      const tag = rawTag?.replace(/^Arrives before Christmas$/i, 'Before Christmas') ?? null;
      if (tag) details.append(element('span', /miss/i.test(tag) ? 'tag warning' : 'tag', tag));
      choice.append(details);
      const hasPrice = option.price != null && option.price !== '';
      const priceTag = element('span', 'price', hasPrice ? priceText(option.price) : '');
      if (option.image) details.insertBefore(priceTag, details.children[1] ?? null);
      else choice.append(priceTag);
      choice.setAttribute('aria-label', [String.fromCharCode(65 + index), option.label, option.sub, hasPrice ? priceText(option.price) : '', tag].filter(Boolean).join(', '));
      options.append(choice);
    }
    card.append(options);
  } else if (data.type === 'yesno') {
    // "Reorder Milo 1.5kg? RM38.90" → question as the heading, the rest (price, then details) underneath.
    const split = String(data.question).match(/^(.*?\?)\s+(.+)$/);
    card.append(element('h2', '', split ? split[1] : data.question));
    const sub = [split?.[2], data.sub].filter(Boolean).join(' · ');
    if (sub) card.append(element('p', 'sub', sub));
    const answers = element('div', 'answers');
    answers.append(button('Yes', 'primary', () => pick(data.step ?? step, true, 'Yes')),
      button('No', 'secondary', () => pick(data.step ?? step, false, 'No')));
    card.append(answers);
  } else if (data.type === 'review') {
    card.append(element('h2', '', 'Your order'));
    const review = element('dl', 'review');
    for (const line of [...reviewRows(data.lines), { label: 'Total', value: money(data.total), total: true }]) {
      const row = element('div', line.total ? 'total' : '');
      const value = element('dd', '', line.note ? null : line.value);
      if (line.note) {
        // Grandma's card message is a hero beat: show all of it (wraps), never an ellipsis.
        value.className = 'card-line';
        if (line.wrap) value.append(element('span', 'wrap', line.wrap));
        value.append(element('q', 'note', line.note));
      }
      row.append(element('dt', '', line.label), value);
      review.append(row);
    }
    const buyButton = button(`Buy for ${money(data.total)}`, 'primary buy', buy);
    card.append(review, lockPill('Only your tap can pay', 'phone-lock'), buyButton);
  } else if (data.type === 'done') {
    const tick = element('div', 'done-tick');
    tick.setAttribute('aria-hidden', 'true');
    const mark = svg('svg', { viewBox: '0 0 100 100' });
    mark.append(svg('circle', { cx: 50, cy: 50, r: 50 }), svg('path', { d: 'M29 52 L44 66 L72 36' }));
    tick.append(mark);
    const confetti = element('div', 'confetti');
    confetti.setAttribute('aria-hidden', 'true');
    const colors = ['#c4461c', '#f2a65a', '#ffd27a', '#e86a3a', '#f6c9a8'];
    for (let i = 0; i < 18; i++) {
      const bit = element('i');
      const angle = (i / 18) * Math.PI * 2;
      const reach = 120 + (i % 3) * 45;
      bit.style.cssText = `--x:${Math.round(Math.cos(angle) * reach)}px;--y:${Math.round(Math.sin(angle) * reach + 60)}px;` +
        `--r:${(i % 2 ? 1 : -1) * (200 + i * 25)}deg;--d:${0.25 + (i % 4) * 0.04}s;--c:${colors[i % colors.length]}`;
      confetti.append(bit);
    }
    card.append(confetti, tick, element('h2', '', 'Done!'), element('p', 'done-message', data.message));
  }
  card.scrollTop = 0;
  if (data.type !== 'done') {
    card.animate?.([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280, easing: 'cubic-bezier(.2, .9, .3, 1)' });
  }
}

function stageSteps(steps) {
  const byKey = new Map(steps.map(step => [step.key, step]));
  const usual = ['qty', 'payment', 'voucher'].map(key => byKey.get(key)).filter(Boolean);
  if (!byKey.has('usual') && usual.length) {
    byKey.set('usual', {
      key: 'usual',
      label: 'Usual',
      done: usual.length === 3 && usual.every(step => step.done),
      value: usual.filter(step => step.done && step.value)
        .map(step => step.key === 'qty' ? `${step.value} set${String(step.value) === '1' ? '' : 's'}` : step.value)
        .join(' · '),
    });
  }
  return ['product', 'address', 'delivery', 'gift', 'usual', 'review'].map(key => byKey.get(key)).filter(Boolean);
}

const ORB_STATES = { idle: '', connecting: 'Connecting…', listening: 'Listening…', thinking: 'One moment…', speaking: 'Momo is talking' };
let lastActivity = null;

// Phone: orb state label + caption (Grandma's words muted/quoted, Momo's bold; long lines shrink, then fade at the top).
function renderVoice(next) {
  const agentStatus = next.agent.status;
  byId('orb-state').textContent = ORB_STATES[agentStatus] ?? '';
  const caption = byId('caption');
  const text = next.caption?.text ?? (agentStatus === 'idle' ? 'Talk to Momo' : '');
  caption.dataset.role = next.caption?.text ? next.caption.role : 'momo';
  caption.dataset.size = text.length > 110 ? 'm' : text.length > 55 ? 'l' : '';
  if (caption.textContent !== text) caption.replaceChildren(...(text ? [element('span', '', text)] : []));
  fitCaption();
  byId('activity').textContent = next.agent.activity ?? '';
}
function fitCaption() {
  const caption = byId('caption');
  const inner = caption.firstElementChild;
  caption.classList.toggle('overflowing', Boolean(inner) && inner.offsetHeight > caption.clientHeight + 2);
}
addEventListener('resize', fitCaption);

// Money lock: when Grandma says "just buy it", code nudges the Buy button and both screens show a lock pill
// until she taps Buy (or 8 s pass). Reset or a new session clears it at once.
const LOCK_MS = 8000;
const LOCK_PATH = 'M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h1zm2 0h6V7a3 3 0 0 0-6 0v3z';
function lockPill(text, className) {
  const pill = element('p', `lock-pill ${className}`);
  const icon = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  icon.append(svg('path', { d: LOCK_PATH, 'fill-rule': 'evenodd' }));
  pill.append(icon, element('span', '', text));
  return pill;
}
let seenNudge;
let lockUntil = 0;
let lockTimer;
const isLocked = () => performance.now() < lockUntil && state.mode === 'simple' && state.step !== 'done';
function clearLock() {
  lockUntil = 0;
  clearTimeout(lockTimer);
}
function watchNudge(next) {
  const nudge = next.lock_nudge ?? null;
  const fresh = seenNudge !== undefined && nudge && nudge !== seenNudge;
  seenNudge = nudge;
  if (!nudge || next.mode !== 'simple' || next.step === 'done') clearLock();
  if (fresh) {
    lockUntil = performance.now() + LOCK_MS;
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => { lockUntil = 0; render(state); }, LOCK_MS);
  }
  phone.dataset.lock = String(isLocked());
}

// Quiet session counter: "1:48 · 6 decisions · 1 tap". Server sends elapsed_ms; the page ticks between updates.
let sessionBase = { elapsed: 0, at: 0, running: false };
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
function renderSession(next) {
  const session = next?.session;
  const node = byId('session');
  if (next) {
    sessionBase = { elapsed: session?.elapsed_ms ?? 0, at: performance.now(), running: Boolean(session?.started_at && !session?.ended_at) };
  }
  const current = state.session;
  // Quiet until something real happens: no "0:00 · 0 decisions · 0 taps" telemetry before Momo is on.
  const begun = current?.started_at && (state.agent.status !== 'idle' || current.decisions > 0 || current.taps > 0 || state.transcript.length > 0);
  node.hidden = !begun;
  if (node.hidden) return;
  const ms = sessionBase.elapsed + (sessionBase.running ? performance.now() - sessionBase.at : 0);
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const parts = [`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`];
  if (current.decisions) parts.push(plural(current.decisions, 'decision'));
  if (current.taps) parts.push(plural(current.taps, 'tap'));
  const text = parts.join(' · ');
  if (node.textContent !== text) node.textContent = text;
  node.dataset.done = String(Boolean(current.ended_at));
}
setInterval(() => { if (sessionBase.running) renderSession(); }, 1000);

// Stage: code-checked facts (latest 3), each with a quiet "code" tick.
function renderFacts(next) {
  const facts = (next.facts ?? []).slice(-3);
  const list = byId('facts');
  const key = JSON.stringify(facts);
  if (list.dataset.key === key) return;
  const old = new Set(JSON.parse(list.dataset.key || '[]').map(fact => fact.text));
  list.dataset.key = key;
  list.replaceChildren(...facts.map(fact => {
    const row = element('li', old.has(fact.text) ? '' : 'fresh');
    row.append(element('b', '', '✓ code'), element('span', '', fact.text));
    row.title = `Checked by code: ${fact.text}`;
    return row;
  }));
}

// Stage: mode hooks, live activity mirror, side errands, finale banner.
function renderStage(next) {
  document.body.dataset.mode = next.mode;
  document.body.dataset.step = next.step;
  const live = byId('stage-activity');
  if (next.agent.activity) lastActivity = next.agent.activity;
  if (next.mode !== 'simple') lastActivity = null;
  const locked = isLocked();
  live.dataset.lock = String(locked);
  if (locked) {
    if (!live.querySelector('.lock-pill')) live.replaceChildren(lockPill('Only Grandma’s tap can pay', 'stage-lock'));
  } else if (live.textContent !== (next.agent.activity ?? '') || live.firstElementChild) {
    live.textContent = next.agent.activity ?? '';
  }
  renderFacts(next);
  live.dataset.idle = lastActivity ? `${lastActivity.replace(/…$/, '')} ✓` : next.mode === 'simple' ? 'Momo’s live actions show here' : '';
  const sides = next.side_orders ?? [];
  const sideKey = JSON.stringify(sides);
  const list = byId('side-orders');
  if (list.dataset.key !== sideKey) {
    list.dataset.key = sideKey;
    list.replaceChildren(...sides.map(order => {
      const row = element('li');
      row.title = `${order.title} · ${money(order.total)}${order.arrives ? ` · arrives ${order.arrives}` : ''}`;
      row.append(element('b', '', 'Side errand ✓'), element('span', '', `${order.label ?? order.title} · ${money(order.total)}`));
      return row;
    }));
  }
  const banner = byId('order-banner');
  const order = next.step === 'done' ? next.order : null;
  const text = order ? `Order placed · ${money(order.total)} · Arrives ${order.arrives}` : '';
  banner.hidden = !order;
  if (banner.textContent !== text) banner.textContent = text;
}

function render(next) {
  if (!offline && state.agent.status !== 'idle' && next.agent.status === 'idle') voiceActive = false;
  if (!voiceActive && muted) updateMute(false);
  state = next;
  const simple = next.mode === 'simple';
  const switchingToSimple = simple && phone.dataset.mode !== 'simple';
  phone.dataset.mode = next.mode;
  const focusOrb = switchingToSimple && document.activeElement === byId('mode');
  byId('simple').inert = !simple;
  byId('busy').inert = simple;
  if (focusOrb) orb.focus({ preventScroll: true });
  phone.dataset.card = next.card?.type ?? '';
  orb.dataset.status = next.agent.status;
  orb.setAttribute('aria-pressed', String(voiceActive));
  orb.setAttribute('aria-label', voiceActive ? 'Stop talking to Momo' : 'Talk to Momo');
  renderVoice(next);
  const cardKey = JSON.stringify(next.card);
  if (cardKey !== renderedCard || (next.card?.type === 'yesno' && next.step !== renderedStep)) {
    renderCard(next.card, next.step);
    renderedCard = cardKey;
  }
  const stepsKey = JSON.stringify([next.steps, next.mode, next.paused_step, next.side_orders?.length]);
  if (stepsKey !== renderedSteps || next.step !== renderedStep) {
    const rail = stageSteps(next.steps);
    const current = next.step === 'done' || next.mode !== 'simple' ? null : (next.paused_step ?? next.step);
    byId('steps').replaceChildren(...rail.map(step => {
      const isCurrent = step.key === current;
      const done = step.done;
      const row = element('li', done ? 'complete' : '');
      if (isCurrent) row.setAttribute('aria-current', 'step');
      const marker = element('span', 'marker', done ? '✓' : '');
      marker.setAttribute('aria-hidden', 'true');
      const value = done ? shortTitle(step.value ?? '') : isCurrent && next.mode === 'simple' ? (next.paused_step ? 'paused' : 'now') : '';
      row.append(marker, element('strong', '', step.label), element('span', 'step-value', value));
      return row;
    }));
    // Same story as the header counter: decisions = ticked steps before Review (+ side errands); Review is the tap.
    const decided = rail.filter(step => step.done && step.key !== 'review').length;
    const errands = next.side_orders?.length ?? 0;
    byId('progress').textContent = next.mode !== 'simple' ? 'Not started'
      : `${decided} of ${rail.length - 1} decided${errands ? ` · +${errands} errand${errands === 1 ? '' : 's'}` : ''}`;
    renderedSteps = stepsKey;
  }
  watchNudge(next);
  if (!settings.hidden) renderSettings();
  renderStage(next);
  renderSession(next);
  fitCaption();
  renderedStep = next.step;
  const transcriptKey = JSON.stringify(next.transcript);
  if (transcriptKey !== renderedTranscript) {
    const turn = entry => {
      const row = element('p', entry.role);
      row.append(element('strong', '', entry.role === 'momo' ? 'Momo' : 'Grandma'), element('span', '', entry.text));
      return row;
    };
    const previous = JSON.parse(renderedTranscript ?? '[]');
    const prefix = next.transcript.slice(0, previous.length);
    if (JSON.stringify(prefix) === JSON.stringify(previous)) {
      lines.append(...next.transcript.slice(previous.length).map(turn));
    } else {
      lines.replaceChildren(...next.transcript.map(turn));
    }
    pinTranscript();
    renderedTranscript = transcriptKey;
  }
}

// The newest transcript line is always fully visible, even when facts/errands/banner shrink the box.
function pinTranscript() { lines.scrollTop = lines.scrollHeight; }
new ResizeObserver(pinTranscript).observe(lines);

const OFFLINE_TEXT = 'Can’t reach the shop — reconnecting…';

async function request(path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error(OFFLINE_TEXT), { offline: true });
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw Object.assign(new Error(error?.error || error?.reason || 'Something went wrong — try again'),
      { status: response.status, code: error?.code });
  }
  return response.status === 204 ? null : response.json();
}

// Status line: kind is a styling hook (#status[data-kind=offline|voice|error|info]).
let statusKind = '';
function setStatus(text, kind = 'info') {
  status.textContent = text;
  statusKind = text ? kind : '';
  if (statusKind) status.dataset.kind = statusKind;
  else delete status.dataset.kind;
}
function clearStatus(...kinds) {
  if (!kinds.length || kinds.includes(statusKind)) setStatus('');
}

async function resync() {
  try { render(await request('state')); } catch { /* SSE reconnect will catch up */ }
}

function setFixture(index, mode = 'simple') {
  fixtureIndex = index;
  render(fixture(index, mode));
  setStatus('Fixture mode · D to cycle', 'info');
}

async function act(handler) {
  if (running) return;
  running = true;
  if (!offline) clearStatus('error', 'info');
  try { await handler(); }
  catch (error) {
    // 409 = the screen moved on (stale card, not at review, already bought): quietly show the real state.
    if (error.status === 409) await resync();
    else if (error.offline) setStatus(error.message, 'offline');
    else setStatus(error.message, 'error');
  }
  finally { running = false; }
}

function updateMute(value) {
  muted = value;
  const badge = byId('mute');
  if (badge?.lastChild) badge.lastChild.textContent = muted ? ' Unmute' : ' Mute';
  badge?.setAttribute('aria-pressed', String(muted));
}

function toggleMute() {
  if (!voiceActive || !voice?.toggleMute) return;
  const result = voice.toggleMute();
  updateMute(typeof result === 'boolean' ? result : !muted);
}

async function notify(message) {
  if (voiceActive) await voice?.notify?.(message);
}

async function pick(step, value, label) {
  if (offline) return setFixture(Math.min(fixtureIndex + 1, lastFixture));
  const next = await request('pick', { step, value });
  render(next);
  if (step === 'reorder') {
    const done = value ? 'Reorder placed.' : 'Reorder cancelled.';
    await notify(`(Grandma tapped ${label} on the reorder. ${done} Now go back to Daniel's present: next step is ${next.step}.)`);
  } else {
    await notify(`(Grandma tapped: ${label})`);
  }
}

async function buy() {
  if (offline) return setFixture(lastFixture);
  const next = await request('buy', {});
  render(next);
  await notify(next.order?.arrives ? `(Order placed. Arrives ${next.order.arrives}.)` : '(Order placed.)');
}

async function toggleVoice() {
  if (offline) {
    voiceActive = !voiceActive;
    render({ ...state, agent: { status: voiceActive ? 'listening' : 'idle', activity: null } });
    return;
  }
  if (voiceActive) stopVoice();
  else {
    voiceRetries = 0;
    await startVoice();
  }
}

// ---- Voice lifecycle: start (optionally with typed text queued), retry on connect failure, stop.
const MIC_TEXT = 'Momo can’t hear you — check the mic';
let voiceRetries = 0;
let voiceRetryTimer;

async function loadVoice() {
  if (!voice) {
    try { voice = await import('./agent.js'); }
    catch {
      throw Object.assign(new Error(eventsDown ? OFFLINE_TEXT : 'Voice is unavailable — type below instead'), { offline: eventsDown });
    }
  }
  return voice;
}

async function startVoice(texts = []) {
  clearTimeout(voiceRetryTimer);
  await loadVoice();
  voiceActive = true;
  clearStatus('voice');
  voice.startAgent({ onFail: voiceFailed, onWarn: voiceWarned, onReady: voiceReady });
  for (const text of texts) voice.sendText(text);
  render(state);
}

function stopVoice() {
  clearTimeout(voiceRetryTimer);
  voiceRetries = 0;
  voice?.stopAgent?.();
  voiceActive = false;
  clearStatus('voice');
  render(state);
}

function voiceReady() {
  voiceRetries = 0;
  if (status.textContent !== MIC_TEXT) clearStatus('voice');
}

function voiceWarned(kind) {
  if (kind === 'mic') setStatus(MIC_TEXT, 'voice');
}

function voiceFailed(error) {
  voiceActive = false;
  render(state);
  if (voiceRetries < 2) {
    voiceRetries += 1;
    setStatus('Can’t reach Momo — retrying', 'voice');
    const pending = error.pending ?? [];
    voiceRetryTimer = setTimeout(() => {
      if (!voiceActive) startVoice(pending).catch(failure => setStatus(failure.message, 'voice'));
    }, voiceRetries * 2500);
  } else {
    voiceRetries = 0;
    setStatus('Can’t reach Momo — tap the circle to try again', 'voice');
  }
}

// Typed fallback: /api/say broadcasts `inject`. If Momo is on, hand it over; if not, this page
// starts Momo with the text queued (no mic needed). Only one tab starts, and only when no voice runs anywhere.
let pendingSay = null;
function onInject(text) {
  if (offline || typeof text !== 'string' || !text.trim()) return;
  if (voice?.isActive?.()) return voice.sendText(text);
  const mine = pendingSay === text;
  if (mine) pendingSay = null;
  const start = () => {
    if (voice?.isActive?.()) return;
    voiceRetries = 0;
    startVoice([text]).catch(error => setStatus(error.message, 'voice'));
  };
  if (state.agent.status === 'idle') {
    if (mine || document.hasFocus()) start();
  } else if (mine) {
    // Another tab says it's talking; if it doesn't pick this up, start here.
    setTimeout(() => {
      if (!state.transcript.some(entry => entry.role === 'nenek' && entry.text === text)) start();
    }, 2500);
  }
}

buildShop(byId('busy'));
byId('mode').addEventListener('click', () => act(async () => {
  if (offline) setFixture(-1);
  else render(await request('mode', { mode: 'simple' }));
  const focused = document.activeElement;
  if (!focused || focused === document.body || focused === byId('mode')) orb.focus({ preventScroll: true });
}));
let orbToggledAt = 0;
orb.addEventListener('click', () => {
  if (performance.now() - orbToggledAt < 250) return; // double-tap would start then stop
  orbToggledAt = performance.now();
  act(toggleVoice);
});
async function startOver() {
  pendingSay = null;
  clearLock();
  phone.dataset.lock = 'false';
  const sayInput = byId('say')?.elements?.text;
  if (sayInput) sayInput.value = '';
  if (offline) {
    voiceActive = false;
    return setFixture(-1, 'busy');
  }
  stopVoice();
  updateMute(false);
  clearStatus();
  render(await request('reset', {}));
}
byId('reset').addEventListener('click', () => act(startOver));

// Settings sheet (inside the phone): gear in Simple mode, "Me" tab in the busy shop.
let settingsOpener = null;
let momoMuted = false;
function openSettings(open) {
  if (open === !settings.hidden) return;
  settings.hidden = !open;
  if (open) {
    settingsOpener = document.activeElement;
    renderSettings();
    byId('start-over').focus({ preventScroll: true });
  } else if (settingsOpener?.isConnected && !settingsOpener.closest('[inert]')) {
    settingsOpener.focus({ preventScroll: true });
  }
}
function renderSettings() {
  for (const option of settings.querySelectorAll('[data-set-mode]')) {
    option.setAttribute('aria-checked', String(option.dataset.setMode === state.mode));
  }
  byId('mute-momo').setAttribute('aria-checked', String(momoMuted));
}
// Mute Momo silences her voice output (the agent's <audio>), now and for any later session.
function applyMomoMute() { for (const audio of document.querySelectorAll('audio')) audio.muted = momoMuted; }
new MutationObserver(applyMomoMute).observe(document.body, { childList: true });
phone.addEventListener('click', event => {
  if (event.target.closest('[data-open-settings]')) openSettings(true);
  else if (event.target.closest('[data-close-settings]')) openSettings(false);
});
byId('start-over').addEventListener('click', () => act(async () => {
  await startOver();
  openSettings(false);
}));
for (const option of settings.querySelectorAll('[data-set-mode]')) {
  option.addEventListener('click', () => act(async () => {
    const mode = option.dataset.setMode;
    if (mode !== state.mode) {
      if (mode === 'busy' && (voiceActive || voice?.isActive?.())) stopVoice();
      if (offline) setFixture(-1, mode);
      else render(await request('mode', { mode }));
    }
    openSettings(false);
  }));
}
byId('mute-momo').addEventListener('click', () => {
  momoMuted = !momoMuted;
  applyMomoMute();
  renderSettings();
});
byId('say').addEventListener('submit', event => {
  event.preventDefault();
  const input = event.currentTarget.elements.text;
  const message = input.value.trim();
  if (!message) return;
  act(async () => {
    if (offline) setFixture(Math.min(lastFixture, fixtureIndex + 1));
    else {
      pendingSay = message;
      await request('say', { text: message });
    }
    if (input.value.trim() === message) input.value = '';
  });
});
// Typed fallback stays out of the way: a small keyboard button (or "/") opens it; Escape or leaving it empty closes it.
const sayForm = byId('say');
const sayToggle = byId('say-toggle');
function openSay(open) {
  sayForm.hidden = !open;
  sayToggle.setAttribute('aria-expanded', String(open));
  sayToggle.classList.toggle('on', open);
  if (open) sayForm.elements.text.focus();
}
sayToggle.addEventListener('click', () => openSay(sayForm.hidden));
sayForm.elements.text.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.stopPropagation(); openSay(false); sayToggle.focus(); }
});
sayForm.addEventListener('focusout', () => setTimeout(() => {
  if (!sayForm.contains(document.activeElement) && !sayForm.elements.text.value.trim()) openSay(false);
}, 150));
const muteBadge = byId('mute');
if (muteBadge) {
  muteBadge.setAttribute('role', 'button');
  muteBadge.tabIndex = 0;
  muteBadge.setAttribute('aria-pressed', 'false');
  muteBadge.addEventListener('click', toggleMute);
  muteBadge.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleMute(); }
  });
}
document.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') {
    if (event.target.closest?.('#say')) return;
    if (!settings.hidden) return openSettings(false);
    if (voiceActive || voice?.isActive?.()) stopVoice();
    return;
  }
  if (event.target.closest?.('input, textarea, [contenteditable]')) return;
  const key = event.key.toLowerCase();
  if (key === 'd' && offline) setFixture(fixtureIndex === lastFixture ? -1 : fixtureIndex + 1);
  if (key === 'm') toggleMute();
  if (event.key === '/') { event.preventDefault(); openSay(true); }
});

// Keep keyboard focus sensible when a card swaps under it: land on the card, so Tab reaches its buttons.
card.tabIndex = -1;
new MutationObserver(() => {
  const focused = document.activeElement;
  if (!card.hidden && (!focused || focused === document.body || !focused.isConnected)) card.focus({ preventScroll: true });
}).observe(card, { childList: true });

// Live sync: SSE with backoff reconnect; re-fetch state after an outage (server may have restarted).
let events;
let eventsRetry = 0;
let eventsDown = false;
function connectEvents() {
  events?.close();
  const source = events = new EventSource('/api/events');
  source.addEventListener('open', () => {
    eventsRetry = 0;
    if (eventsDown) {
      eventsDown = false;
      resync();
    }
    clearStatus('offline');
  });
  source.addEventListener('state', event => render(JSON.parse(event.data)));
  source.addEventListener('inject', event => {
    try { onInject(JSON.parse(event.data).text); } catch (error) { console.error(error); }
  });
  source.addEventListener('error', () => {
    if (source !== events) return;
    source.close();
    eventsDown = true;
    setStatus(OFFLINE_TEXT, 'offline');
    setTimeout(connectEvents, Math.min(8000, 500 * 2 ** eventsRetry++));
  });
}

render(state);
if (!offline) {
  try {
    const initial = await fetch('/api/state');
    if (!initial.ok) throw new Error('No session');
    render(await initial.json());
    connectEvents();
  } catch {
    offline = true;
  }
}
if (offline) setFixture(-1, 'busy');
