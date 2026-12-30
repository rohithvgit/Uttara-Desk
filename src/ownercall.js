// If the owner forgets today's list, the agent rings the owner, asks, reads it back, and saves only after a yes.
// "ringing" is the point where a phone company will dial shop.ask.phone. Today it rings on the test phone.
import { dayStr, mins, weekday } from "./actions.js";
import { patchToday, todayOf, usualOn } from "./today.js";

const TRIES = 2, RETRY_MIN = 10, RING_SEC = 60;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const askOf = (shop) => ({ on: true, time: shop.open, phone: "", language: "kn", ...shop.ask });

export function cleanAsk(x, open, close) {
  const a = { on: x?.on !== false, time: String(x?.time || open), phone: String(x?.phone ?? "").replace(/[\s-]/g, ""), language: x?.language === "en" ? "en" : "kn" };
  if (!TIME.test(a.time) || a.time >= close) throw new Error("The reminder call must be before closing time.");
  if (a.phone && !/^\+?\d{8,15}$/.test(a.phone)) throw new Error("Check the owner's phone number.");
  return a;
}

const ownerCalls = (db, shop, date) => db.list("call", shop.id).filter((c) => c.type === "owner" && c.date === date);

export function isDue(db, shop, now) {
  const ask = askOf(shop), date = dayStr(now), min = now.getHours() * 60 + now.getMinutes();
  if (!ask.on || todayOf(shop, now).set || shop.closedDays.includes(weekday(date))) return false;
  if (min < mins(ask.time) || min >= mins(shop.close)) return false;
  const tries = ownerCalls(db, shop, date).filter((c) => c.auto);
  return tries.length < TRIES && tries.every((c) => !["ringing", "live"].includes(c.status) && now - new Date(c.rangAt) >= RETRY_MIN * 60e3);
}

export function ringOwner(db, shop, now, auto = false) {
  const open = ownerCalls(db, shop, dayStr(now)).find((c) => c.status === "ringing");
  if (open) return open;
  const { language, phone } = askOf(shop);
  return db.add("call", shop.id, { shopId: shop.id, type: "owner", auto, date: dayStr(now), rangAt: now.toISOString(), from: "Owner", phone, lang: language, status: "ringing", brain: "owner", transcript: [], owner: { step: "list", items: {}, misses: 0 } });
}

export function tick(db, now = new Date()) {
  for (const shop of db.list("shop")) {
    for (const c of ownerCalls(db, shop, dayStr(now))) if (c.status === "ringing" && now - new Date(c.rangAt) >= RING_SEC * 1000) db.save("call", { ...c, status: "missed" });
    if (isDue(db, shop, now)) ringOwner(db, shop, now, true);
  }
}

const SAY = {
  kn: {
    hello: (s) => `ನಮಸ್ಕಾರ, ನಾನು ${s} ಅಂಗಡಿಯ AI ಸಹಾಯಕ. ಇವತ್ತಿನ ಪಟ್ಟಿ ಕೇಳೋಕೆ ಕರೆ ಮಾಡಿದೆ. ಎಲ್ಲ ಎಂದಿನಂತೆ ಇದೆಯಾ? ಏನಾದ್ರೂ ಇಲ್ಲ ಅಂದ್ರೆ ಅದರ ಹೆಸರು ಹೇಳಿ.`,
    one: (n) => `${n} ಇದೆಯಾ?`, which: "ಇವತ್ತು ಏನೇನು ಇಲ್ಲ? ಹೆಸರು ಹೇಳಿ.",
    usual: "ಎಲ್ಲ ಎಂದಿನಂತೆ ಇದೆ", off: (l) => `${l} ಇವತ್ತು ಇಲ್ಲ`, on: (l) => `${l} ಇದೆ`, rest: "ಉಳಿದದ್ದು ಎಂದಿನಂತೆ", ok: "ಸರಿನಾ?",
    closed: "ಇವತ್ತು ಅಂಗಡಿ ರಜೆ. ಸರಿನಾ?", closedDone: "ಆಯ್ತು, ಇವತ್ತು ರಜೆ ಅಂತ ಗ್ರಾಹಕರಿಗೆ ಹೇಳ್ತೀನಿ. ಧನ್ಯವಾದ.",
    again: "ಸರಿ, ಮತ್ತೆ ಹೇಳಿ. ಇವತ್ತು ಏನಿಲ್ಲ?", huh: "ಅರ್ಥ ಆಗಲಿಲ್ಲ. ಎಲ್ಲ ಇದ್ರೆ ಹೌದು ಅನ್ನಿ. ಇಲ್ಲದಿದ್ರೆ, ಉದಾಹರಣೆಗೆ, ದೋಸೆ ಇಲ್ಲ ಅನ್ನಿ.", yesno: "ಹೌದು ಅಥವಾ ಇಲ್ಲ ಅನ್ನಿ.",
    special: "ಪಟ್ಟಿ ಉಳಿಸಿದೆ. ಇವತ್ತಿನ ವಿಶೇಷ ಏನಾದ್ರೂ ಇದೆಯಾ? ಹೆಸರು ಮತ್ತು ಬೆಲೆ ಹೇಳಿ, ಇಲ್ಲದಿದ್ರೆ ಇಲ್ಲ ಅನ್ನಿ.", name: "ಅದರ ಹೆಸರು ಮತ್ತು ಬೆಲೆ ಹೇಳಿ.", price: (n) => `${n} ಬೆಲೆ ಎಷ್ಟು?`,
    added: "ಸೇರಿಸಿದೆ. ಇನ್ನೇನಾದ್ರೂ ವಿಶೇಷ ಇದೆಯಾ?", cant: "ಅದು ಆಗಲೇ ಪಟ್ಟಿಯಲ್ಲಿದೆ ಅಥವಾ ಸೇರಿಸೋಕೆ ಆಗಲಿಲ್ಲ. ಬೇರೆ ಏನಾದ್ರೂ ಇದೆಯಾ?",
    bye: "ಆಯ್ತು. ಗ್ರಾಹಕರಿಗೆ ಇದನ್ನೇ ಹೇಳ್ತೀನಿ. ಧನ್ಯವಾದ.", giveUp: "ಕ್ಷಮಿಸಿ, ಅರ್ಥ ಆಗಲಿಲ್ಲ. ಆ್ಯಪ್‌ನಲ್ಲಿ ಇವತ್ತು ತೆರೆದು ಪಟ್ಟಿ ನೋಡಿ. ಅಲ್ಲಿಯವರೆಗೆ ಹಿಂದಿನ ಪಟ್ಟಿಯನ್ನೇ ಬಳಸ್ತೀನಿ.",
  },
  en: {
    hello: (s) => `Hello, this is the AI assistant of ${s}. I'm calling about today's list. Is everything there as usual? If something isn't, tell me its name.`,
    one: (n) => `Do you have ${n}?`, which: "What don't you have today? Tell me the names.",
    usual: "Everything is as usual", off: (l) => `No ${l} today`, on: (l) => `You have ${l}`, rest: "the rest is as usual", ok: "Is that right?",
    closed: "The shop is closed today. Is that right?", closedDone: "Done. I'll tell customers the shop is closed today. Thank you.",
    again: "OK, tell me again. What don't you have today?", huh: "Sorry, I didn't get that. Say yes if you have everything. If not, say, for example, no dosa.", yesno: "Please say yes or no.",
    special: "The list is saved. Any special today? Tell me the name and price, or say no.", name: "Tell me its name and price.", price: (n) => `What is the price of ${n}?`,
    added: "Added. Any other special?", cant: "That is already on the list, or I couldn't add it. Anything else?",
    bye: "Done. I'll tell customers the same. Thank you.", giveUp: "Sorry, I didn't understand. Please open Today in the app and check the list. Until then I'll keep using the current list.",
  },
};

// Spoken Kannada words for items whose names are written in English.
const WORDS = { "ದೋಸೆ": "dosa", "ದೋಸ": "dosa", "ಮಸಾಲೆ": "masala", "ಮಸಾಲಾ": "masala", "ಮಸಾಲ": "masala", "ಪ್ಲೇನ್": "plain", "ಸಾದಾ": "plain", "ಖಾಲಿ ದೋಸೆ": "plain dosa", "ಇಡ್ಲಿ": "idli", "ವಡೆ": "vada", "ವಡ": "vada", "ಉಪ್ಪಿಟ್ಟು": "upma", "ಉಪ್ಮಾ": "upma", "ಕಾಫಿ": "coffee", "ಫಿಲ್ಟರ್": "filter", "ಟೀ": "tea", "ಚಹಾ": "tea", "ನೀರ್": "neer", "ಪಲಾವ್": "palav", "ಪಲಾವು": "palav", "ವಾಂಗಿ": "vangi", "ಬಾತ್": "bath", "ಬಿಸಿಬೇಳೆ": "bisi bele", "ಬೋಂಡ": "bonda", "ಚಿತ್ರಾನ್ನ": "chitranna", "ಗೋಬಿ": "gobi", "ಫ್ರೈಡ್": "fried", "ರೈಸ್": "rice", "ನೂಡಲ್ಸ್": "noodles", "ಪೂರಿ": "poori", "ಚಪಾತಿ": "chapati", "ಅನ್ನ": "rice", "ಅಕ್ಕಿ": "rice", "ಹಾಲು": "milk", "ಮೊಸರು": "curd", "ಮೊಟ್ಟೆ": "eggs", "ಸಕ್ಕರೆ": "sugar", "ಬ್ರೆಡ್": "bread", "ಎಣ್ಣೆ": "oil", "ಈರುಳ್ಳಿ": "onion", "ಟೊಮೆಟೊ": "tomato" };
const KEYS = Object.keys(WORDS).sort((a, b) => b.length - a.length);
const english = (s) => {
  s = s.toLowerCase().replace(/[೦-೯]/g, (d) => d.charCodeAt(0) - 0x0ce6).replace(/[’]/g, "'").replace(/\bdose\b/g, "dosa");
  for (const k of KEYS) s = s.replaceAll(k, ` ${WORDS[k]} `);
  return s;
};
const wordsOf = (s) => (s.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? []).map((w) => w.replace(/s$/, ""));

const NO = /\b(no|not|don't|dont|isn't|aren't|without|except|finished|over|nothing|wrong|illa|beda)\b|ಇಲ್ಲ|ಿಲ್ಲ|ಬೇಡ|ಖಾಲಿ|ಮುಗಿದ|ಬಿಟ್ಟು|ತಪ್ಪು/;
const YES = /\b(yes|yeah|yep|have|there|available|ok|okay|sure|right|correct|same|usual|everything|all|only|houdu|ide|sari)\b|ಹೌದು|ಹೂಂ|ಹಾಂ|ಇದೆ|ಿದೆ|ಸರಿ|ಓಕೆ|ಆಯ್ತು|ಎಂದಿನ|ಎಲ್ಲ|ಮಾತ್ರ/;
const USUAL = /\b(as usual|same as usual|no changes?|have everything|everything is there)\b|ಎಂದಿನ|ಬದಲಾವಣೆ ಇಲ್ಲ/;
const ONLY = /\bonly\b|ಮಾತ್ರ/;
const CLOSED = /\b(closed|holiday|raje)\b|ರಜೆ|ರಜಾ|ಬಂದ್|ಮುಚ್ಚಿ/;
const polarity = (s) => (NO.test(s) ? false : YES.test(s) ? true : null);

// "dosa" means every dosa; "masala dosa" means only that one.
function match(shop, text) {
  const said = new Set(wordsOf(text));
  const hits = shop.items.map((i) => ({ name: i.name, w: wordsOf(i.name).filter((x) => said.has(x)) })).filter((h) => h.w.length);
  return hits.filter((h) => !hits.some((o) => o.w.length > h.w.length && h.w.every((x) => o.w.includes(x)))).map((h) => h.name);
}

export function parseList(shop, raw) {
  const text = english(raw), late = /[ಀ-೿]/.test(raw); // Kannada puts "not there" after the names, English before.
  const parts = text.split(/[,.;]|\band\b|\bbut\b|ಮತ್ತು|ಆದ್ರೆ|ಆದರೆ/).map((s) => ({ names: match(shop, s), yes: polarity(s) }));
  if (ONLY.test(text)) {
    const have = parts.flatMap((p) => p.names);
    return have.length ? Object.fromEntries(shop.items.map((i) => [i.name, have.includes(i.name)])) : null;
  }
  const order = late ? [...parts].reverse() : parts, out = {};
  let last = null;
  for (const p of order) {
    last = p.yes ?? last;
    if (last !== null) for (const n of p.names) out[n] = last;
  }
  return Object.keys(out).length ? out : null;
}

const FILLER = /\b(yes|we|have|there|is|are|today|today's|special|for|at|the|a|an|rupees?|rs|inr|price|and|it|its|it's)\b|ಇವತ್ತಿನ|ಇವತ್ತು|ವಿಶೇಷ|ಹೌದು|ರೂಪಾಯಿಗೆ|ರೂಪಾಯಿ|ರೂ|ಬೆಲೆ|ಇದೆ|[₹,.?!]/g;
export function parseSpecial(raw) {
  const text = english(raw), nums = text.match(/\d+(\.\d+)?/g);
  const name = text.replace(/\d+(\.\d+)?/g, " ").replace(FILLER, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return { name: name && name[0].toUpperCase() + name.slice(1), price: nums ? Number(nums.at(-1)) : null };
}

const full = (shop, items, date) => Object.fromEntries(shop.items.map((i) => [i.name, items[i.name] ?? usualOn(i, date)]));
function readBack(shop, items, S, date) {
  const off = shop.items.filter((i) => items[i.name] === false).map((i) => i.name).join(", ");
  const on = shop.items.filter((i) => items[i.name] === true && !usualOn(i, date)).map((i) => i.name).join(", ");
  const parts = [off && S.off(off), on && S.on(on)].filter(Boolean);
  return parts.length ? `${[...parts, S.rest].join(". ")}. ${S.ok}` : `${S.usual}. ${S.ok}`;
}

export function answerOwner(db, id) {
  const call = db.get("call", id);
  if (call?.status !== "ringing") throw new Error("This call is no longer ringing.");
  call.status = "live";
  call.transcript.push({ who: "agent", text: SAY[call.lang].hello(db.get("shop", call.shopId).name) });
  return db.save("call", call);
}

export function ownerSays(db, id, raw, now) {
  const call = db.get("call", id);
  if (call?.status !== "live") throw new Error("This call has ended.");
  raw = String(raw ?? "").trim().slice(0, 500);
  if (!raw) throw new Error("Nothing was said.");
  const shop = db.get("shop", call.shopId), S = SAY[call.lang], s = call.owner, text = english(raw), yes = polarity(text);
  const save = (b) => db.save("shop", patchToday(db.get("shop", shop.id), b, now));
  const end = (line) => { call.status = "ended"; return line; };
  const go = (step, line) => { s.step = step; s.misses = 0; return line; };
  const miss = (line) => (++s.misses > 2 ? end(S.giveUp) : line);
  const confirm = () => go("confirm", readBack(shop, s.items, S, call.date));

  const reply = () => {
    if (["list", "confirm", "one"].includes(s.step)) {
      if (CLOSED.test(text) && yes !== false) return go("closed", S.closed);
      const heard = parseList(shop, raw);
      if (heard) { Object.assign(s.items, heard); return confirm(); }
      if (USUAL.test(text)) { s.items = {}; return confirm(); }
    }
    if (s.step === "list") {
      if (yes === true) { s.items = {}; return confirm(); }
      if (yes === false && shop.items.length && shop.items.length <= 10) { s.items = {}; s.at = 0; return go("one", S.one(shop.items[0].name)); }
      return miss(yes === false ? S.which : S.huh);
    }
    if (s.step === "one") {
      if (yes === null) return miss(S.yesno);
      s.items[shop.items[s.at].name] = yes;
      return ++s.at < shop.items.length ? go("one", S.one(shop.items[s.at].name)) : confirm();
    }
    if (s.step === "confirm") {
      if (yes === null) return miss(S.yesno);
      if (!yes) { s.items = {}; return go("list", S.again); }
      save({ items: full(shop, s.items, call.date), closed: false });
      call.saved = true;
      return go("special", S.special);
    }
    if (s.step === "closed") {
      if (yes === null) return miss(S.yesno);
      if (!yes) return go("list", S.again);
      save({ closed: true });
      call.saved = true;
      return end(S.closedDone);
    }
    if (s.step === "special") {
      const x = parseSpecial(raw);
      if (yes === false) return end(S.bye);
      if (!x.name) return yes ? miss(S.name) : miss(S.name);
      s.special = x;
      return x.price === null ? go("price", S.price(x.name)) : go("specialOk", `${x.name}, ${shop.currency}${x.price}. ${S.ok}`);
    }
    if (s.step === "price") {
      const { price } = parseSpecial(raw);
      if (price === null) return yes === false ? go("special", S.name) : miss(S.price(s.special.name));
      s.special.price = price;
      return go("specialOk", `${s.special.name}, ${shop.currency}${price}. ${S.ok}`);
    }
    if (yes === null) return miss(S.yesno);
    if (!yes) return go("special", S.name);
    try { save({ addSpecial: s.special }); } catch { return go("special", S.cant); }
    return go("special", S.added);
  };
  call.transcript.push({ who: "caller", text: raw });
  call.transcript.push({ who: "agent", text: reply() });
  return db.save("call", call);
}
