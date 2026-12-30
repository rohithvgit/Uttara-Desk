import { makeActions } from "./actions.js";
import { todayView } from "./today.js";
import { demoTurn } from "./demo.js";
import { claudeReady, claudeTurn } from "./claude.js";
import { sarvamReady, sarvamTurn, closeEar } from "./sarvam.js";
import { askOf } from "./ownercall.js";

export const brainNow = () => (claudeReady ? "claude" : sarvamReady() ? "sarvam" : "demo");

// A call is the same whether it comes from the test phone or, later, a phone company.
export function startCall(db, shop, from) {
  const brain = brainNow();
  const text = brain !== "demo" && askOf(shop).language === "kn" ? `ನಮಸ್ಕಾರ, ${shop.name}. ನಾನು AI ಸಹಾಯಕ. ಈ ಕರೆ ಬರಹವಾಗಿ ಉಳಿಯುತ್ತದೆ. ಏನು ಬೇಕು ಹೇಳಿ.` : `Hello, ${shop.name}. I'm the AI assistant, and this call is saved as text. What would you like?`;
  return db.add("call", shop.id, {
    shopId: shop.id, from: String(from || "Unknown number").slice(0, 30), status: "live", brain,
    transcript: [{ who: "agent", text }],
  });
}

const busy = new Set();
export async function callerSays(db, callId, text, now = () => new Date(), brain = claudeTurn) {
  const call = db.get("call", callId);
  if (!call || call.status !== "live") throw new Error("This call has ended.");
  text = String(text ?? "").trim().slice(0, 1000);
  if (!text) throw new Error("Nothing was said.");
  if (busy.has(callId)) throw new Error("The assistant is still answering.");
  busy.add(callId);
  try {
    const shop = todayView(db.get("shop", call.shopId), now()), actions = makeActions(db, shop, call, now);
    delete call.notice;
    call.transcript.push({ who: "caller", text });
    db.save("call", call);
    let reply; const began = Date.now();
    try {
      reply = call.brain === "sarvam" ? await sarvamTurn(shop, call, text, actions, now()) : call.brain === "claude" ? await brain(shop, call, text, actions, now()) : demoTurn(shop, call, text, actions, now());
    } catch (e) {
      console.error("Agent error:", e.message);
      call.problem = true; if (e.notice) call.notice = e.message;
      actions.take_message({ customer_name: "Caller", reason: `The assistant had a problem. The caller last said: ${text}`.slice(0, 300), urgent: true });
      reply = /[\u0C80-\u0CFF]/.test(call.transcript[0].text) ? "ಕ್ಷಮಿಸಿ, ಈಗ ಸ್ವಲ್ಪ ತೊಂದರೆ ಆಗಿದೆ. ಮಾಲೀಕರು ನಿಮಗೆ ವಾಪಸ್ ಕರೆ ಮಾಡುತ್ತಾರೆ." : "Sorry, I'm having trouble right now. I've asked the owner to call you back.";
    }
    call.transcript.push({ who: "agent", text: reply, ms: Date.now() - began });
    if (db.get("call", callId).status !== "live") call.status = "ended";
    db.save("call", call);
    return publicCall(db, call);
  } finally { busy.delete(callId); }
}

export function endCall(db, callId) {
  const call = db.get("call", callId);
  if (!call) throw new Error("Call not found.");
  closeEar(callId);
  call.status = call.status === "ringing" ? "missed" : call.status === "missed" ? "missed" : "ended";
  call.endedAt ??= new Date().toISOString();
  return publicCall(db, db.save("call", call));
}

export function publicCall(db, { system, history, demo, owner, ...call }) {
  const mine = (kind) => db.list(kind, call.shopId).filter((r) => r.callId === call.id);
  const results = [...(call.saved ? [{ kind: "List updated" }] : []), ...mine("order").map((o) => ({ kind: "Order", total: o.total })), ...mine("booking").map(() => ({ kind: "Booking" })), ...mine("message").map(() => ({ kind: "Message" })), ...mine("question").map(() => ({ kind: "New question" }))];
  return { ...call, results };
}
