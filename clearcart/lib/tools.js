import { addFact, deliveries, deliveryFact, productFact, reorderDetails, review, ringgit, setCheckout, usualQuestion, user, voucherFact } from './checkout.js';
import { getProduct, searchProducts } from './catalog.js';

const string = { type: 'string' };
const fields = ['product', 'address', 'delivery', 'gift_wrap', 'gift_message', 'usual', 'qty', 'payment'];
const optionSteps = ['product', 'address', 'delivery', 'payment'];

function define(name, description, properties, required = []) {
  return { type: 'function', name, description,
    parameters: { type: 'object', properties, required, additionalProperties: false } };
}

export const realtimeTools = [
  define('search_products', 'Find suitable brick sets after Grandma gives the age and rough budget. The budget is a preference.', {
    query: string, age: { type: 'integer' }, max_price: { type: 'number' },
  }, ['query']),
  define('find_past_order', 'Look up matching items Grandma bought before.', { query: string }, ['query']),
  define('propose_reorder', 'Show a tap-only confirmation for a past item, then resume the gift checkout.', {
    past_order_id: string, qty: { type: 'integer', minimum: 1, maximum: 99 },
  }, ['past_order_id']),
  define('get_product', 'Read details for a single set, including age and contents.', { id: string }, ['id']),
  define('show_options', 'Show a pick card when Grandma has not chosen. Pass 2–3 product IDs for product.', {
    step: { type: 'string', enum: optionSteps }, product_ids: { type: 'array', items: string },
  }, ['step']),
  define('ask_yes_no', 'Show a short yes/no question. For the usual step, the server supplies the wording.', {
    question: string, step: { type: 'string', enum: ['gift', 'usual'] },
  }, ['question']),
  define('set_checkout', 'Save a clear choice without asking again. Saved addresses: home (Ipoh) and daniel (Kuala Lumpur). Use an empty gift_message if Grandma declines the card.', {
    field: { type: 'string', enum: fields },
    value: { anyOf: [string, { type: 'boolean' }, { type: 'integer' }] },
  }, ['field', 'value']),
  define('show_review', 'Show the final order and the button Grandma taps to buy.', {}),
  define('nudge_buy', 'Grandma asked you by voice to buy or pay. Code reminds her that only her own tap on the Buy button can pay. Then say: Tap the big button when you\'re ready.', {}),
];

const optionTitles = { product: 'Which set?', address: 'Where should it go?', delivery: 'When should it arrive?', payment: 'How will you pay?' };
const yesNoSteps = new WeakMap();
const pendingReorders = new WeakMap();

function findPastOrders(query) {
  const words = typeof query === 'string' ? query.toLowerCase().match(/[a-z0-9]+/g) ?? [] : [];
  return user.past_orders
    .map(({ id, title, price, last_date }) => ({
      match: { id, title, price, last_date },
      score: words.filter(word => title.toLowerCase().includes(word)).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ match }) => match);
}

function proposeReorder(state, { past_order_id, qty = 1 }) {
  const item = user.past_orders.find(order => order.id === past_order_id);
  if (!item) return { ok: false, reason: 'Choose an item from past orders.' };
  if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { ok: false, reason: 'Choose a quantity from 1 to 99.' };
  const { sub, ...order } = reorderDetails(item, qty);
  pendingReorders.set(state, { card: state.card, order, resume_hint: nextHint(state) });
  state.paused_step = state.step;
  const label = qty === 1 ? item.label : `${qty} × ${item.label}`;
  const question = `Reorder ${label}? ${ringgit(order.total)}`;
  state.card = { type: 'yesno', step: 'reorder', question, sub };
  return { ok: true, question, sub, total: order.total };
}

function showOptions(state, { step, product_ids }) {
  if (!optionSteps.includes(step)) return { ok: false, reason: 'Choose a supported option step.' };
  if (step !== 'product' && state.step !== (step === 'payment' ? 'usual' : step)) return { ok: false, reason: 'Show options for the current checkout step.' };
  const sources = { address: user.addresses, delivery: deliveries, payment: user.payments };
  let options;
  if (step === 'product') {
    const products = Array.isArray(product_ids) ? [...new Set(product_ids)].map(getProduct) : [];
    if (products.length < 2 || products.length > 3 || products.some(product => !product)) {
      return { ok: false, reason: 'Pass two or three distinct catalog IDs.' };
    }
    options = products.map(({ id, title, age, pieces, price, image }) => ({ id, label: title, sub: `Ages ${age} · ${pieces} pieces`, price, image }));
  } else {
    options = sources[step].map(({ id, label, sub, price, tag }) => ({ id, label, sub, price, tag }));
  }
  state.card = { type: 'pick', step, title: optionTitles[step], options };
  const risky = step === 'delivery' && deliveries.find(option => option.tag === 'May miss Christmas');
  if (risky) addFact(state, 'delivery-risk', deliveryFact(risky));
  return { ok: true, options };
}

function nextHint(state) {
  if (state.paused_step) return 'Ask Grandma to tap Yes to reorder or No to return.';
  if (state.card?.step === 'product') return 'Ask which set she wants, then save her choice or return to the current checkout step.';
  const hints = {
    product: state.card?.type === 'pick' ? 'Ask Grandma which set she wants, then save the confirmed product.' : 'Ask for missing age or budget before searching, then show suitable sets if Grandma has not chosen.',
    address: 'Save a clear address choice directly (daniel for Daniel in KL, home for home in Ipoh). Otherwise show address options and ask.',
    delivery: 'Save a clear delivery choice directly. Otherwise show delivery options and explain the Christmas timing.',
    gift: state.checkout.gift_wrap === null ? 'Save her gift wrap choice or ask if undecided, then ask for her card message.' : 'Read her card message back and save it after confirmation, or save an empty message if she declines.',
    usual: 'Save usual=true if already confirmed. Otherwise show the usual checkout and ask.',
    review: state.card?.type === 'review' ? 'Read back the order and ask Grandma to tap the big button when she is ready.' : 'Call show_review, then read back the order and ask Grandma to tap the big button when she is ready.',
    done: 'Celebrate the placed order in one warm sentence mentioning Daniel.',
  };
  return hints[state.step];
}

function applyTool(state, name, args) {
  switch (name) {
    case 'search_products':
      if (typeof args.query !== 'string') return { ok: false, reason: 'Enter a product search.' };
      return { ok: true, products: searchProducts(args) };
    case 'find_past_order':
      return { ok: true, matches: findPastOrders(args.query) };
    case 'propose_reorder':
      return proposeReorder(state, args);
    case 'get_product': {
      const product = getProduct(args.id);
      // A lookup is only a fact while nothing is chosen; once she has confirmed a set, the fact stays on that set.
      if (product && !state.checkout.product) addFact(state, 'product', productFact(product));
      return product ? { ok: true, product } : { ok: false, reason: 'That product is unavailable.' };
    }
    case 'show_options':
      return showOptions(state, args);
    case 'ask_yes_no': {
      const step = args.step ?? state.step;
      if (step !== state.step || step === 'review' || step === 'done') return { ok: false, reason: 'Ask about the current choice.' };
      const question = step === 'usual' ? usualQuestion(state.checkout) : args.question?.trim?.();
      if (!question || (step !== 'usual' && question.split(/\s+/).length > 8)) {
        return { ok: false, reason: 'Ask a question in eight words or fewer.' };
      }
      state.card = { type: 'yesno', question };
      yesNoSteps.set(state.card, step);
      if (step === 'usual' && state.checkout.discount) addFact(state, 'voucher', voucherFact(state.checkout));
      return { ok: true, question };
    }
    case 'set_checkout': {
      const reason = setCheckout(state, args.field, args.value);
      return reason ? { ok: false, reason } : { ok: true, summary: { ...state.checkout } };
    }
    case 'nudge_buy':
      state.lock_nudge = Date.now();
      return { ok: true, say: 'Tap the big button when you\'re ready.', buy_button_on_screen: state.card?.type === 'review' };
    case 'show_review':
      if (state.step !== 'review') return { ok: false, reason: 'Finish checkout first.' };
      review(state);
      return { ok: true, ...state.card };
    default:
      return { ok: false, reason: 'Unknown tool.' };
  }
}

export function runTool(state, name, args) {
  const readOnly = ['search_products', 'get_product', 'find_past_order'].includes(name);
  const result = state.paused_step && !readOnly && name !== 'nudge_buy'
    ? { ok: false, reason: 'Finish the reorder choice first.' }
    : state.step === 'done' && !readOnly
      ? { ok: false, reason: 'That order has already been placed.' }
      : applyTool(state, name, args);
  const pending = pendingReorders.get(state);
  return { ...result, next_step: state.step, next_hint: nextHint(state),
    ...(pending && { resume_step: state.paused_step, resume_hint: pending.resume_hint }) };
}

export function pick(state, step, value) {
  const card = state.card;
  if (state.paused_step) {
    if (step !== 'reorder' || typeof value !== 'boolean') return 'Tap Yes or No on the reorder.';
    const pending = pendingReorders.get(state);
    const order = value ? { id: crypto.randomUUID(), ...pending.order } : null;
    if (order) state.side_orders.push(order);
    state.reorder_result = { order, resume_step: state.paused_step, resume_hint: pending.resume_hint };
    state.step = state.paused_step;
    state.paused_step = null;
    state.card = pending.card;
    pendingReorders.delete(state);
    return null;
  }
  if (card?.type === 'pick' && card.step === step && card.options.some(option => option.id === value)) {
    return setCheckout(state, step, value) ?? null;
  }
  if (card?.type === 'yesno' && yesNoSteps.get(card) === state.step && (step == null || step === state.step || step === 'yesno')) {
    const yes = value === true || value === 'yes';
    const no = value === false || value === 'no';
    if (yes || no) {
      if (state.step === 'usual' && yes) return setCheckout(state, 'usual', true) ?? null;
      if (state.step === 'gift' && state.checkout.gift_wrap === null) return setCheckout(state, 'gift_wrap', yes) ?? null;
      state.card = null;
      return null;
    }
  }
  return 'That choice is no longer on screen.';
}
