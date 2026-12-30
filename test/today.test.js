import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { newShop } from "../src/shops.js";
import { startCall, callerSays } from "../src/agent.js";
import { patchToday, todayOf, todayView } from "../src/today.js";
import { systemPrompt } from "../src/claude.js";

const day = (n, h = 8) => () => new Date(2027, 0, n, h, 0);
function setup(type = "tiffin") {
  const db = openDb(":memory:"), id = db.add("shop", "", newShop(type)).id;
  return {
    db, id, set: (b, now = day(6)) => db.save("shop", patchToday(db.get("shop", id), b, now())),
    async call(lines, now = day(6)) {
      const c = db.save("call", { ...startCall(db, db.get("shop", id), "555-0142"), brain: "demo" });
      let r; for (const l of [lines].flat()) r = await callerSays(db, c.id, l, now);
      return r.transcript.at(-1).text;
    },
  };
}

test("dosa on and off this morning changes what the caller hears", async () => {
  const s = setup();
  assert.match(await s.call("do you have dosa today?"), /Yes, today we have Plain dosa for ₹40 and Masala dosa for ₹60/);
  s.set({ items: { "Plain dosa": false } });
  assert.doesNotMatch(await s.call("is there dosa"), /Plain/);
  s.set({ items: { "Masala dosa": false } });
  assert.match(await s.call("do you have dosa"), /don't have dosa today/);
  assert.match(await s.call("I want one masala dosa"), /isn't available today/);
  assert.match(await s.call("do you have dosa", day(7)), /Plain dosa/, "back to usual the next day");
});
test("asking for 2 dosa keeps the quantity", async () => {
  const s = setup();
  await s.call(["I want 2 dosa", "masala", "that's all", "Asha", "yes"]);
  assert.equal(s.db.list("order", s.id)[0].total, 120);
});
test("today's special can be ordered today only", async () => {
  const s = setup();
  s.set({ addSpecial: { name: "Neer dosa", price: 50 }, note: "Fresh until 11" });
  assert.match(await s.call("what's on the menu"), /Neer dosa.*Fresh until 11/);
  await s.call(["2 neer dosa", "no", "Ravi", "yes"]);
  assert.equal(s.db.list("order", s.id)[0].total, 100);
  assert.equal(todayView(s.db.get("shop", s.id), day(7)()).items.some((i) => i.name === "Neer dosa"), false);
  for (const x of [{ name: "Vada", price: 5 }, { name: "", price: 5 }, { name: "X", price: "" }, { name: "X", price: -1 }]) assert.throws(() => s.set({ addSpecial: x }));
});
test("usual, repeat and make usual", () => {
  const s = setup(), get = (d) => todayOf(s.db.get("shop", s.id), day(d)());
  assert.equal(get(6).set, false);
  s.set({ items: { Vada: false }, addSpecial: { name: "Neer dosa", price: 50 }, closed: true });
  s.set({ repeat: true }, day(7));
  assert.deepEqual([get(7).items.Vada, get(7).specials.length, get(7).closed], [false, 1, false]);
  s.set({ makeUsual: true }, day(7));
  assert.equal(s.db.get("shop", s.id).items.find((i) => i.name === "Vada").inStock, false);
  s.set({ items: { Vada: true } }, day(7)); s.set({ reset: true }, day(7));
  assert.deepEqual([get(7).set, get(7).items, get(7).specials], [true, {}, []]);
});
test("closed today: no orders, no slots today, tomorrow still bookable", async () => {
  const s = setup(); s.set({ closed: true });
  assert.match(await s.call("I want 1 vada"), /closed today/);
  const c = setup("salon"); c.set({ closed: true });
  assert.match(await c.call("haircut today at 5 pm"), /nothing free/);
  assert.match(await c.call("haircut tomorrow at 5 pm"), /What name/);
  const o = setup("salon"); o.set({ items: { Haircut: false } });
  assert.match(await o.call("haircut today at 5 pm"), /nothing free/);
  assert.match(await o.call("haircut tomorrow at 5 pm"), /What name/);
});
test("Claude is told about today too", () => {
  const s = setup(); s.set({ items: { "Plain dosa": false }, addSpecial: { name: "Neer dosa", price: 50 }, note: "Fresh until 11" });
  const p = systemPrompt(todayView(s.db.get("shop", s.id), day(6)()), day(6)());
  assert.match(p, /Plain dosa: ₹40 \(NOT AVAILABLE TODAY\)/); assert.match(p, /Neer dosa: ₹50 \(TODAY'S SPECIAL\)/); assert.match(p, /Fresh until 11/);
});
