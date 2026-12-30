import { cleanAsk } from "./ownercall.js";
// Starter templates. Every price, hour and answer here is sample data the owner edits.
const p = (name, price) => ({ name, price, kind: "product", inStock: true });
const s = (name, price, minutes) => ({ name, price, minutes, kind: "service", inStock: true });

export const TEMPLATES = {
  grocery: {
    label: "Grocery", sampleName: "Green Basket Grocery", open: "08:00", close: "21:00", closedDays: [], delivery: true,
    items: [p("Milk 1 litre", 60), p("Brown bread", 45), p("Eggs dozen", 84), p("Basmati rice 5 kg", 620), p("Sugar 1 kg", 48), { ...p("Paneer 200 g", 95), inStock: false }],
    faqs: [{ q: "What is the minimum order for delivery?", a: "The minimum order for delivery is 200." }],
    instructions: "Offer delivery for home orders.",
  },
  restaurant: {
    label: "Restaurant", sampleName: "Copper Pot Kitchen", open: "11:00", close: "22:30", closedDays: [], delivery: true,
    items: [p("Butter chicken", 320), p("Paneer tikka", 260), p("Garlic naan", 60), p("Veg biryani", 220), p("Mango lassi", 90), s("Table booking", 0, 90)],
    faqs: [{ q: "Do you have vegetarian or vegan food?", a: "Yes, we have a separate vegetarian menu." }],
    instructions: "Never promise a dish is allergy-safe. Send allergy questions to the owner.",
  },
  tiffin: {
    label: "Tiffin and snacks", sampleName: "Namma Tiffin Corner", open: "07:00", close: "21:00", closedDays: [], delivery: false,
    items: [p("Plain dosa", 40), p("Masala dosa", 60), p("Idli plate", 35), p("Vada", 20), p("Upma", 35), p("Filter coffee", 20)],
    faqs: [{ q: "Is your food pure vegetarian?", a: "Yes, everything here is vegetarian." }],
    instructions: "",
  },
  salon: {
    label: "Salon", sampleName: "Mirror Lane Salon", open: "10:00", close: "20:00", closedDays: [2], delivery: false,
    items: [s("Haircut", 300, 30), s("Hair colour", 1500, 90), s("Beard trim", 150, 15), s("Facial", 900, 60)],
    faqs: [{ q: "Can I walk in without an appointment?", a: "Walk-ins are welcome, but booked customers go first." }],
    instructions: "",
  },
  clinic: {
    label: "Clinic", sampleName: "Neem Tree Clinic", open: "09:00", close: "18:00", closedDays: [0], delivery: false,
    items: [s("Doctor consultation", 500, 20), s("Dental check-up", 600, 30), s("Follow-up visit", 300, 15)],
    faqs: [{ q: "What should I bring to my visit?", a: "Please bring your old reports and any medicines you take." }],
    instructions: "Never give medical advice or discuss test results.",
  },
  repair: {
    label: "Repair shop", sampleName: "FixPoint Mobile Repair", open: "10:00", close: "20:00", closedDays: [0], delivery: false,
    items: [s("Screen replacement", 1800, 60), s("Battery replacement", 900, 45), s("Device inspection", 100, 20), p("Charging cable", 250)],
    faqs: [{ q: "Is there a repair warranty?", a: "Repairs have a 90 day warranty on the replaced part." }],
    instructions: "Say that the final repair price depends on inspection.",
  },
  other: {
    label: "Other shop", sampleName: "My Shop", open: "09:00", close: "20:00", closedDays: [0], delivery: false,
    items: [p("Sample product", 100), s("Sample visit", 0, 30)], faqs: [], instructions: "",
  },
};

export function newShop(type, name) {
  const { label, sampleName, ...t } = structuredClone(TEMPLATES[type] ?? TEMPLATES.other);
  return { ...t, type: TEMPLATES[type] ? type : "other", name: name || sampleName, currency: "₹", language: "en-IN", address: "12 Market Road (sample address)" };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v, max) => String(v ?? "").trim().slice(0, max);

// Accept only known fields from the owner's form.
export function cleanShop(old, x) {
  const open = str(x.open, 5), close = str(x.close, 5);
  if (!TIME.test(open) || !TIME.test(close) || open >= close) throw new Error("Closing time must be after opening time.");
  const breakStart = str(x.breakStart, 5), breakEnd = str(x.breakEnd, 5);
  if (breakStart || breakEnd) {
    if (!TIME.test(breakStart) || !TIME.test(breakEnd) || !(open < breakStart && breakStart < breakEnd && breakEnd < close)) throw new Error("Check the break: fill both times, between opening and closing.");
  }
  const name = str(x.name, 80);
  if (!name) throw new Error("The shop needs a name.");
  const items = (x.items ?? []).slice(0, 200).map((i) => {
    const blank = (v) => v == null || String(v).trim() === "";
    const price = i.kind !== "service" && blank(i.price) ? null : Number(i.price), half = blank(i.half) ? null : Number(i.half), minutes = Number(i.minutes || 30);
    if (!str(i.name, 80)) throw new Error("Every item needs a name.");
    if ([price, half].some((v) => v !== null && (!Number.isFinite(v) || v < 0))) throw new Error(`Check the price of ${str(i.name, 80)}.`);
    const base = { name: str(i.name, 80), price, kind: i.kind === "service" ? "service" : "product", inStock: i.inStock !== false };
    if (base.kind === "product") {
      if (half !== null) base.half = half;
      const days = [...new Set((i.days ?? []).map(Number))].filter((d) => d >= 0 && d <= 6).sort();
      if (days.length && days.length < 7) base.days = days;
      if (["morning", "evening"].includes(i.part)) base.part = i.part;
    }
    if (base.kind === "service") {
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 600) throw new Error(`Check the minutes for ${base.name}.`);
      base.minutes = minutes;
    }
    return base;
  });
  if (new Set(items.map((i) => i.name.toLowerCase())).size !== items.length) throw new Error("Two items have the same name.");
  return {
    ...old, name, open, close, breakStart, breakEnd, items, delivery: !!x.delivery,
    closedDays: [...new Set((x.closedDays ?? []).map(Number))].filter((d) => d >= 0 && d <= 6),
    currency: str(x.currency, 4), language: str(x.language, 8) || "en-IN", address: str(x.address, 200),
    instructions: str(x.instructions, 2000), ask: cleanAsk(x.ask, open, close),
    faqs: (x.faqs ?? []).slice(0, 200).map((f) => ({ q: str(f.q, 300), a: str(f.a, 600) })).filter((f) => f.q && f.a),
  };
}
