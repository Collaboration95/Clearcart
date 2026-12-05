import { readFileSync } from 'node:fs';
import { getProduct } from './catalog.js';

export const user = JSON.parse(readFileSync(new URL('../data/user.json', import.meta.url)));
const today = Date.UTC(2026, 11, 5);
const cutoff = Date.UTC(2026, 11, 24);
const day = 86_400_000;
const dateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const deliveries = [
  { id: 'economy', label: 'Economy', price: 0, from: 18, to: 23 },
  { id: 'standard', label: 'Standard', price: 4.90, from: 6, to: 8 },
  { id: 'express', label: 'Express', price: 12, from: 3, to: 3 },
].map(({ from, to, ...option }) => {
  const first = today + from * day;
  const last = today + to * day;
  const arrives = from === to ? dateLabel.format(last) : `${new Date(first).getUTCDate()}–${dateLabel.format(last)}`;
  const tag = last > cutoff ? 'May miss Christmas' : from === to ? `Arrives ${arrives}` : 'Arrives before Christmas';
  return { ...option, sub: `Arrives ${arrives}`, tag, arrives };
});

const rail = [
  ['product', 'Product'], ['qty', 'Qty'], ['address', 'Address'], ['delivery', 'Delivery'],
  ['gift', 'Gift'], ['voucher', 'Voucher'], ['payment', 'Payment'], ['review', 'Review'],
];

export function newState() {
  return {
    mode: 'busy', agent: { status: 'idle', activity: null }, caption: null, transcript: [],
    step: 'product', steps: rail.map(([key, label]) => ({ key, label, done: false, value: '' })),
    card: null, paused_step: null, side_orders: [],
    facts: [], lock_nudge: null,
    session: { started_at: null, ended_at: null, elapsed_ms: 0, decisions: 0, taps: 0 },
    checkout: { product: null, qty: 1, address: null, delivery: null, gift_wrap: null,
      gift_message: null, voucher: [], payment: null, subtotal: 0, shipping: 0, discount: 0, total: 0 },
    order: null,
  };
}

export const ringgit = value => `RM${Number.isInteger(value) ? value : value.toFixed(2)}`;
const cents = value => Math.round(value * 100);
const rm = value => `RM${value.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
const cityOf = address => address.sub.split(', ').at(-1);
const cutoffLabel = dateLabel.format(cutoff);

// Stage provenance: short lines for facts that code (not the model) worked out. One line per kind, newest last.
export function addFact(state, kind, text) {
  const existing = state.facts.find(fact => fact.kind === kind);
  if (existing?.text === text) return;
  state.facts = [...state.facts.filter(fact => fact.kind !== kind), { kind, text, source: 'code' }].slice(-4);
}
export const productFact = product => `${product.title.replace(/^Harry Potter\s+/i, '')}: ${rm(product.price)} · ages ${product.age}`;
export const voucherFact = c => c.discount ? `Best vouchers: ${rm(c.discount)} off` : 'No voucher applies';
export function deliveryFact(option) {
  const name = option.price === 0 ? 'Free delivery' : option.label;
  return `${name} arrives ${option.arrives}, ${option.tag === 'May miss Christmas' ? 'may miss Christmas' : `before ${cutoffLabel}`}`;
}

// Quiet stage counter, same story as the rail: decisions = confirmed rail steps (product, address, delivery, gift,
// usual; review is the Buy tap) + side errands. Taps are counted by the server routes.
export const railDecisions = state => ['product', 'address', 'delivery', 'gift', 'qty']
  .filter(key => state.steps.find(step => step.key === key)?.done).length;
export function tally(state, now = Date.now()) {
  const s = state.session;
  s.decisions = railDecisions(state) + state.side_orders.length;
  s.elapsed_ms = s.started_at ? (s.ended_at ?? now) - s.started_at : 0;
  return state;
}
const find = (options, id) => options.find(option => option.id === id);

function calculate(checkout) {
  const subtotal = cents((getProduct(checkout.product)?.price ?? 0) * checkout.qty);
  const shipping = cents(find(deliveries, checkout.delivery)?.price ?? 0);
  const vouchers = user.vouchers.filter(voucher =>
    subtotal >= cents(voucher.min_spend) && (!voucher.delivery || voucher.delivery === checkout.delivery));
  const discount = vouchers.reduce((total, voucher) => total + (voucher.delivery ? shipping : cents(voucher.discount)), 0);
  return { subtotal: subtotal / 100, shipping: shipping / 100, discount: discount / 100,
    voucher: vouchers.map(voucher => voucher.id),
    total: (subtotal + shipping + (checkout.gift_wrap ? 500 : 0) - discount) / 100 };
}

function complete(state, key, value) {
  Object.assign(state.steps.find(step => step.key === key), { done: true, value });
}

export function setCheckout(state, field, value) {
  const c = state.checkout;
  if (state.step === 'done') return 'That order has already been placed.';
  if (state.paused_step) return 'Finish the reorder choice first.';
  switch (field) {
    case 'product':
      if (!getProduct(value)) return 'Choose a product from the catalog.';
      c.product = value;
      complete(state, 'product', getProduct(value).title);
      addFact(state, 'product', productFact(getProduct(value)));
      break;
    case 'address':
      if (!find(user.addresses, value)) return 'Choose Home or Daniel.';
      c.address = value;
      complete(state, 'address', find(user.addresses, value).label);
      addFact(state, 'address', `Saved address: ${find(user.addresses, value).label}, ${cityOf(find(user.addresses, value))}`);
      break;
    case 'delivery':
      if (!find(deliveries, value)) return 'Choose economy, standard or express.';
      c.delivery = value;
      complete(state, 'delivery', find(deliveries, value).arrives);
      addFact(state, 'delivery', deliveryFact(find(deliveries, value)));
      break;
    case 'gift_wrap':
      if (typeof value !== 'boolean') return 'Confirm gift wrap with yes or no.';
      c.gift_wrap = value;
      break;
    case 'gift_message':
      if (typeof value !== 'string') return 'Use the confirmed card message, or an empty string for no card.';
      c.gift_message = value.trim();
      break;
    case 'qty':
      if (!Number.isInteger(value) || value < 1 || value > 99) return 'Choose a quantity from 1 to 99.';
      c.qty = value;
      break;
    case 'payment':
      if (!find(user.payments, value)) return 'Choose a saved payment method.';
      c.payment = value;
      break;
    case 'usual':
      if (value !== true) return 'Confirm the usual checkout with yes, or update the quantity or payment.';
      c.payment ??= user.payments.find(payment => payment.default).id;
      complete(state, 'qty', String(c.qty));
      break;
    default:
      return 'That checkout field is unavailable.';
  }
  Object.assign(c, calculate(c));
  if (c.gift_wrap !== null && c.gift_message !== null) {
    complete(state, 'gift', [c.gift_wrap && 'Wrapped', c.gift_message && 'Card included'].filter(Boolean).join(' · ') || 'No wrap or card');
  }
  if (state.steps.find(step => step.key === 'qty').done) {
    complete(state, 'qty', String(c.qty));
    complete(state, 'payment', find(user.payments, c.payment).label);
    complete(state, 'voucher', c.discount ? `${ringgit(c.discount)} off` : 'None');
    addFact(state, 'voucher', voucherFact(c));
  }
  if (state.facts.some(fact => fact.kind === 'total')) addFact(state, 'total', totalFact(c));
  Object.assign(state.steps.find(step => step.key === 'review'), { done: false, value: '' });
  state.step = ['product', 'address', 'delivery', 'gift', 'usual'].find(key =>
    !state.steps.find(step => step.key === (key === 'usual' ? 'qty' : key)).done) ?? 'review';
  state.card = null;
}

const totalFact = c => `Total ${rm(c.total)}${c.discount ? ` after ${rm(c.discount)} off` : ''}`;

export function usualQuestion(c) {
  const payment = find(user.payments, c.payment) ?? user.payments.find(option => option.default);
  return `The usual? ${c.qty} ${c.qty === 1 ? 'set' : 'sets'} · ${payment.label}${c.discount ? ` · ${ringgit(c.discount)} off` : ''}`;
}

export function review(state) {
  const c = state.checkout;
  const address = find(user.addresses, c.address);
  const delivery = find(deliveries, c.delivery);
  state.card = { type: 'review', lines: [
    { label: 'Product', value: getProduct(c.product).title },
    { label: 'Quantity', value: String(c.qty) },
    { label: 'Address', value: `${address.label} — ${address.sub}` },
    { label: 'Delivery', value: delivery.sub },
    { label: 'Gift wrap', value: c.gift_wrap ? 'Yes' : 'No' },
    ...(c.gift_message ? [{ label: 'Card', value: c.gift_message }] : []),
    { label: 'Voucher', value: c.discount ? `${ringgit(c.discount)} off` : 'None' },
    { label: 'Payment', value: find(user.payments, c.payment).label },
  ], total: c.total };
  addFact(state, 'total', totalFact(c));
  // Review stays the active step until Grandma taps Buy; buy() ticks it.
  Object.assign(state.steps.find(step => step.key === 'review'), { done: false, value: ringgit(c.total) });
}

export function buy(state) {
  const { address, delivery, gift_wrap, gift_message, total } = state.checkout;
  const { arrives } = find(deliveries, delivery);
  const city = find(user.addresses, address).sub.split(', ').at(-1);
  const destination = city === 'Kuala Lumpur' ? 'KL' : city;
  const details = [`Arrives ${arrives} in ${destination}`];
  if (gift_wrap) details.push('wrapped');
  if (gift_message) details.push('with your card');
  state.order = { id: crypto.randomUUID(), arrives, total };
  complete(state, 'review', ringgit(total));
  state.step = 'done';
  state.card = { type: 'done', message: `${details.join(', ')}.` };
  addFact(state, 'paid', `Paid ${rm(total)} on Grandma's tap`);
  state.lock_nudge = null;
  state.session.ended_at ??= Date.now();
}

export function reorderDetails(item, qty) {
  const { days, price } = user.past_order_standard_delivery;
  const date = today + days * day;
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
  return {
    title: item.title,
    label: item.label,
    total: (cents(item.price) * qty + cents(price)) / 100,
    arrives: dateLabel.format(date),
    sub: `To your home · ${find(user.payments, 'shopeepay').label} · arrives ${weekday.format(date)} ${dateLabel.format(date)}`,
  };
}
