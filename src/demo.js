// Free offline brain: simple English rules, so the product can be tried with no AI account.
import { DAYS, dayStr, mins, hhmm, weekday, hoursOf } from "./actions.js";

const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const UNITS = new Set(["litre", "liter", "dozen", "with", "sample", "book", "booking", "visit", "replacement", "half", "full", "plate"]);
const STOP = new Set("what whats is the a an do you have for to my i can in of are there your on it without me should and or any how much".split(" "));
const stem = (w) => (w.length > 3 ? w.replace(/s$/, "") : w);
const words = (t) => (t.toLowerCase().replace(/['’]/g, "").match(/[\p{L}\d:]+|,/gu) ?? []).map(stem);
const say12 = (t) => { const m = mins(t), h = Math.floor(m / 60); return `${h % 12 || 12}${m % 60 ? ":" + t.slice(3) : ""} ${h < 12 ? "AM" : "PM"}`; };
const listOf = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1));

export function findItems(shop, text) {
  const w = words(text), seen = new Map();
  const sets = shop.items.map((i) => words(i.name));
  shop.items.forEach((item, n) => {
    const keys = sets[n].filter((k) => k.length > 3 && !UNITS.has(k) && sets.every((s, j) => j === n || !s.includes(k)));
    let at = w.findIndex((x, i) => sets[n].every((k, j) => w[i + j] === k));
    if (at < 0) at = w.findIndex((x) => keys.includes(x));
    if (at < 0) return;
    let quantity = 1;
    for (let i = at - 1; i >= Math.max(0, at - 4); i--) {
      if (w[i] === "and" || w[i] === ",") break;
      const q = NUM[w[i]] ?? (/^\d{1,3}$/.test(w[i]) ? Number(w[i]) : 0);
      if (q) { quantity = q; break; }
    }
    seen.set(item.name, { item, quantity, at, end: at + (sets[n].every((k, j) => w[at + j] === k) ? sets[n].length : 1) });
  });
  // "gobi fried rice" is one item, not also "gobi" and "fried rice".
  const all = [...seen.values()];
  return all.filter((f) => !all.some((o) => o !== f && o.end - o.at > f.end - f.at && o.at <= f.at && o.end >= f.end)).map(({ item, quantity }) => ({ item, quantity }));
}

// Speech recognition writes Indian dish names as whatever English word sounds closest.
const ALIAS = {
  palav: "palao|palau|palaw|palow|palava|pulao|pulav|pulaav|pulaw|pulau|pallav|pilaf|pilau", "vangi bath": "(?:vangi|wangi|bangi|vangie|vaangi) ?(?:bh?at?h?|bhaat|baat|but|bark)",
  "bisi bele bath": "bis+i ?bel+[ea] ?(?:bh?at?h?|bhaat|baat|but)", poori: "puris?|pooris|poory|puree|puree", vada: "vade|wada|wade|vadas|vadai|bada", idli: "idly|idlis|idlies|idlys|italy|ideally|idle",
  upma: "uppitt?u?|upitt?u?|upama|oopma|upma?s|uppma", gobi: "gobhi|goby|gopi|kobe|gobi's|go be", chitranna: "chitra ?anna|chitranna?|chitrana", bonda: "bondas?|honda|bhonda", dosa: "dosai?|dose|dosha|dosas", noodles: "noodle|nudels|nodules",
};
// Only for dishes this shop really has, so "Honda" stays a Honda at a garage.
export const spell = (t, shop) => {
  const names = shop.items.map((i) => ` ${i.name.toLowerCase()} `);
  return Object.entries(ALIAS).reduce((s, [to, from]) => (names.some((n) => n.includes(` ${to} `)) ? s.replace(new RegExp(`\\b(?:${from})\\b`, "g"), to) : s), t.toLowerCase());
};

// Full and half plates. The half plate is its own line on the list, so its price is always the owner's.
function findPlates(shop, text) {
  const base = { ...shop, items: shop.items.filter((i) => !i.halfOf) }, out = new Map(), noHalf = [];
  if (!/\bhalf\b/.test(text)) return { found: findItems(base, text), noHalf };
  for (const part of text.split(/,|\band\b/)) for (const f of findItems(base, part)) {
    const half = /\bhalf\b/.test(part) && shop.items.find((i) => i.halfOf === f.item.name);
    if (/\bhalf\b/.test(part) && !half) noHalf.push(f.item);
    else out.set((half || f.item).name, { ...f, item: half || f.item });
  }
  return { found: [...out.values()], noHalf };
}

// "dosa" when the shop has plain dosa and masala dosa: we must ask which one.
export function findGroup(shop, text) {
  const w = words(text);
  for (let n = 0; n < w.length; n++) {
    if (w[n].length < 3 || !/^\p{L}+$/u.test(w[n]) || STOP.has(w[n]) || UNITS.has(w[n])) continue;
    const items = shop.items.filter((i) => words(i.name).includes(w[n]));
    if (items.length > 1) return { word: w[n], items, quantity: NUM[w[n - 1]] ?? (Number(w[n - 1]) || 1) };
  }
  return null;
}

export function parseDate(text, now) {
  const t = text.toLowerCase(), iso = t.match(/\d{4}-\d\d-\d\d/);
  if (iso) return iso[0];
  const plus = (n) => dayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  if (/day after tomorrow/.test(t)) return plus(2);
  if (/tomorrow/.test(t)) return plus(1);
  if (/today|tonight/.test(t)) return plus(0);
  const d = DAYS.findIndex((x) => t.includes(x.toLowerCase()));
  return d < 0 ? null : plus((d - now.getDay() + 7) % 7 || 7);
}

export function parseTime(text, shop) {
  const t = text.toLowerCase().replace(/\d{4}-\d\d-\d\d/g, " ").replace(/([ap])\.\s?m\.?/g, "$1m");
  if (/\bnoon\b/.test(t)) return "12:00";
  const m = t.match(/\b(\d{1,2})(?::(\d\d))?\s*([ap]m)\b/) || t.match(/\b(\d{1,2}):(\d\d)\b/) || t.match(/\bat (\d{1,2})\b/) || t.match(/^\s*(\d{1,2})\s*(?:o'?clock)?[.!]?\s*$/);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  if (m[3]) h = (h % 12) + (m[3] === "pm" ? 12 : 0);
  else if (h < 12 && h * 60 + min < mins(shop.open)) h += 12;
  return hhmm(h * 60 + min);
}

const cleanName = (t) => t.replace(/^(hi|yes|ok|okay|sure)[, ]+/i, "").replace(/^(my name is|my name's|this is|it's|it is|i am|i'm|name is)\s+/i, "").replace(/[.!]+$/, "").trim().slice(0, 60);
const YES = /\b(yes|yeah|yep|correct|right|confirm|ok|okay|sure|please do|go ahead)\b/i;
const NO = /\b(no|nope|nothing|that's all|thats all|that is all|that's it|done)\b/i;

export function demoTurn(shop, call, text, actions, now) {
  const s = (call.demo ??= { stage: "", cart: [], booking: {} });
  const t = text.toLowerCase(), money = (n) => `${shop.currency}${n}`;
  const products = shop.items.filter((i) => i.kind === "product"), services = shop.items.filter((i) => i.kind === "service");
  const reset = () => { call.demo = { stage: "", cart: [], booking: {} }; };
  const ask = (stage, line) => { call.demo.stage = stage; return line; };
  const cartLine = () => listOf(s.cart.map((c) => `${c.quantity} ${c.name}${shop.items.some((i) => i.halfOf === c.name) ? " (full plate)" : ""}`));
  const when = (i) => [i.days?.length && `on ${listOf(i.days.map((d) => DAYS[d]))}`, i.hours && `from ${say12(i.hours[0])} to ${say12(i.hours[1])}`].filter(Boolean).join(", ");
  const missing = (i) => `${i.name} ${i.over ? "is over for today" : "isn't available today"}${when(i) ? `. We make it ${when(i)}` : ""}`;
  const cost = (i) => { const h = shop.items.find((x) => x.halfOf === i.name); return h ? `${money(i.price)} for a full plate and ${money(h.price)} for a half plate` : money(i.price); };

  if (/chest pain|can't breathe|cannot breathe|unconscious|heavy bleeding|emergency/.test(t)) {
    reset();
    return "This may be an emergency. Please hang up and call your local emergency number now.";
  }
  if (s.stage && /\b(cancel|never mind|forget it)\b/.test(t)) { reset(); return "No problem, I've dropped that. Is there anything else I can help with?"; }

  const menu = () => {
    const min = now.getHours() * 60 + now.getMinutes(), have = shop.items.filter((i) => i.inStock && !i.halfOf), late = have.filter((i) => i.hours && min < mins(i.hours[0])), here = have.filter((i) => !late.includes(i));
    const names = (a) => listOf(a.slice(0, 10).map((i) => i.name)), from = [...new Set(late.map((i) => i.hours[0]))].sort();
    return `${[here.length && `We have ${names(here)} today`, ...from.map((h) => `From ${say12(h)} we have ${names(late.filter((i) => i.hours[0] === h))}`)].filter(Boolean).join(". ")}. `;
  };
  const nextBooking = () => {
    const b = s.booking;
    if (!b.service) return ask("booking", `Sure. Which would you like: ${listOf(services.map((i) => i.name))}?`);
    if (!b.date) return ask("booking", `Which day would you like for ${b.service}?`);
    let free;
    try { free = actions.check_slots({ date: b.date, service: b.service }).free_times; }
    catch (e) { delete b.date; return ask("booking", `${e.message} Which other day works?`); }
    const day = DAYS[weekday(b.date)];
    if (!free.length) { delete b.date; return ask("booking", `Sorry, there's nothing free on ${day}. Which other day works?`); }
    if (!b.time) return ask("booking", `What time on ${day}? The first free time is ${say12(free[0])}.`);
    if (!free.includes(b.time)) {
      const near = [...free].sort((x, y) => Math.abs(mins(x) - mins(b.time)) - Math.abs(mins(y) - mins(b.time))).slice(0, 2).sort();
      const asked = b.time; delete b.time;
      return ask("booking", `${say12(asked)} isn't free. I can offer ${near.map(say12).join(" or ")}. Which one?`);
    }
    if (!s.name) return ask("bookName", "What name should I put it under?");
    return ask("bookConfirm", `That's ${b.service} on ${day} ${b.date} at ${say12(b.time)} for ${s.name}. Shall I confirm it?`);
  };
  const nextOrder = () => {
    if (shop.delivery && !s.fulfilment) return ask("fulfilment", "Would you like pickup or delivery?");
    if (s.fulfilment === "delivery" && !s.address) return ask("address", "What's the delivery address?");
    if (!s.name) return ask("orderName", "What name is the order for?");
    const total = s.cart.reduce((n, c) => n + c.quantity * c.price, 0);
    return ask("orderConfirm", `So that's ${cartLine()} for ${s.fulfilment || "pickup"}, ${money(total)} in total. Shall I place it?`);
  };
  const addToCart = (found) => {
    const out = found.filter((f) => !f.item.inStock).map((f) => f.item), unpriced = found.filter((f) => f.item.inStock && f.item.price == null).map((f) => f.item.name);
    for (let { item, quantity } of found.filter((f) => f.item.inStock && f.item.price != null)) {
      if (quantity === 1 && s.qty) quantity = s.qty;
      s.qty = 0;
      const old = s.cart.find((c) => c.name === item.name);
      if (old) old.quantity = quantity; else s.cart.push({ name: item.name, price: item.price, quantity });
    }
    const sorry = (out.length ? `Sorry, ${out.map(missing).join(". ")}. ` : "") + (unpriced.length ? `I don't have the price of ${listOf(unpriced)} yet, so I can't take that order. ` : "");
    return s.cart.length ? ask("items", `${sorry}I have ${cartLine()}. Anything else?`) : ask("items", `${sorry}What else would you like?`);
  };

  switch (s.stage) {
    case "bookName": s.name = cleanName(text); return nextBooking();
    case "orderName": s.name = cleanName(text); return nextOrder();
    case "address": s.address = text.trim(); return nextOrder();
    case "fulfilment":
      if (/deliver/.test(t)) s.fulfilment = "delivery"; else if (/pick|collect/.test(t)) s.fulfilment = "pickup";
      return nextOrder();
    case "bookConfirm":
    case "orderConfirm": {
      const booking = s.stage === "bookConfirm";
      if (NO.test(t)) {
        if (booking) { s.booking = { service: s.booking.service }; return ask("booking", "Okay, which day and time would you like instead?"); }
        return ask("items", "Okay, what should I change?");
      }
      if (!YES.test(t)) return "Please say yes to confirm, or tell me no to change it.";
      try {
        if (booking) {
          const b = actions.book_appointment({ customer_name: s.name, ...s.booking });
          reset(); return `You're booked for ${b.service} on ${b.day} at ${say12(b.time)}. Anything else?`;
        }
        const o = actions.place_order({ customer_name: s.name, items: s.cart, fulfilment: s.fulfilment || "pickup", address: s.address, notes: "" });
        reset(); return `Your order is placed. The total is ${money(o.total)}. ${o.shop_opens_at ? `We open at ${say12(o.shop_opens_at)}, so it will be ready after that. ` : ""}Anything else?`;
      } catch (e) { reset(); return `I couldn't save that. ${e.message} Would you like to try again?`; }
    }
    case "msgName": s.name = cleanName(text); return ask("msgReason", "What should I tell the owner?");
    case "msgReason":
      actions.take_message({ customer_name: s.name, reason: text, urgent: /urgent|asap|immediately/.test(t) });
      reset(); return "Thank you. The owner has your message and your number. Anything else?";
    case "msgOffer":
      s.stage = "";
      if (findPlates(shop, spell(text, shop)).found.length) break; // "Yes, I need one poori" is an order, not a call back
      if (YES.test(t)) return ask("msgName", "Of course. What's your name?");
      if (NO.test(t)) return "Alright. Is there anything else I can help with?";
  }

  const { found, noHalf } = findPlates(shop, spell(text, shop));
  if (noHalf.length && !found.length) return `${listOf(noHalf.map((i) => i.name))} comes only as a full plate${noHalf.length === 1 && noHalf[0].price != null ? `, for ${money(noHalf[0].price)}` : ""}. Would you like that?`;
  const asking = /how much|price|cost|rate|do you (have|sell)|is there|available|in stock/.test(t);
  if (/\b(owner|manager|human|real person|someone|complain|complaint|refund|discount|call me back)\b/.test(t)) return ask("msgName", "I'll pass this to the owner. What's your name?");
  if (/\b(are you (a )?(robot|ai|bot|human|real))/.test(t)) return "I'm an AI assistant for the shop. I can help you now, or take a message for the owner.";

  const group = !found.length && s.stage !== "booking" ? findGroup({ ...shop, items: shop.items.filter((i) => !i.halfOf) }, spell(text, shop)) : null;
  if (group) {
    const have = group.items.filter((i) => i.inStock);
    if (!have.length) return `Sorry, we don't have ${group.word} today. Would you like something else?`;
    if (have.length === 1 && !asking && have[0].kind === "product" && !shop.closedToday) return addToCart([{ item: have[0], quantity: group.quantity }]);
    s.qty = group.quantity > 1 ? group.quantity : 0;
    return `${asking ? "Yes, today we have" : "We have"} ${listOf(have.map((i) => (i.price == null ? i.name : `${i.name} for ${money(i.price)}`)))}. ${have.length > 1 ? "Which one would you like?" : "Would you like to order?"}`;
  }
  if (shop.closedToday && !found.some((f) => f.item.kind === "service") && !/\b(book|appointment)\b/.test(t) && (/\b(open|close|closed|hours|order|menu|today)\b/.test(t) || (found.some((f) => f.item.kind === "product")))) return ask("msgOffer", "Sorry, we're closed today. Would you like the owner to call you back?");

  if (s.stage === "items") {
    const f = found.filter((x) => x.item.kind === "product");
    if (f.length && !asking) return addToCart(f);
    if (!f.length && s.cart.length && NO.test(t)) return nextOrder();
  }
  const wantsBooking = services.length && (/\b(book|appointment|reserve|reservation|slot|schedule)\b/.test(t) || found.some((f) => f.item.kind === "service"));
  if (s.stage === "booking" || (wantsBooking && !asking && !/without/.test(t))) {
    const sv = found.find((f) => f.item.kind === "service")?.item, b = s.booking;
    if (sv && !sv.inStock) return `Sorry, ${sv.name} isn't available at the moment.`;
    if (sv) b.service = sv.name; else if (!b.service && services.length === 1) b.service = services[0].name;
    b.date = parseDate(text, now) ?? b.date; b.time = parseTime(text, shop) ?? b.time;
    return nextBooking();
  }
  if (found.length && asking) {
    const line = found.map(({ item }) => (!item.inStock ? missing(item) : item.price == null ? `we have ${item.name}, but I don't have its price yet` : `${item.name} is ${cost(item)}`)).join(", and ");
    if (!found.some((f) => f.item.inStock)) return `Sorry, ${line}. Would you like something else?`;
    return `${line}. ${found[0].item.kind === "service" ? "Would you like to book?" : "Would you like to order?"}`;
  }
  const orders = found.filter((f) => f.item.kind === "product");
  if (orders.length) return addToCart(orders);

  const w = new Set(words(text).filter((x) => !STOP.has(x)));
  const faq = shop.faqs.map((f) => { const q = words(f.q).filter((x) => !STOP.has(x) && x !== ","); return { f, score: q.filter((x) => w.has(x)).length / (q.length || 1) }; }).sort((a, b) => b.score - a.score)[0];
  if (faq?.score >= 0.4) return `${faq.f.a} Anything else?`;
  if (/\b(open|close|closed|closing|hours|timing|timings)\b/.test(t)) return `We're open from ${hoursOf(shop).map(([a, b]) => `${say12(a)} to ${say12(b)}`).join(", and again from ")}${shop.closedDays.length ? `, and closed on ${listOf(shop.closedDays.map((d) => DAYS[d]))}` : ", every day"}. Anything else?`;
  if (shop.address && /\b(where|address|location|located)\b/.test(t)) return `We're at ${shop.address}. Anything else?`;
  if (/\bdeliver/.test(t)) return shop.delivery ? "Yes, we deliver. What would you like to order?" : "Sorry, we don't deliver, but you can pick up from the shop.";
  if (shop.items.some((i) => i.inStock) && /\b(menu|services|products|sell|offer|special|specials|what do you have|what is there|whats there|available today)\b/.test(t)) return `${menu()}${shop.todayNote ? shop.todayNote.replace(/[.!]*$/, ". ") : ""}What would you like?`;
  if (/\border\b/.test(t) && products.length) return ask("items", "Sure, what would you like to order?");
  if (/^\s*(hi|hello|hey|namaste)\b/.test(t) && w.size <= 2) return "Hello! How can I help you today?";
  if (NO.test(t) || /\b(bye|goodbye|thank you|thanks)\b/.test(t)) return `Thank you for calling ${shop.name}. Goodbye!`;
  if (YES.test(t)) return "Sure, how can I help?";
  actions.log_unknown_question({ question: text });
  return ask("msgOffer", "I don't want to guess, so I've sent that question to the owner. Would you like a call back?");
}
