import assert from 'node:assert/strict';

const base = process.env.CLEARCART_URL ?? `http://localhost:${process.env.PORT ?? 5180}`;

async function request(path, data, status = 200) {
  const response = await fetch(base + '/api/' + path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  assert.equal(response.status, status, path);
  return status === 204 ? undefined : response.json();
}

async function tool(name, args, step, ok = true) {
  const { output } = await request('tool', { name, args });
  const result = JSON.parse(output);
  assert.equal(result.ok, ok, name);
  assert.equal(result.next_step, step, name);
  assert.match(result.next_hint, /^[^\r\n]+$/, name);
  assert.equal((await request('state')).step, step, name);
  return result;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const buyGuard = Number(process.env.BUY_GUARD_MS ?? 600) + 80;
async function rejected(path, data, code) {
  const response = await fetch(base + '/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  assert.equal(response.status, 409, `${path} should be 409 (${code})`);
  assert.equal((await response.json()).code, code, path);
}

const reset = await request('reset', {});
assert.equal(reset.step, 'product');
assert.equal(reset.mode, 'busy');
assert.equal(reset.order, null);
assert.deepEqual(reset.facts, []);
assert.equal(reset.lock_nudge, null);
assert.deepEqual(reset.session, { started_at: null, ended_at: null, elapsed_ms: 0, decisions: 0, taps: 0 });
const simple = await request('mode', { mode: 'simple' });
assert.equal(simple.mode, 'simple');
assert.ok(simple.session.started_at > 0, 'counter starts on Simple mode');
await rejected('buy', {}, 'not_at_review');
await tool('show_review', {}, 'product', false);
await tool('set_checkout', { field: 'delivery', value: 'standard' }, 'product');
await tool('set_checkout', { field: 'product', value: 'hp-express' }, 'address');
await tool('show_options', { step: 'address' }, 'address');
assert.equal((await request('state')).card.options.find(option => option.id === 'daniel').sub, '8-3 Residensi Bangsar, Kuala Lumpur');
await request('reset', {});
await request('mode', { mode: 'simple' });

const search = await tool('search_products', { query: 'wizard boy with glasses Lego', age: 10, max_price: 200 }, 'product');
assert.deepEqual(new Set(search.products.map(product => product.id)), new Set(['hp-express', 'hp-greathall', 'hp-hedwig']));
const { product: castle } = await tool('get_product', { id: 'hp-castle' }, 'product');
assert.equal(castle.price, 1899);
assert.equal(castle.age, '18+');
assert.equal(castle.pieces, 6020);
assert.deepEqual((await request('state')).facts.at(-1), { kind: 'product', text: "Hogwarts Castle Collector's Edition: RM1,899 · ages 18+", source: 'code' });
await tool('show_options', { step: 'product', product_ids: ['hp-express', 'hp-greathall', 'hp-hedwig'] }, 'product');
assert.equal((await request('state')).card.options.length, 3);
await tool('set_checkout', { field: 'product', value: 'hp-express' }, 'address');
assert.equal((await request('state')).card, null);
await tool('set_checkout', { field: 'address', value: 'daniel' }, 'delivery');
assert.equal((await request('state')).card, null);

const { options } = await tool('show_options', { step: 'delivery' }, 'delivery');
assert.equal(options.find(option => option.id === 'economy').tag, 'May miss Christmas');
assert.equal(options.find(option => option.id === 'standard').sub, 'Arrives 11–13 Dec');
const deliveryCard = (await request('state')).card;
assert.equal((await request('state')).facts.find(fact => fact.kind === 'delivery-risk').text, 'Free delivery arrives 23–28 Dec, may miss Christmas');
const { matches } = await tool('find_past_order', { query: 'milo' }, 'delivery');
assert.equal(matches[0].id, 'milo');
assert.equal(matches[0].last_date, '2026-11-12');
const proposed = await tool('propose_reorder', { past_order_id: 'milo' }, 'delivery');
assert.equal(proposed.resume_step, 'delivery');
assert.match(proposed.resume_hint, /delivery/i);
const paused = await request('state');
assert.equal(paused.paused_step, 'delivery');
assert.equal(paused.card.step, 'reorder');
assert.equal(paused.card.question, 'Reorder Milo 1.5kg? RM38.90');
assert.equal(paused.side_orders.length, 0);
await tool('set_checkout', { field: 'delivery', value: 'standard' }, 'delivery', false);
const resumed = await request('pick', { step: 'reorder', value: true });
assert.equal(resumed.step, 'delivery');
assert.equal(resumed.paused_step, null);
assert.deepEqual(resumed.card, deliveryCard);
assert.equal(resumed.side_orders.length, 1);
assert.equal(resumed.side_orders[0].total, 38.90);
assert.equal(resumed.side_orders[0].arrives, '8 Dec');
assert.equal(resumed.reorder_result.resume_hint, proposed.resume_hint);
assert.equal(resumed.reorder_result.resume_step, proposed.resume_step);
await request('pick', { step: 'reorder', value: true }, 409);
await tool('propose_reorder', { past_order_id: 'rice' }, 'delivery');
const cancelled = await request('pick', { step: 'reorder', value: false });
assert.deepEqual(cancelled.card, deliveryCard);
assert.deepEqual(cancelled.side_orders, resumed.side_orders);
assert.equal(cancelled.reorder_result.order, null);
await tool('set_checkout', { field: 'delivery', value: 'standard' }, 'gift');
assert.equal((await request('state')).facts.at(-1).text, 'Standard arrives 11–13 Dec, before 24 Dec');
await tool('ask_yes_no', { step: 'gift', question: 'Would you like it wrapped?' }, 'gift');
await tool('set_checkout', { field: 'gift_wrap', value: true }, 'gift');
const beforeRevision = (await request('state')).checkout;
await tool('show_options', { step: 'product', product_ids: ['hp-express', 'hp-hedwig'] }, 'gift');
const updated = await request('pick', { step: 'product', value: 'hp-hedwig' });
assert.equal(updated.step, 'gift');
assert.equal(updated.checkout.product, 'hp-hedwig');
assert.equal(updated.checkout.total, beforeRevision.total - 20);
for (const field of ['address', 'delivery', 'gift_wrap']) assert.equal(updated.checkout[field], beforeRevision[field]);
assert.equal(updated.reorder_result, undefined);
// Facts follow the confirmed checkout: once a set is chosen, a lookup of another set doesn't replace the product fact.
await tool('get_product', { id: 'hp-castle' }, 'gift');
assert.equal((await request('state')).facts.find(fact => fact.kind === 'product').text, 'Hedwig the Owl: RM159 · ages 10+');
// Counter = confirmed rail steps (product, address, delivery so far) + side errands (Milo).
assert.equal((await request('state')).session.decisions, 4, 'three rail steps + one errand');
await tool('set_checkout', { field: 'gift_message', value: 'Merry Christmas, Daniel! Love, Grandma' }, 'usual');
const { question } = await tool('ask_yes_no', { step: 'usual', question: 'The usual?' }, 'usual');
assert.equal(question, 'The usual? 1 set · ShopeePay · RM19.90 off');
await request('buy', {}, 409);
const { summary } = await tool('set_checkout', { field: 'usual', value: true }, 'review');
assert.deepEqual(summary.voucher, ['shop15', 'freeship']);
assert.equal(summary.address, 'daniel');
assert.equal(summary.shipping, 4.90);
assert.equal(summary.discount, 19.90);
assert.equal(summary.payment, 'shopeepay');
assert.equal(summary.total, 149);
const review = await tool('show_review', {}, 'review');
assert.equal(review.total, 149);
assert.ok(review.lines.some(line => line.value === summary.gift_message));
const ready = await request('state');
assert.equal(ready.card.type, 'review');
assert.equal(ready.order, null);
assert.ok(ready.steps.every(step => step.done === (step.key !== 'review')), 'review stays active until Buy');
assert.equal(ready.steps.find(step => step.key === 'review').value, 'RM149');
assert.ok(ready.facts.length <= 4 && ready.facts.every(fact => fact.source === 'code'));
assert.deepEqual(ready.facts.slice(-3).map(fact => fact.text), ['Hedwig the Owl: RM159 · ages 10+', 'Best vouchers: RM19.90 off', 'Total RM149 after RM19.90 off']);
// "Just buy it" by voice: code nudges the Buy button, nothing is bought, review stays put.
const nudged = await tool('nudge_buy', {}, 'review');
assert.equal(nudged.buy_button_on_screen, true);
const afterNudge = await request('state');
assert.ok(afterNudge.lock_nudge > 0);
assert.equal(afterNudge.order, null);
assert.deepEqual(afterNudge.card, ready.card);
assert.equal(afterNudge.steps.find(step => step.key === 'review').done, false);
await tool('buy', {}, 'review', false);
// A tap that lands the instant the review card appears is not a deliberate Buy.
await rejected('buy', {}, 'too_soon');
await pause(buyGuard);
// Reorder during review: review comes back intact, and the Buy guard restarts (double-tap on Yes can't buy).
await tool('propose_reorder', { past_order_id: 'milo' }, 'review');
await rejected('buy', {}, 'not_at_review');
const restored = await request('pick', { step: 'reorder', value: true });
assert.deepEqual(restored.card, ready.card);
await rejected('buy', {}, 'too_soon');
await pause(buyGuard);
// Changing the product after review needs a fresh review before Buy.
await tool('show_options', { step: 'product', product_ids: ['hp-express', 'hp-hedwig'] }, 'review');
const changed = await request('pick', { step: 'product', value: 'hp-express' });
assert.equal(changed.step, 'review');
assert.equal(changed.card, null);
assert.equal(changed.steps.find(step => step.key === 'review').done, false);
await rejected('buy', {}, 'not_at_review');
await tool('show_options', { step: 'product', product_ids: ['hp-express', 'hp-hedwig'] }, 'review');
await request('pick', { step: 'product', value: 'hp-hedwig' });
await tool('show_review', {}, 'review');
await pause(buyGuard);
const [done, duplicate] = await Promise.all([request('buy', {}), fetch(base + '/api/buy', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
})]);
assert.equal(duplicate.status, 409, 'simultaneous duplicate buy');
assert.equal(done.step, 'done');
assert.deepEqual(done.card, { type: 'done', message: 'Arrives 11–13 Dec in KL, wrapped, with your card.' });
assert.equal(done.order.arrives, '11–13 Dec');
assert.equal(done.order.total, 149);
assert.ok(done.steps.find(step => step.key === 'review').done);
await rejected('buy', {}, 'already_ordered');
assert.equal(done.side_orders.length, 2);
assert.equal((await request('state')).order.id, done.order.id);
assert.equal(done.session.taps, 7, 'reorder yes/no, product picks and Buy count as taps');
assert.equal(done.session.decisions, 7, 'five rail decisions (product, address, delivery, gift, usual) + two side errands');
assert.equal(done.lock_nudge, null, 'Buy clears the lock nudge');
assert.equal(done.facts.find(fact => fact.kind === 'product').text, 'Hedwig the Owl: RM159 · ages 10+');
assert.ok(done.session.ended_at >= done.session.started_at);
assert.equal(done.facts.at(-1).text, "Paid RM149 on Grandma's tap");
await pause(30);
assert.equal((await request('state')).session.elapsed_ms, done.session.elapsed_ms, 'counter freezes at Done');

const abort = new AbortController();
const stream = await fetch(base + '/api/events', { signal: abort.signal });
assert.equal(stream.status, 200);
const events = stream.body.pipeThrough(new TextDecoderStream()).getReader();
try {
  assert.match((await events.read()).value, /event: state/);
  await request('say', { text: 'Thank you, Momo' }, 204);
  assert.match((await events.read()).value, /event: inject\ndata: {"text":"Thank you, Momo"}/);
  await tool('get_product', { id: 'hp-castle' }, 'done');
  assert.match((await events.read()).value, /Reading the Hogwarts Castle/);
  assert.equal((await request('state')).facts.find(fact => fact.kind === 'product').text, 'Hedwig the Owl: RM159 · ages 10+', 'get_product after Buy keeps the paid product');
  await new Promise(resolve => setTimeout(resolve, 1300));
  assert.equal((await request('state')).agent.activity, null);
} finally {
  abort.abort();
}
// Lock nudge is cleared by Reset; typed line in Busy mode switches to Simple; labels stay ≤ 8 words.
await tool('nudge_buy', {}, 'done', false);
await request('reset', {});
await request('mode', { mode: 'simple' });
await tool('nudge_buy', {}, 'product');
assert.ok((await request('state')).lock_nudge > 0);
const cleared = await request('reset', {});
assert.equal(cleared.lock_nudge, null);
assert.deepEqual(cleared.facts, []);
await request('say', { text: 'Hello Momo' }, 204);
const typed = await request('state');
assert.equal(typed.mode, 'simple', 'typed line in Busy switches to Simple');
assert.ok(typed.session.started_at > 0);
const { activityLabel } = await import('../lib/labels.js');
for (const [name, args] of [['search_products', { query: 'wizard boy with glasses Lego Harry Potter', age: 10 }], ['get_product', { id: 'hp-castle' }],
  ['propose_reorder', { past_order_id: 'milo' }], ['show_options', { step: 'delivery' }]]) {
  assert.ok(activityLabel(name, args).split(/\s+/).length <= 8, activityLabel(name, args));
}
await request('reset', {});
console.log('Clearcart smoke passed. Order RM149, arriving 11–13 Dec.');
