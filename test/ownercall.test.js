import test from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { newShop, cleanShop } from "../src/shops.js";
import { patchToday, todayOf, todayView } from "../src/today.js";
import { tick, isDue, ringOwner, answerOwner, ownerSays, parseList, askOf } from "../src/ownercall.js";
import { endCall } from "../src/agent.js";

const at = (h, m = 0, s = 0) => new Date(2027, 0, 6, h, m, s);
function setup(ask = {}) {
  const db = openDb(":memory:"), id = db.add("shop", "", { ...newShop("tiffin"), ask: { language: "en", ...ask } }).id;
  const shop = () => db.get("shop", id), calls = () => db.list("call", id);
  const talk = (...lines) => {
    const c = answerOwner(db, ringOwner(db, shop(), at(8)).id);
    let r; for (const l of lines) r = ownerSays(db, c.id, l, at(8));
    return r;
  };
  return { db, id, shop, calls, talk, today: () => todayOf(shop(), at(9)) };
}

test("rings at the chosen time, retries once, then stops", () => {
  const s = setup({ time: "07:30" });
  tick(s.db, at(7, 29)); assert.equal(s.calls().length, 0);
  tick(s.db, at(7, 30)); assert.equal(s.calls().length, 1);
  tick(s.db, at(7, 30, 30)); assert.equal(s.calls()[0].status, "ringing");
  tick(s.db, at(7, 31)); assert.equal(s.calls()[0].status, "missed"); assert.equal(s.calls().length, 1);
  tick(s.db, at(7, 40)); assert.equal(s.calls().length, 2);
  tick(s.db, at(7, 42)); tick(s.db, at(9)); assert.equal(s.calls().length, 2);
});
test("no call when the list is done, the feature is off, or the shop is closed", () => {
  const s = setup();
  assert.equal(isDue(s.db, s.shop(), at(8)), true);
  assert.equal(isDue(s.db, s.shop(), at(21)), false, "after closing");
  assert.equal(isDue(s.db, { ...s.shop(), closedDays: [3] }, at(8)), false, "Wednesday off");
  assert.equal(isDue(s.db, { ...s.shop(), ask: { on: false } }, at(8)), false);
  s.db.save("shop", patchToday(s.shop(), {}, at(6)));
  assert.equal(isDue(s.db, s.shop(), at(8)), false);
});
test("nothing is saved before the owner says yes", () => {
  const s = setup();
  const r = s.talk("no dosa and vada");
  assert.match(r.transcript.at(-1).text, /No Plain dosa, Masala dosa, Vada today/);
  assert.equal(s.today().set, false);
  endCall(s.db, r.id);
  assert.equal(s.today().set, false);
});
test("English: items off, then a special", () => {
  const s = setup();
  const r = s.talk("we have everything except masala dosa", "yes", "neer dosa 50 rupees", "yes", "no");
  assert.equal(r.status, "ended");
  assert.deepEqual([s.today().set, s.today().items["Masala dosa"], s.today().items["Plain dosa"]], [true, false, true]);
  assert.deepEqual(s.today().specials, [{ name: "Neer dosa", price: 50 }]);
  assert.equal(todayView(s.shop(), at(9)).items.find((i) => i.name === "Masala dosa").inStock, false);
});
test("Kannada: the same call", () => {
  const s = setup({ language: "kn" });
  const r = s.talk("ಮಸಾಲೆ ದೋಸೆ, ವಡೆ ಇಲ್ಲ", "ಹೌದು", "ನೀರ್ ದೋಸೆ ೫೦ ರೂಪಾಯಿ", "ಸರಿ", "ಇಲ್ಲ");
  assert.equal(r.status, "ended");
  const { items, specials } = s.today();
  assert.deepEqual([items["Masala dosa"], items.Vada, items["Plain dosa"], items["Idli plate"]], [false, false, true, true]);
  assert.deepEqual(specials, [{ name: "Neer dosa", price: 50 }]);
});
test("Kannada: usual, holiday, only, and one by one", () => {
  let s = setup({ language: "kn" });
  s.talk("ಎಲ್ಲ ಎಂದಿನಂತೆ ಇದೆ", "ಸರಿ", "ಇಲ್ಲ");
  assert.equal(s.today().set, true); assert.ok(Object.values(s.today().items).every(Boolean));
  for (const line of ["ವಡೆ ಬಿಟ್ಟು ಎಲ್ಲ ಎಂದಿನಂತೆ ಇದೆ", "ವಡೆ ಇಲ್ಲ, ಉಳಿದದ್ದು ಎಂದಿನಂತೆ"]) {
    s = setup({ language: "kn" }); s.talk(line, "ಸರಿ", "ಇಲ್ಲ");
    assert.deepEqual(Object.entries(s.today().items).filter(([, v]) => !v).map(([k]) => k), ["Vada"], line);
  }
  s = setup({ language: "kn" }); s.talk("ಇವತ್ತು ಅಂಗಡಿ ರಜೆ", "ಹೌದು"); assert.equal(s.today().closed, true);
  s = setup({ language: "kn" }); s.talk("ಇವತ್ತು ರಜೆ ಇಲ್ಲ"); assert.equal(s.today().closed, false);
  s = setup({ language: "kn" }); s.talk("ಇಡ್ಲಿ ಮತ್ತು ಕಾಫಿ ಮಾತ್ರ ಇದೆ", "ಹೌದು", "ಇಲ್ಲ");
  assert.deepEqual(Object.entries(s.today().items).filter(([, v]) => v).map(([k]) => k), ["Idli plate", "Filter coffee"]);
  s = setup({ language: "kn" }); s.talk("ಇಲ್ಲ", "ಇದೆ", "ಇಲ್ಲ", "ಇದೆ", "ಇದೆ", "ಇದೆ", "ಇದೆ", "ಹೌದು", "ಇಲ್ಲ");
  assert.deepEqual(Object.entries(s.today().items).filter(([, v]) => !v).map(([k]) => k), ["Masala dosa"]);
});
test("a correction at read-back is used, and unclear answers end safely", () => {
  let s = setup(); s.talk("no vada", "no, no upma", "yes", "no");
  assert.deepEqual([s.today().items.Vada, s.today().items.Upma], [false, false]);
  s = setup(); const r = s.talk("hmm", "blah", "purple");
  assert.equal(r.status, "ended"); assert.equal(s.today().set, false);
  assert.equal(parseList(s.shop(), "dosa"), null);
  s = setup(); s.talk("all there", "yes", "vada 20", "yes", "no"); assert.equal(s.today().specials.length, 0);
});
test("settings are checked", () => {
  const s = newShop("tiffin");
  assert.equal(askOf(s).on, true);
  assert.equal(cleanShop(s, { ...s, ask: { on: false, time: "06:30", phone: "+91 98765 43210" } }).ask.phone, "+919876543210");
  for (const ask of [{ phone: "abc" }, { time: "23:00" }, { time: "7" }]) assert.throws(() => cleanShop(s, { ...s, ask }));
});
