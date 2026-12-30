// "Usual" is item.inStock. "Today" is a small layer on top that expires by itself at midnight.
import { dayStr, mins, weekday } from "./actions.js";

// The usual list for one date: some items are only made on some weekdays.
export const usualOn = (item, date) => item.inStock && (item.kind === "service" || !item.days?.length || item.days.includes(weekday(date)));
// Morning and evening only mean something when the shop closes in between.
export const partHours = (shop, item) => (!shop.breakStart || !item.part ? null : item.part === "morning" ? [shop.open, shop.breakStart] : [shop.breakEnd, shop.close]);

const str = (v, max) => String(v ?? "").trim().slice(0, max);

export function todayOf(shop, now) {
  const date = dayStr(now);
  return shop.today?.date === date ? shop.today : { date, set: false, items: {}, specials: [], closed: shop.closedDays.includes(weekday(date)), note: "" };
}

// What the agent sees: the shop with today's choices applied. Never save this back.
export function todayView(shop, now) {
  const t = todayOf(shop, now);
  const min = now.getHours() * 60 + now.getMinutes();
  const items = shop.items.flatMap((i) => {
    const today = t.items[i.name] ?? usualOn(i, t.date), hours = partHours(shop, i), over = !!hours && min >= mins(hours[1]);
    const full = { ...i, usual: i.inStock, today, hours, over: today && over, inStock: i.kind === "service" ? today || i.inStock : today && !over };
    return i.half == null ? [full] : [full, { ...full, name: `${i.name} (half plate)`, price: i.half, half: null, halfOf: i.name }];
  });
  const specials = t.specials.map((s) => ({ ...s, kind: "product", inStock: true, special: true }));
  return { ...shop, items: [...specials, ...items], closedToday: t.closed, todayNote: t.note };
}

export function patchToday(shop, b, now) {
  const current = todayOf(shop, now), t = structuredClone(current);
  const lastDay = shop.today && shop.today.date !== t.date ? shop.today : shop.lastDay;
  const known = (name) => shop.items.some((i) => i.name === name);
  let items = shop.items;
  if (b.reset) Object.assign(t, { items: {}, specials: [], closed: shop.closedDays.includes(weekday(t.date)), note: "" });
  if (b.repeat) {
    if (!lastDay) throw new Error("There is no earlier day to copy.");
    t.items = Object.fromEntries(Object.entries(lastDay.items).filter(([n]) => shop.items.some((i) => i.name === n && !i.days?.length)));
    t.specials = lastDay.specials.filter((s) => !known(s.name));
  }
  for (const [name, on] of Object.entries(b.items ?? {})) {
    if (!known(name)) throw new Error(`"${name}" is not on the list.`);
    t.items[name] = !!on;
  }
  if (b.addSpecial) {
    const name = str(b.addSpecial.name, 80), price = Number(b.addSpecial.price);
    if (!name) throw new Error("Type the name of the item.");
    if (str(b.addSpecial.price, 20) === "" || !Number.isFinite(price) || price < 0) throw new Error("Type the price.");
    if ([...shop.items, ...t.specials].some((i) => i.name.toLowerCase() === name.toLowerCase())) throw new Error(`${name} is already on the list.`);
    if (t.specials.length >= 20) throw new Error("There are already 20 specials today.");
    t.specials.push({ name, price });
  }
  if (b.removeSpecial) t.specials = t.specials.filter((s) => s.name !== b.removeSpecial);
  if ("closed" in b) t.closed = !!b.closed;
  if ("note" in b) t.note = str(b.note, 200);
  if (b.makeUsual) {
    const day = weekday(t.date);
    items = shop.items.map((i) => {
      const on = t.items[i.name] ?? usualOn(i, t.date);
      if (on === usualOn(i, t.date)) return i;
      if (!i.days?.length || !i.inStock) return { ...i, inStock: on };
      const days = on ? [...i.days, day].sort() : i.days.filter((d) => d !== day); // change this weekday only
      return days.length ? { ...i, days } : { ...i, inStock: false };
    });
    t.items = {};
  }
  return { ...shop, items, today: { ...t, set: true }, lastDay };
}
