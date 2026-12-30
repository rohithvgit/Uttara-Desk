<img src="public/logo.png" alt="Uttara Desk" width="160">

# Uttara Desk (prototype)

Multilingual AI voice agent for business call automation.

An AI assistant that answers a shop's calls, takes orders and bookings, and reports to the owner.

    npm install
    npm start        # open http://localhost:4310
    npm test

## Three brains
- **Sarvam**: listens, thinks and speaks in Indian languages. Used when `SARVAM_API_KEY` is set and Claude is not (see below).
- **Offline demo** (default): free, simple English rules.
- **Claude**: natural conversation in many languages. `ant auth login`, then set `USE_CLAUDE=1` (or set ANTHROPIC_API_KEY),
  ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
  Uses `claude-opus-5-6`; set `CLAUDE_MODEL` to change it. API use is billed.

## Layout
- `src/actions.js`: the only way to save anything. Checks prices, stock, hours and free slots for every brain.
- `src/agent.js`: starts, runs and ends calls. A phone company connection will plug in here.
- `src/claude.js`, `src/sarvam.js`, `src/demo.js`: the brains. `src/shops.js`: shop types and sample data.
- `data/shops.db`: saved data (created on first run).

## Not ready for real customers yet
No phone line, login, payments, or owner alerts by SMS/WhatsApp. The server accepts only this computer on purpose:
add login and separate each owner's data before putting it online.

## The owner's "Today" screen
- Each morning the owner taps items on or off, adds a special, or marks the shop closed. The agent uses this on the next reply.
- If the owner does nothing, the agent uses the usual list (Settings). Today's changes expire at midnight.
- The button at the top switches the owner's screen between English and Kannada. This does not change the language the agent speaks.
- Logic: `src/today.js`. Tests: `test/today.test.js`. Set `DB_FILE` to use a different database file.

## The reminder call to the owner
- If the list isn't done by the chosen time (Settings, default: opening time), the agent rings the owner, asks in Kannada or English, reads the answer back and saves after a yes.
- Unanswered: one more try after 10 minutes, then the usual list stays in use.
- For now it rings on the test phone on the screen. A phone provider plugs in where `src/ownercall.js` sets a call to "ringing".

## Sarvam voice (Kannada, English, Hindi and more)

Put `SARVAM_API_KEY=...` in `.env` (ignored by Git). The app reads it while running; refresh the page. With a key, a call uses Sarvam to hear (language found automatically), think and speak, and the caller's voice is sent to Sarvam. Without a key, the free English demo is used. `SARVAM_VOICE` and `SARVAM_MODEL` change the voice and model. `test/fake-sarvam.js` is a stand-in, so the tests use no credit.

A shop can open twice a day (break times in Settings), and items can be limited to weekdays, to morning or evening, and can have a half-plate price.
