import { user } from './checkout.js';
import { getProduct } from './catalog.js';

const options = {
  product: 'Picking three good ones…',
  address: "Finding Daniel's address…",
  delivery: 'Checking which ones arrive before Christmas…',
  payment: 'Checking your ShopeePay balance…',
};

// Ethos: a live line is 8 words at most.
const capWords = (text, max = 8) => {
  const words = text.replace(/…$/, '').split(/\s+/).filter(Boolean);
  return words.length <= max ? text : `${words.slice(0, max).join(' ')}…`;
};
const shortTitle = title => title.replace(/^Harry Potter\s+/i, '');
const filler = new Set(['a', 'an', 'the', 'with', 'and', 'that', 'one', 'some', 'for', 'of']);

export function activityLabel(name, args) {
  return capWords(rawLabel(name, args));
}

function rawLabel(name, args) {
  switch (name) {
    case 'search_products': {
      const age = Number.isInteger(args.age) && args.age > 0 ? ` for a ${args.age}-year-old` : '';
      const words = typeof args.query === 'string' ? args.query.trim().slice(0, 100).split(/\s+/).filter(word => !filler.has(word.toLowerCase())) : [];
      const query = words.slice(0, age ? 3 : 6).join(' ');
      return `Looking for ${query || 'brick sets'}${age}…`;
    }
    case 'find_past_order':
      return 'Checking what you bought before…';
    case 'propose_reorder':
      return `Finding your usual ${user.past_orders.find(order => order.id === args.past_order_id)?.label ?? 'item'}…`;
    case 'get_product':
      return `Reading the ${shortTitle(getProduct(args.id)?.title ?? 'toy')} box…`;
    case 'show_options':
      return Object.hasOwn(options, args.step) ? options[args.step] : 'Checking your choices…';
    case 'set_checkout':
      if (args.field === 'gift_message') return 'Writing your card…';
      if (args.field === 'delivery') return 'Booking delivery…';
      return 'Adding it up…';
    case 'nudge_buy':
      return 'Waiting for your tap…';
    case 'show_review':
      return 'Putting it all together…';
    case 'ask_yes_no':
      if (args.step === 'usual') return 'Checking your usual checkout…';
      if (args.step === 'gift') return 'Checking your gift details…';
      return 'Checking your choice…';
    default:
      return 'Checking your checkout…';
  }
}
