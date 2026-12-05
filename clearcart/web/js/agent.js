const callsUrl = 'https://api.openai.com/v1/realtime/calls';
let current;
let statusPosts = Promise.resolve();

function logError(error) {
  console.error('[Momo]', error);
}

async function post(path, body, signal) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`${path} HTTP ${response.status}`);
  return response;
}

function setStatus(session, status) {
  if (session.status === status) return;
  session.status = status;
  // Preserve ordering even across Stop and an immediate restart.
  statusPosts = statusPosts.then(() => post('/api/agent', { status })).catch(logError);
}

function caption(session, role, text) {
  if (text?.trim()) {
    post('/api/caption', { role, text }, session.abort.signal).catch(error => {
      if (!session.abort.signal.aborted) logError(error);
    });
  }
}

function send(session, event) {
  if (current === session && session.channel?.readyState === 'open') {
    session.channel.send(JSON.stringify(event));
  }
}

function createResponse(session) {
  session.responding = true;
  setStatus(session, 'thinking');
  send(session, { type: 'response.create' });
}

function flushText(session) {
  if (session.channel?.readyState !== 'open' || session.responding || session.processingTools || session.speaking) return;
  const message = session.messages.shift();
  if (!message) return;
  if (message.transcribe) caption(session, 'nenek', message.text);
  send(session, {
    type: 'conversation.item.create',
    item: {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: message.text }],
    },
  });
  createResponse(session);
}

function listenOrContinue(session) {
  if (!session.responding && !session.processingTools && !session.speaking) {
    setStatus(session, 'listening');
    flushText(session);
  }
}

async function runTool(session, { name, arguments: argumentText }) {
  try {
    const args = JSON.parse(argumentText || '{}');
    const response = await post('/api/tool', { name, args }, session.abort.signal);
    const { output } = await response.json();
    if (typeof output !== 'string') throw new Error('Missing tool output');
    return output;
  } catch (error) {
    if (current === session) logError(error);
    return JSON.stringify({ ok: false, reason: 'The tool request failed.' });
  }
}

async function finishResponse(session, response) {
  session.responding = false;
  const pending = session.callsByResponse.get(response.id);
  session.callsByResponse.delete(response.id);
  const calls = new Map();
  if (response.status === 'completed') {
    for (const call of pending?.values() ?? []) calls.set(call.call_id, call);
    for (const item of response.output ?? []) {
      if (item.type !== 'function_call') continue;
      calls.delete(item.call_id);
      if (item.status !== 'incomplete') calls.set(item.call_id, item);
    }
  }
  if (response.status === 'failed') {
    logError(response.status_details?.error?.message ?? 'Realtime response failed');
  }

  const unanswered = [...calls.values()].filter(call => !session.answeredCalls.has(call.call_id));
  if (!unanswered.length) {
    listenOrContinue(session);
    return;
  }
  session.processingTools = true;
  setStatus(session, 'thinking');
  for (const call of unanswered) {
    session.answeredCalls.add(call.call_id);
    const output = await runTool(session, call);
    if (current !== session) return;
    send(session, {
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: call.call_id, output },
    });
  }
  session.processingTools = false;
  if (!session.responding) createResponse(session);
}

async function handleEvent(session, event) {
  switch (event.type) {
    case 'input_audio_buffer.speech_started':
      if (session.speaking) send(session, { type: 'output_audio_buffer.clear' });
      session.speaking = false;
      setStatus(session, 'listening');
      break;
    case 'response.created':
      session.responding = true;
      if (!session.speaking) setStatus(session, 'thinking');
      break;
    case 'output_audio_buffer.started':
      session.speaking = true;
      setStatus(session, 'speaking');
      break;
    case 'output_audio_buffer.stopped':
    case 'output_audio_buffer.cleared':
      session.speaking = false;
      listenOrContinue(session);
      break;
    case 'conversation.item.input_audio_transcription.completed':
      caption(session, 'nenek', event.transcript);
      break;
    case 'response.output_audio_transcript.done':
    case 'response.audio_transcript.done':
      caption(session, 'momo', event.transcript);
      break;
    case 'response.function_call_arguments.done': {
      const calls = session.callsByResponse.get(event.response_id) ?? new Map();
      calls.set(event.call_id, event);
      session.callsByResponse.set(event.response_id, calls);
      break;
    }
    case 'response.done':
      await finishResponse(session, event.response);
      break;
    case 'conversation.item.input_audio_transcription.failed':
    case 'error':
      logError(event.error?.message ?? event.type);
      if (event.type === 'error' && event.error?.code !== 'conversation_already_has_active_response') {
        session.responding = false;
        listenOrContinue(session);
      }
      break;
  }
}

// kind: 'network' (couldn't connect), 'dropped' (lost an open session).
function fail(session, error) {
  if (current !== session) return;
  logError(error);
  const failure = error instanceof Error ? error : new Error(String(error));
  failure.kind ??= session.opened ? 'dropped' : 'network';
  failure.pending = session.messages.filter(message => message.transcribe).map(message => message.text);
  stopAgent();
  try { session.onFail?.(failure); } catch (callbackError) { logError(callbackError); }
}

async function connect(session) {
  const { signal } = session.abort;
  try {
    // No mic (denied, missing, or a stuck permission prompt) -> connect anyway so typed input still works.
    const mic = await Promise.race([
      navigator.mediaDevices?.getUserMedia?.({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      }) ?? Promise.resolve(null),
      new Promise(resolve => setTimeout(() => resolve(null), 6000)),
    ]).catch(() => null);
    if (!mic) {
      console.warn('[Momo] No microphone; typed input only');
      if (!signal.aborted) session.onWarn?.('mic');
    }
    if (signal.aborted) {
      mic?.getTracks().forEach(track => track.stop());
      return;
    }
    session.mic = mic;
    const token = await fetch('/api/token', { cache: 'no-store', signal });
    if (!token.ok) throw new Error(`/api/token HTTP ${token.status}`);
    const { value } = await token.json();
    if (signal.aborted) return;
    if (!value) throw new Error('Missing ephemeral key');

    const peer = session.peer = new RTCPeerConnection();
    const audio = session.audio = document.createElement('audio');
    audio.autoplay = true;
    audio.hidden = true;
    document.body.append(audio);
    peer.ontrack = event => {
      if (signal.aborted) return;
      audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      audio.play().catch(error => {
        if (!signal.aborted) logError(error);
      });
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed') fail(session, 'WebRTC connection failed');
    };
    if (mic) {
      for (const track of mic.getAudioTracks()) {
        track.enabled = !session.muted;
        peer.addTrack(track, mic);
      }
    } else {
      peer.addTransceiver('audio', { direction: 'recvonly' });
    }

    const channel = session.channel = peer.createDataChannel('oai-events');
    channel.onmessage = event => {
      if (signal.aborted) return;
      try {
        handleEvent(session, JSON.parse(event.data)).catch(logError);
      } catch (error) {
        logError(error);
      }
    };
    channel.onclose = () => fail(session, 'Realtime data channel closed');
    channel.onerror = () => fail(session, 'Realtime data channel failed');
    channel.onopen = () => {
      if (signal.aborted) return;
      clearTimeout(session.connectTimeout);
      session.opened = true;
      session.onReady?.();
      setStatus(session, 'listening');
      if (session.messages.length) flushText(session);
      else createResponse(session);
    };

    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    const answer = await fetch(callsUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${value}`, 'Content-Type': 'application/sdp' },
      body: offer.sdp,
      signal,
    });
    if (!answer.ok) throw new Error(`Realtime SDP exchange HTTP ${answer.status}`);
    const sdp = await answer.text();
    if (!signal.aborted) await peer.setRemoteDescription({ type: 'answer', sdp });
  } catch (error) {
    fail(session, error);
  }
}

// Typed text reaches Momo through sendText(); the page owns the single inject subscription.
export function startAgent({ onFail, onWarn, onReady } = {}) {
  if (current) return current.connection;
  const session = current = {
    onFail, onWarn, onReady,
    opened: false,
    abort: new AbortController(),
    messages: [],
    callsByResponse: new Map(),
    answeredCalls: new Set(),
    muted: false,
    responding: false,
    processingTools: false,
    speaking: false,
  };
  setStatus(session, 'connecting');
  session.connectTimeout = setTimeout(() => fail(session, 'Voice connection timed out'), 30_000);
  session.connection = connect(session);
  return session.connection;
}

export function stopAgent() {
  const session = current;
  if (!session) return;
  current = undefined;
  session.abort.abort();
  clearTimeout(session.connectTimeout);
  session.channel?.close();
  session.peer?.close();
  session.mic?.getTracks().forEach(track => track.stop());
  if (session.audio) {
    session.audio.srcObject = null;
    session.audio.remove();
  }
  setStatus(session, 'idle');
}

export const isActive = () => Boolean(current);

export function toggleMute() {
  if (!current) return false;
  current.muted = !current.muted;
  current.mic?.getAudioTracks().forEach(track => { track.enabled = !current.muted; });
  return current.muted;
}

function queueText(text, transcribe) {
  if (!current || typeof text !== 'string' || !text.trim()) return;
  current.messages.push({ text, transcribe });
  flushText(current);
}

export function sendText(text) {
  queueText(text, true);
}

export async function notify(text) {
  const session = current;
  if (session && /^\(Grandma tapped (Yes|No) on the reorder\./i.test(text)) {
    try {
      const response = await fetch('/api/state', { cache: 'no-store', signal: session.abort.signal });
      const { reorder_result: result } = await response.json();
      if (result) {
        const outcome = result.order
          ? `Reorder placed: ${result.order.title}. Arrives ${result.order.arrives}.`
          : 'Reorder cancelled.';
        text = `(${outcome} resume_step: ${result.resume_step}. resume_hint: ${result.resume_hint})`;
      }
    } catch (error) {
      if (!session.abort.signal.aborted) logError(error);
    }
  }
  if (current === session) queueText(text, false);
}
