// The only ways an agent can change anything. All checks and prices live here,
// so neither AI brain can invent a price, a product or a free slot.
const pad = (n) => String(n).padStart(2, "0");
export const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const weekday = (date) => new Date(date + "T00:00:00Z").getUTCDay();
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const validDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().startsWith(s);
const need = (v, what) => {
  const x = String(v ?? "").trim().slice(0, 300);
  if (!x || /^\W*(not (provided|given|known|specified)|unknown|n\/?a|none|null|customer|guest)\W*$/i.test(x)) throw new Error(`Ask the caller for ${what}.`);
  return x;
};

// A shop may close in the middle of the day: 07:00-10:00 and 17:00-21:30.
export const hoursOf = (shop) => (shop.breakStart ? [[shop.open, shop.breakStart], [shop.breakEnd, shop.close]] : [[shop.open, shop.close]]);
// The next opening time today, or null when open now or finished for the day.
export function opensNext(shop, now) {
  const n = now.getHours() * 60 + now.getMinutes(), h = hoursOf(shop);
  return h.some(([a, b]) => n >= mins(a) && n < mins(b)) ? null : h.find(([a]) => n < mins(a))?.[0] ?? null;
}

export function makeActions(db, shop, call, now = () => new Date()) {
  const find = (name, kind) => {
    const item = shop.items.find((i) => i.kind === kind && i.name.toLowerCase() === String(name).trim().toLowerCase());
    if (!item) throw new Error(`"${name}" is not on this shop's list.`);
    if (!item.inStock) throw new Error(item.over ? `${item.name} is over for today.` : `${item.name} is not available today.`);
    return item;
  };
  // One order and one booking per call: a change of mind replaces the earlier one.
  const upsert = (kind, doc) => {
    const old = db.list(kind, shop.id).find((r) => r.callId === call.id && r.status === "new");
    const full = { ...doc, callId: call.id, phone: call.from, status: "new" };
    return old ? db.save(kind, { ...full, id: old.id, at: old.at }) : db.add(kind, shop.id, full);
  };

  const slots = (date, service) => {
    if (!validDate(date)) throw new Error("The date must look like 2027-01-31.");
    const item = find(service, "service");
    const n = now(), today = dayStr(n);
    if (date < today) throw new Error("That date is in the past.");
    if (date > dayStr(new Date(n.getTime() + 60 * 864e5))) throw new Error("Bookings open 60 days ahead.");
    if (shop.closedDays.includes(weekday(date)) || (date === today && shop.closedToday)) return [];
    if (!((date === today ? item.today : item.usual) ?? item.inStock)) return [];
    const taken = db.list("booking", shop.id).filter((b) => b.date === date && b.status !== "cancelled" && b.callId !== call.id);
    const free = [];
    for (const [from, to] of hoursOf(shop)) for (let m = mins(from); m + item.minutes <= mins(to); m += 15) {
      if (date === today && m <= n.getHours() * 60 + n.getMinutes()) continue;
      if (taken.every((b) => m + item.minutes <= mins(b.time) || m >= mins(b.time) + b.minutes)) free.push(hhmm(m));
    }
    return free;
  };

  const sum = (lines) => lines.reduce((t, l) => t + l.price * l.quantity, 0), keyOf = (lines) => lines.map((l) => `${l.name}*${l.quantity}`).sort().join("|");
  const priced = (items) => {
    if (shop.closedToday) throw new Error("The shop is closed today. Offer to take a message.");
    if (!items?.length) throw new Error("The order has no items.");
    let later = "";
    const lines = items.map(({ name, quantity }) => {
      const item = find(name, "product");
      if (item.price == null) throw new Error(`The price of ${item.name} is not set. Offer to take a message for the owner.`);
      if (item.hours && now().getHours() * 60 + now().getMinutes() < mins(item.hours[0]) && item.hours[0] > later) later = item.hours[0];
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new Error(`Check the quantity of ${item.name}.`);
      return { name: item.name, quantity, price: item.price };
    });
    return { lines, later };
  };

  return {
    check_slots: ({ date, service }) => ({ date, day: validDate(date) ? DAYS[weekday(date)] : "", free_times: slots(date, service) }),
    price_order({ items }) {
      const { lines } = priced(items), total = sum(lines);
      call.quote = { key: keyOf(lines), total, turn: call.transcript.length };
      return { ok: true, items: lines.map((l) => ({ ...l, line_total: l.price * l.quantity })), total };
    },
    place_order({ customer_name, items, fulfilment, address, notes }) {
      const { lines, later } = priced(items);
      // The Sarvam brain once said a wrong total aloud, so there the caller must first hear the real one.
      if (call.brain === "sarvam" && (call.quote?.key !== keyOf(lines) || call.quote.turn >= call.transcript.length)) throw new Error("Not saved. First call price_order with these items, tell the caller the items and that total, and wait for a yes.");
      if (fulfilment === "delivery" && !shop.delivery) throw new Error("This shop does not deliver. Offer pickup.");
      const order = upsert("order", {
        customer: need(customer_name, "a name"), items: lines, fulfilment: fulfilment === "delivery" ? "delivery" : "pickup",
        address: fulfilment === "delivery" ? need(address, "the delivery address") : "", notes: String(notes ?? "").slice(0, 300),
        total: sum(lines),
      });
      const opens = [opensNext(shop, now()) ?? "", later].sort().at(-1);
      return { ok: true, total: order.total, items: lines, ...(opens && { shop_opens_at: opens, note: "Tell the caller the order will be ready after this time." }) };
    },
    book_appointment({ customer_name, service, date, time }) {
      const item = find(service, "service"), free = slots(date, service);
      if (!free.includes(time)) {
        const near = free.sort((a, b) => Math.abs(mins(a) - mins(time)) - Math.abs(mins(b) - mins(time))).slice(0, 3).sort();
        throw new Error(near.length ? `That time is not free. Nearest free times: ${near.join(", ")}.` : "There are no free times that day.");
      }
      upsert("booking", { customer: need(customer_name, "a name"), service: item.name, minutes: item.minutes, date, time });
      return { ok: true, service: item.name, date, day: DAYS[weekday(date)], time };
    },
    take_message({ customer_name, reason, urgent }) {
      upsert("message", { customer: need(customer_name, "a name"), reason: need(reason, "the reason"), urgent: !!urgent });
      return { ok: true, note: "The owner has this message." };
    },
    log_unknown_question({ question }) {
      const q = need(question, "the question");
      const known = shop.items.find((i) => i.kind === "product" && q.toLowerCase().includes(i.name.toLowerCase()));
      if (known && /\b(serve|sell|have|get|available|price|cost)\b/i.test(q)) throw new Error(`Not logged: ${known.name} is on the list, so answer from the list.`);
      const same = db.list("question", shop.id).find((r) => r.status === "new" && r.question.toLowerCase() === q.toLowerCase());
      if (same) db.save("question", { ...same, count: same.count + 1 });
      else db.add("question", shop.id, { question: q, count: 1, callId: call.id, status: "new" });
      return { ok: true };
    },
  };
}
