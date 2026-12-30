import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { newShop, cleanShop } from "../src/shops.js";
import { startCall, callerSays } from "../src/agent.js";
import { patchToday, todayOf, todayView, usualOn } from "../src/today.js";
import { ringOwner, answerOwner, ownerSays } from "../src/ownercall.js";
import { systemPrompt } from "../src/claude.js";

const M = (name, extra = {}) => ({ name, price: 40, half: 30, part: "morning", kind: "product", inStock: true, ...extra });
const E = (name, price, half) => ({ name, price, half, part: "evening", kind: "product", inStock: true });
const ITEMS = [M("Palav", { days: [1, 3, 5] }), M("Vangi bath", { days: [2, 4, 6] }), M("Idli"), M("Vada", { price: 5, half: "" }), M("Bisi bele bath"),
  E("Gobi", 60, 35), E("Fried rice", 60), E("Noodles", 60), E("Gobi fried rice", ""), E("Gobi noodles", null)];
// 2027-01-06 is a Wednesday.
const at = (d, h, m = 0) => new Date(2027, 0, d, h, m);
function setup() {
  const s = newShop("tiffin"), db = openDb(":memory:");
  const id = db.add("shop", "", cleanShop(s, { ...s, open: "07:00", breakStart: "10:00", breakEnd: "17:00", close: "21:30", closedDays: [0], items: ITEMS, faqs: [], address: "" })).id;
  const shop = () => db.get("shop", id);
  return { db, id, shop, set: (b, now) => db.save("shop", patchToday(shop(), b, now)), order: () => db.list("order", id)[0],
    async say(lines, now) { const c = db.save("call", { ...startCall(db, shop(), "1"), brain: "demo" }); let r; for (const l of [lines].flat()) r = await callerSays(db, c.id, l, () => now); return r.transcript.at(-1).text; } };
}

test("palav and vangi bath change by weekday", async () => {
  const s = setup();
  assert.match(await s.say("do you have pulao today", at(6, 8)), /Palav is ₹40 for a full plate and ₹30 for a half plate/);
  assert.match(await s.say("do you have vangibath", at(6, 8)), /isn't available today. We make it on Tuesday, Thursday and Saturday/);
  assert.match(await s.say("do you have pulao", at(7, 8)), /Palav isn't available today/);
  assert.match(await s.say("I want 1 idli", at(10, 8)), /closed today/, "Sunday");
});
test("full and half plates get the right prices", async () => {
  const s = setup();
  await s.say(["2 palav and 1 half plate idli", "5 vada", "no", "Asha", "yes"], at(6, 8));
  assert.deepEqual(s.order().items.map((i) => [i.name, i.quantity, i.price]), [["Palav", 2, 40], ["Idli (half plate)", 1, 30], ["Vada", 5, 5]]);
  assert.equal(s.order().total, 135);
  assert.match(await s.say("half noodles", at(6, 18)), /only as a full plate, for ₹60/);
});
test("long names are one item, and a missing price is never guessed", async () => {
  const s = setup();
  await s.say(["1 fried rice and 1 half gobi", "no", "Ravi", "yes"], at(6, 18));
  assert.equal(s.order().total, 95);
  const line = await s.say("I want 1 gobi fried rice", at(6, 18));
  assert.match(line, /don't have the price of Gobi fried rice yet/); assert.doesNotMatch(line, /I have 1/);
  assert.match(await s.say("how much is gobi noodles", at(6, 18)), /don't have its price/);
});
test("morning items end, evening items can be ordered ahead", async () => {
  const s = setup();
  assert.match(await s.say("do you have idli", at(6, 18)), /Idli is over for today. We make it from 7 AM to 10 AM/);
  assert.match(await s.say(["1 noodles", "no", "Asha", "yes"], at(6, 8)), /We open at 5 PM/);
  assert.match(await s.say("what is on the menu", at(6, 8)), /We have Palav, Idli, Vada and Bisi bele bath today. From 5 PM we have Gobi/);
});
test("the owner's day keeps the weekday plan", () => {
  const s = setup(), thu = "2027-01-07", get = (n) => s.shop().items.find((i) => i.name === n);
  s.set({ items: { Palav: true } }, at(7, 6)); s.set({ makeUsual: true }, at(7, 6));
  assert.deepEqual(get("Palav").days, [1, 3, 4, 5]); assert.deepEqual(get("Vangi bath").days, [2, 4, 6]);
  assert.equal(usualOn(get("Vangi bath"), thu), true);
  const x = setup(), c = answerOwner(x.db, ringOwner(x.db, x.shop(), at(6, 7)).id);
  for (const l of ["ಪಲಾವ್ ಇಲ್ಲ", "ಹೌದು", "ಇಲ್ಲ"]) ownerSays(x.db, c.id, l, at(6, 7));
  const t = todayOf(x.shop(), at(6, 8)); assert.deepEqual([t.items.Palav, t.items["Vangi bath"], t.items.Idli], [false, false, true]);
  x.set({ repeat: true }, at(7, 7)); assert.equal(todayView(x.shop(), at(7, 8)).items.find((i) => i.name === "Vangi bath").inStock, true);
  assert.equal(todayOf(x.shop(), at(10, 8)).closed, true);
  assert.match(systemPrompt(todayView(x.shop(), at(6, 8)), at(6, 8)), /Gobi fried rice: PRICE NOT SET/);
});
test("a real microphone test: misheard palav, then an order after a call-back offer", async () => {
  const s = setup();
  assert.match(await s.say("I want to play Palau.", at(7, 8)), /Palav isn't available today/);
  assert.match(await s.say(["is parking free there", "Yes, I need one plate idli."], at(7, 8)), /I have 1 Idli/);
  assert.match(await s.say(["is parking free there", "yes"], at(7, 8)), /What's your name/);
  assert.match(await s.say("two half Italy and one Wada", at(7, 8)), /2 Idli \(half plate\)/);
  assert.match(await s.say("one Kobe noodles", at(7, 18)), /Gobi noodles/);
});
