const labels = ['Product', 'Address', 'Delivery', 'Gift', 'Usual', 'Review'];
const confirmed = ['Hogwarts Express', 'Daniel · Kuala Lumpur', '11–13 December', 'Wrapped with a card', '1 set · ShopeePay · Vouchers', 'RM169'];
const option = (id, label, sub, price, tag) => ({ id, label, sub, price, tag, image: id.startsWith('hp-') ? `/img/${id}.svg` : null });

const cards = [
  { type: 'pick', step: 'product', title: 'Which set for Daniel?', options: [
    option('hp-express', 'Hogwarts Express', 'Ages 8+', 179, 'Arrives 12 Dec'),
    option('hp-greathall', 'Great Hall', 'Ages 8+', 209, 'Arrives 13 Dec'),
    option('hp-hedwig', 'Hedwig', 'Ages 10+', 159, 'Arrives 12 Dec'),
  ] },
  { type: 'pick', step: 'address', title: 'Where should it go?', options: [
    option('daniel', 'Daniel', 'Kuala Lumpur'),
    option('home', 'Home', 'Ipoh'),
  ] },
  { type: 'pick', step: 'delivery', title: 'Which delivery?', options: [
    option('standard', 'Standard', '11–13 Dec', 4.90, 'Arrives before Christmas'),
    option('economy', 'Economy', '23–28 Dec', 0, 'May miss Christmas'),
    option('express', 'Express', '8 Dec', 12, 'Arrives 8 Dec'),
  ] },
  { type: 'yesno', question: 'Wrap it for Daniel?' },
  { type: 'yesno', question: 'The usual? 1 set · ShopeePay · Vouchers' },
  { type: 'review', total: 169, lines: labels.slice(0, 5).map((label, i) => ({ label, value: confirmed[i] })) },
  { type: 'done', message: 'Arrives 11–13 December.' },
];

export const lastFixture = cards.length - 1;

export function fixture(index = -1, mode = 'busy') {
  const card = cards[index] ?? null;
  const transcript = card ? [
    { role: 'nenek', text: 'Something for Daniel, the wizard boy with glasses.' },
    { role: 'momo', text: card.title ?? card.question ?? (card.type === 'review' ? 'Tap Buy when you’re ready.' : 'Done!') },
  ] : [];
  return {
    mode,
    step: index === lastFixture ? 'done' : labels[Math.max(0, index)].toLowerCase(),
    steps: labels.map((label, i) => ({
      key: label.toLowerCase(), label, done: i < index, value: i < index ? confirmed[i] : null,
    })),
    agent: { status: card ? 'speaking' : 'idle', activity: index === 2 ? 'Checking which ones arrive before Christmas…' : null },
    caption: transcript.at(-1) ?? null,
    transcript,
    card,
    checkout: {},
    order: index === lastFixture ? { id: 'demo', arrives: '11–13 December', total: 169 } : null,
  };
}
