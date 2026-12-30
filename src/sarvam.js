// Sarvam: Indian-language ears (speech to text), brain (chat with tools) and voice (text to speech), all with one key.
// Written against https://docs.sarvam.ai (read 31 December 2026).
import { readFileSync } from "node:fs";
import { TOOLS, systemPrompt } from "./claude.js";

const BASE = () => process.env.SARVAM_URL || "https://api.sarvam.ai";
let keyFile = "";
export const useKeyFile = (path) => { keyFile = path; };
// Read each time, so the owner can paste the key while the app is running. The key never goes to the browser or a log.
function key() {
  if (process.env.SARVAM_API_KEY) return process.env.SARVAM_API_KEY;
  try { return readFileSync(keyFile, "utf8").match(/^\s*SARVAM_API_KEY[ \t]*=[ \t]*["']?([^\s"'#]+)/m)?.[1] ?? ""; } catch { return ""; }
}
export const sarvamReady = () => !!key();

const WHY = { 401: "Sarvam did not accept the key. Check SARVAM_API_KEY in the .env file.", 402: "The Sarvam credit is used up.", 429: "Sarvam is busy. Try again in a moment." };
WHY[403] = WHY[401];
const problem = (status, detail) => Object.assign(new Error(WHY[status] ?? `Sarvam had a problem (${status}). ${detail ?? ""}`.trim().slice(0, 300)), { notice: true });

async function post(path, body, ms) {
  let res;
  try {
    res = await fetch(BASE() + path, { method: "POST", headers: { "content-type": "application/json", "api-subscription-key": key() }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  } catch (e) { throw problem(e.name === "TimeoutError" ? "too slow" : "no connection"); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw problem(res.status, json.error?.message);
  return json;
}

const str = { type: "string" };
const fn = (name, description, properties) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false } } });
const given = (names) => TOOLS.filter((x) => names.includes(x.name)).map(({ name, description, input_schema }) => ({ type: "function", function: { name, description, parameters: input_schema } }));
// Fewer choices for the model means fewer slips: only what this shop needs, and no delivery question where there is no delivery.
const toolsFor = (shop) => [
  fn("price_order", "Work out the caller's whole order and its total. Call it whenever the caller names or changes items, with every item in the order. It does not place the order.", {
    items: { type: "array", items: { type: "object", properties: { name: { ...str, description: "Exact English name from the list, without (half plate)" }, quantity: { type: "integer" }, plate: { type: "string", enum: ["full", "half", "not said"], description: "What the caller said. Never guess." } }, required: ["name", "quantity", "plate"], additionalProperties: false } },
  }),
  fn("place_order", "Place the order that price_order worked out. Call it as soon as the caller has given a name and said yes to the total.", { customer_name: str, ...(shop.delivery && { fulfilment: { type: "string", enum: ["pickup", "delivery"] }, address: { ...str, description: "Empty for pickup" } }), notes: { ...str, description: "Special wishes, or empty" } }),
  ...given(["take_message", "log_unknown_question", ...(shop.items.some((x) => x.kind === "service") ? ["check_slots", "book_appointment"] : [])]),
];

const SAID_FULL = /full|ಫುಲ್|ಪೂರ್ಣ|ಪೂರ್ತಿ|फुल|पूर/i;
function orderTools(shop, call, actions) {
  return {
    ...actions,
    price_order({ items }) {
      const lines = (items ?? []).map(({ name, quantity, plate }) => {
        const base = String(name).replace(/\s*\(half plate\)\s*$/i, "").trim(), same = (i) => i.kind === "product" && i.name.toLowerCase();
        const half = shop.items.find((i) => i.kind === "product" && i.halfOf?.toLowerCase() === base.toLowerCase());
        if (plate === "half" || /half plate/i.test(name)) {
          if (half) return { name: half.name, quantity };
          if (shop.items.some((i) => same(i) === base.toLowerCase())) throw new Error(`${base} has no half plate. These have one: ${shop.items.filter((i) => i.halfOf).map((i) => i.halfOf).join(", ") || "none"}. If the caller meant one of these, use it; otherwise tell the caller.`);
        }
        const asked = (call.asked ??= []);
        if (half && !asked.includes(base) && (plate !== "full" || !call.transcript.some((t) => t.who === "caller" && SAID_FULL.test(t.text)))) { asked.push(base); throw new Error(`Ask the caller: full plate or half plate of ${base}?`); }
        return { name: base, quantity };
      });
      const out = actions.price_order({ items: lines });
      call.quote.items = lines; call.saved = false;
      return { ...out, next: call.customer ? "Say the items and total, and ask whether to place the order." : "Say the items and total, and ask the caller's name." };
    },
    place_order({ customer_name, fulfilment, address, notes }) {
      if (!call.quote?.items) throw new Error("Call price_order first.");
      const out = actions.place_order({ customer_name, items: call.quote.items, fulfilment: fulfilment ?? "pickup", address: address ?? "", notes });
      call.customer = customer_name; call.saved = true;
      return out;
    },
  };
}

const NAMES = { "kn-IN": "Kannada", "hi-IN": "Hindi", "te-IN": "Telugu", "ta-IN": "Tamil", "ml-IN": "Malayalam", "en-IN": "English" };
// A short reply such as "ok" or a name does not change the language of the call.
function setLanguage(call, text) {
  const l = languageOf(text), words = text.trim().split(/\s+/).length;
  if (l !== "en-IN" || words > 2) call.lang = l;
  call.lang ??= languageOf(call.transcript[0].text);
}
const KANNADA = `For Kannada use simple, everyday spoken Kannada in Kannada script, as shopkeepers in Tumakuru talk, and write dish names in Kannada script too (ಪೂರಿ, ಗೋಬಿ ನೂಡಲ್ಸ್, ಫುಲ್ ಪ್ಲೇಟ್, ಹಾಫ್ ಪ್ಲೇಟ್). Say "ಆರ್ಡರ್ ಹಾಕಲಾ?", not "save".`;
const stateOf = (call, shop) => `

RIGHT NOW
Answer only in ${NAMES[call.lang]}, whatever language was used before. ${call.lang === "kn-IN" ? KANNADA : ""}
Dishes you may offer today: ${shop.items.filter((i) => i.kind === "product" && i.inStock && !i.halfOf).map((i) => i.name).join(", ") || "none"}. Name no other dish as available today.
Only these have a half plate: ${shop.items.filter((i) => i.halfOf && i.inStock).map((i) => i.halfOf).join(", ") || "none"}. Don't mention plate sizes for the others.
Order in this call: ${!call.quote?.items ? "none yet" : `${call.quote.items.map((l) => `${l.quantity} x ${l.name}`).join(", ")}, total ${call.quote.total}. ${call.saved ? "PLACED. Don't ask about it again unless the caller changes it." : "NOT placed yet. Once the caller has given a name and agreed, call place_order now; never ask the same thing twice."}`}`;
const STYLE = `

Language: answer in the language given under RIGHT NOW. When asked for a dish by name, answer only about that dish. In tools, always use the exact English names from the list.
The caller's words come from speech recognition. If a word is close to an item on the list, take it as that item, and check it when you read the order back. If you really can't tell, ask again.
Never say an order, booking or message is saved unless its tool returned ok in this call.
Taking an order: call price_order as soon as items are named; say the items and total and ask the name; then ask whether to place it; after a yes, call place_order. A name given together with a yes is enough. "Gobi", "Gobi fried rice" and "Gobi noodles" are three different dishes. Never add up or guess an amount yourself.
Write every amount in digits before the word for rupees: "60 ರೂಪಾಯಿ", "60 rupees".
If a dish is not on the list, just say it isn't available and name one or two things that are. Don't call log_unknown_question for dishes. Say the owner will be told only if a tool did that in this turn.
One or two short sentences and only one question each time.`;

// Every amount the agent speaks must be one the shop or a tool gave. A model can slip; this check does not.
const MONEY = /(?:₹|\brs\.?)\s*(\d[\d,]*)|(\d[\d,]*)\s*[-/]?\s*(?:ರೂ|rupee|rs\b|रुप|రూ|ரூ|രൂ)/gi, WORD = /ರೂಪಾಯಿ|rupees?|रुपय|రూపాయ|ரூபாய்|രൂപ/gi;
const PLACED = /(ಆರ್ಡರ್[^.?!]*(ಆಗಿದೆ|ಆಯಿತು|ಆಯ್ತು|ಹಾಕಲಾಗಿದೆ|ಹಾಕಿದ್ದೇನೆ|ಹಾಕಿದೆ|ಉಳಿಸಲಾಗಿದೆ)(?!\s*ಇಲ್ಲ))|order (is|has been|was) (placed|confirmed|saved|booked)|(placed|confirmed|saved) your order/i;
export function wrongMoney(reply, call) {
  if (!call.saved && PLACED.test(reply)) return "it says the order is placed, but place_order has not returned ok";
  const known = new Set((JSON.stringify([call.system, call.history.filter((h) => h.role === "tool").map((h) => h.content)]).replace(/(\d),(?=\d{2,3}\b)/g, "$1").match(/\d+/g) ?? []).map(Number));
  const said = [...reply.matchAll(MONEY)].map((m) => Number((m[1] ?? m[2]).replace(/,/g, "")));
  if (said.some((n) => !known.has(n))) return "an amount in it is not from the list or from price_order";
  return (reply.match(WORD) ?? []).length > said.length ? "an amount in it is not written in digits" : "";
}

// call.history is append-only and call.system is frozen for the whole call.
export async function sarvamTurn(shop, call, text, actions, now) {
  call.system ??= systemPrompt(shop, now) + STYLE;
  call.history ??= [{ role: "user", content: "(The call connects.)" }, { role: "assistant", content: call.transcript[0].text }];
  call.history.push({ role: "user", content: text });
  setLanguage(call, text);
  const tools = toolsFor(shop);
  actions = orderTools(shop, call, actions);
  let note = "";
  for (let step = 0; step < 8; step++) {
    const res = await post("/v2/chat/completions", { model: process.env.SARVAM_MODEL || "sarvam-105b-conversations", messages: [{ role: "system", content: call.system + stateOf(call, shop) }, ...call.history, ...(note ? [{ role: "user", content: note }] : [])], tools, tool_choice: "auto", temperature: 0.2, max_tokens: 600 }, 20_000);
    const m = res.choices?.[0]?.message ?? {};
    if (!m.tool_calls?.length) {
      const reply = String(m.content ?? "").replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim() || "Sorry, could you say that again?";
      const wrong = wrongMoney(reply, call) || (languageOf(reply) !== call.lang && `it is not in ${NAMES[call.lang]}`);
      if (wrong) {
        if (note && !wrong.startsWith("it is not in")) { call.history.push({ role: "assistant", content: SORRY[languageOf(reply)] ?? SORRY["en-IN"] }); return call.history.at(-1).content; }
        if (note) { call.history.push({ role: "assistant", content: reply }); return reply; }
        note = `(Note from the app, not from the caller: your answer "${reply}" was not spoken, because ${wrong}. Call price_order if you need a total, then answer the caller again in ${NAMES[call.lang]}.)`;
        continue;
      }
      call.history.push({ role: "assistant", content: reply });
      return reply;
    }
    call.history.push({ role: "assistant", content: m.content ?? null, tool_calls: m.tool_calls });
    for (const c of m.tool_calls) {
      let out;
      try {
        if (!Object.hasOwn(actions, c.function.name)) throw new Error("Unknown tool.");
        out = actions[c.function.name](JSON.parse(c.function.arguments || "{}"));
      } catch (e) { out = { ok: false, error: e.message }; }
      call.history.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(out) });
    }
  }
  throw new Error("Too many steps in one turn");
}

const SORRY = { "kn-IN": "ಕ್ಷಮಿಸಿ, ಸರಿಯಾಗಿ ಲೆಕ್ಕ ಹಾಕೋಣ. ಏನೇನು, ಎಷ್ಟೆಷ್ಟು ಬೇಕು ಇನ್ನೊಮ್ಮೆ ಹೇಳಿ.", "en-IN": "Sorry, let me add that up properly. Please tell me the items and quantities once more." };
const SCRIPTS = [[/[\u0C80-\u0CFF]/, "kn-IN"], [/[\u0900-\u097F]/, "hi-IN"], [/[\u0C00-\u0C7F]/, "te-IN"], [/[\u0B80-\u0BFF]/, "ta-IN"], [/[\u0D00-\u0D7F]/, "ml-IN"]];
export const languageOf = (text) => SCRIPTS.find(([re]) => re.test(text))?.[1] ?? "en-IN";

export async function sarvamVoice(text) {
  text = String(text ?? "").trim().slice(0, 600);
  if (!text) throw new Error("Nothing to say.");
  const r = await post("/text-to-speech", { text, language_code: languageOf(text), model: "bulbul:v4-flash", speaker: process.env.SARVAM_VOICE || "sahana_kn_customer", enable_preprocessing: true, speech_sample_rate: 24000 }, 15_000);
  return Buffer.concat(r.audios.map((a) => Buffer.from(a, "base64")));
}

// One open ear per call: sound goes in with hear(), events come out through tell().
const ears = new Map();
const LIMIT = 15 * 60_000; // a forgotten call must not use up the credit
export function openEar(callId, shop, tell) {
  closeEar(callId);
  const names = [...new Set(shop.items.map((i) => i.name.slice(0, 64)))].slice(0, 50);
  const q = new URLSearchParams({ model: "saaras:v4", language_code: "auto", mode: "codemix", stream_type: "fast", encoding: "linear16", sample_rate: "16000", silence_duration_ms: "500", keyterms: JSON.stringify(names) });
  const ws = new WebSocket(`${BASE().replace(/^http/, "ws")}/speech-to-text-realtime/ws?${q}`, [`api-subscription-key.${key()}`]);
  const ear = { ws, early: [], timer: setTimeout(() => { tell({ type: "error", message: "The call was too long, so the microphone was closed." }); closeEar(callId); }, LIMIT) };
  ears.set(callId, ear);
  ws.onopen = () => { for (const b of ear.early.splice(0)) sendSound(ws, b); };
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.event === "vad.speech_start") tell({ type: "start", n: m.utterance_idx });
    else if (m.event === "transcript.partial") tell({ type: "partial", n: m.utterance_idx, text: m.text });
    else if (m.event === "transcript.final") tell({ type: "final", n: m.utterance_idx, text: m.text, language: m.language });
    else if (m.event === "error" && m.is_fatal) { ear.told = true; tell({ type: "error", message: problem(m.status_code ?? m.code, m.message).message }); }
  };
  ws.onclose = () => {
    if (ears.get(callId) !== ear) return;
    if (!ear.told) tell({ type: "error", message: "The connection to Sarvam closed. Check the key in the .env file and the internet, then press Use microphone." });
    closeEar(callId);
  };
  ws.onerror = () => {};
}
const sendSound = (ws, buf) => { for (let i = 0; i < buf.length; i += 6400) ws.send(JSON.stringify({ event: "audio_input", audio: buf.subarray(i, i + 6400).toString("base64") })); };
export function hearSound(callId, buf) {
  const ear = ears.get(callId);
  if (!ear) throw new Error("The microphone is not connected.");
  if (ear.ws.readyState === 1) sendSound(ear.ws, buf);
  else if (ear.early.length < 100) ear.early.push(buf);
}
export function closeEar(callId) {
  const ear = ears.get(callId);
  if (!ear) return;
  ears.delete(callId); clearTimeout(ear.timer);
  try { ear.ws.close(); } catch {}
}
