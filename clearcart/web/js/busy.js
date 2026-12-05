const listings = [
  ['hp-express', 'Wizard Train & Platform Building Set', 179, '1.2k'],
  ['ninjago-dragon', 'Ninja Fire Dragon Action Brick Set', 149, '956'],
  ['hp-greathall', 'Wizard School Great Hall Building Kit', 209, '672'],
  ['city-fire', 'City Fire Station & Rescue Truck', 229, '421'],
  ['hp-hedwig', 'Snowy Owl with Moving Wings', 159, '885'],
  ['space-shuttle', 'Space Shuttle Explorer Brick Kit', 199, '242'],
  ['hp-castle', 'Wizard Castle Collector’s Edition', 1899, '93'],
  ['city-fire', 'Rescue Crew Gift Set', 129, '326'],
  ['ninjago-dragon', 'Fire Dragon Gift Bundle', 169, '148'],
];

export function buildShop(container) {
  container.innerHTML = `
    <header class="shop-header">
      <div class="shop-top"><span>Brick Market</span><span class="icons" aria-hidden="true">🛒</span><button id="mode" type="button">Simple mode</button></div>
      <div class="shop-search"><span>⌕</span> Search “wizard lego” · 12.12 deals <b>▣</b></div>
    </header>
    <div class="shop-scroll">
      <div class="sale"><small>12.12 EARLY ACCESS</small><strong>Big toy deals</strong><span>Up to 60% off today</span></div>
      <div class="cats"><span><b>🎁</b>Gifts</span><span><b>🧱</b>Bricks</span><span><b>🪙</b>Coins</span><span><b>🚚</b>Free Ship</span><span><b>🏷️</b>Vouchers</span></div>
      <div class="vouchers"><span>Free shipping</span><span>RM15 off</span><span>Coins cashback</span><span>12.12 RM8</span></div>
      <div class="flash"><strong>⚡ FLASH SALE</strong><span>02</span><span>48</span><span>11</span><em>See all ›</em></div>
      <div class="shop-grid">${listings.map(([id, label, price, sold], index) => `
        <article><img src="/img/${id}.svg" alt=""><b class="discount">−${15 + index * 5}%</b>
        <div><p>${index % 3 === 0 ? '<span class="mall">Mall</span>' : ''}${label}</p><small>Preferred · Ships from MY</small> <span class="ship">Free Ship</span>
        <footer><strong>RM${price}</strong><s>RM${Math.round(price * (1.15 + index * .05))}</s><span>★ 4.9 · ${sold} sold</span></footer></div></article>`).join('')}</div>
    </div>
    <div class="shop-nav"><span>⌂<small>Home</small></span><span>▦<small>Categories</small></span><span>▤<small>Cart</small></span><button type="button" data-open-settings aria-label="Me: settings">♙<small>Me</small></button></div>`;
}
