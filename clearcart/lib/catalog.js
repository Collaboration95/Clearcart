import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));

export function getProduct(id) {
  return catalog.find(product => product.id === id);
}

export function searchProducts({ query, age, max_price }) {
  const words = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const theme = /wizard|harry|potter|hogwarts|hedwig|castle/.test(query.toLowerCase());
  const matches = catalog.flatMap(product => {
    const searchable = (product.title + ' ' + product.summary).toLowerCase();
    const score = words.filter(word => searchable.includes(word)).length;
    if (theme ? !product.id.startsWith('hp-') : !score && words.some(word => !['lego', 'toy', 'set', 'brick'].includes(word))) return [];
    if (age !== undefined && parseInt(product.age, 10) > age) return [];
    return [{ product, score, overBudget: Math.max(0, product.price - (max_price ?? Infinity)) }];
  });
  matches.sort((a, b) => a.overBudget - b.overBudget || b.score - a.score);
  return matches.slice(0, 5).map(({ product: { id, title, price, age, pieces, figures, summary } }) =>
    ({ id, title, price, age, pieces, figures, summary }));
}
