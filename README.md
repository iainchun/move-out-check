# Move-out check

Hackathon entry. Not an official product.

When a tenant leaves, a property manager has to compare the apartment with how it was at move-in. Doing that by hand is slow, and it's easy to mistake ordinary wear for damage. This tool records the move-out on a phone, finds what changed, and uses AI to suggest a label for anything that got worse: normal wear, damage or maintenance. The property manager makes every final call.

## How it works

1. **Move-in.** Load the Excel file. The app reads the Move-in tab and shows it by room. Add move-in photos.
2. **Walk-through.** Go room by room on a phone. Tap a rating, type a note, take a photo. It saves as you go, and says so only once everything on screen is saved.
3. **What changed.** Plain rules compare the ratings. The AI reads the notes and suggests labels. You agree or choose a different one. If someone changes the note on the phone while you're deciding, the app shows you the new note and asks again.
4. **Report.** A web page with the labels a person chose, photos from both dates, and a maintenance and safety list with the most urgent items first. Save it, or print it as a PDF.

## Start it

You need [Node.js](https://nodejs.org) 20.12 or newer and an API key for at least one of Claude, Gemini, ChatGPT or Groq. Groq and Gemini have free plans.

```
npm install
cp .env.example .env
npm start
```

Paste your key into `.env` before `npm start`. Then open http://localhost:3000 and load `samples/project-2-sample-data.xlsx`.

To use a phone, connect it to the same Wi-Fi and open the address that the app prints when it starts. If your computer asks whether to allow incoming connections, allow it. There is no sign-in, so anyone on that Wi-Fi can open the app.

Without a key, everything works except the AI suggestions. You can still choose labels yourself.

### Choosing an AI

| AI | Line in `.env` | Get a key |
|---|---|---|
| Claude | `ANTHROPIC_API_KEY` | https://platform.claude.com/keys/api-keys |
| Gemini | `GEMINI_API_KEY` | https://aistudio.google.com/apikey |
| ChatGPT | `OPENAI_API_KEY` | https://platform.openai.com/api-keys |
| Groq | `GROQ_API_KEY` | https://console.groq.com/keys |

Groq is a company that runs open models. The app uses it to run Qwen3.8 27B, which has an Apache 2.0 licence. The free plan limits how much it can write each minute, so the app sends five items at a time and waits when it has to. In testing, 20 items took about half a minute.

The company decides which AIs are available by adding their keys, and can set the one to start with (`AI=gemini`). The person using the app picks one on the What changed screen. If they switch, the new AI can suggest labels for anything they haven't decided yet. Keys stay on the computer that runs the app and are never sent to the browser.

The notes and any photos you ask an AI to compare are sent to that AI's company. Check its terms before using real records. On Gemini's free tier, Google can use what you send to improve its products.

## What the AI does, and what checks it

**What changed is never up to the AI.** Code compares the two ratings. If one is missing, the item is listed as "can't be compared".

The AI does the part that rules can't: it reads the notes and judges whether "worn thin along the walkway" on a nine-year-old carpet is wear or damage. It also reads the notes on items whose rating stayed the same. In the sample data, the bathroom sink is rated 4 on both dates, but the move-out note says there is a new chip. The report can't be finished until a person has looked at that note, even if the AI says nothing is new.

All four AIs get the same instructions, and every answer is checked by the same code before anyone sees it (`src/checks.js`):

- It must quote the move-out note word for word. The quote is highlighted on screen.
- Any size or count in its reason must be in the notes or the item's age, with the same unit.
- Its reason is refused if it uses words about money, who pays, blame or the law. A word list can't catch every wording, so the AI is also told not to, and a person reads each reason before agreeing.
- An item that got worse must get exactly one of the three labels.

An answer that fails goes back to the AI once. If it fails again, no suggestion is shown and the person labels the item. When two labels are both reasonable, the AI has to say so, and the item is marked as a close call.

**Measuring it.** `npm run check-ai` runs each AI that has a key on the sample items plus 12 extra made-up ones, and compares it with the answers in `tests/answer-key.json`. It saves every result, right or wrong, in `tests/ai-results.json`, and the Report page compares the scores. To test just one, run `npm run check-ai -- gemini`.

**Extra: photo check.** When an item has a photo from both dates, the AI can describe the difference and name one thing to check in person. It never sets a label, and an answer that uses words about money, blame or the law isn't shown.

## What doesn't work yet

- One apartment at a time. Loading a new file starts over.
- The labels come from the notes. If a note is vague, the suggestion will be too.
- It needs the internet for AI suggestions.
- No sign-in, signatures or repair costs.

## What's made up

The apartment, the tenant, the ratings and the notes come from the sample file and are made up. So are the extra test items. The photos in the report were made with AI and don’t show a real apartment. No AI result is faked or built in: suggestions only appear after a real reply from the AI.

## Change something

- **Add an item to a room:** add a row to the Move-in tab and load the file again. During the walk-through, "Add an item" does it on screen, but an item added there has no move-in rating, so it's listed as "can't be compared".
- **Change a label or its meaning:** edit `src/rules.js`. The screens, the report and the AI instructions all use it.

## Files

| File | What it does |
|---|---|
| `server.js` | The web server |
| `src/workbook.js` | Reads the Excel file |
| `src/compare.js` | Decides what changed |
| `src/ai.js` | What the app asks the AI |
| `src/providers.js` | Connects to Claude, Gemini, ChatGPT and Groq |
| `src/checks.js` | Checks the AI's answers |
| `src/report.js` | Builds the report |
| `public/` | The four screens |
| `tests/` | Tests, the answer key and the AI measurement. Run `npm test` |
| `report/` | The finished report |

`npm run practice-fill` types in the Move-out tab for quick testing. The app itself never reads that tab.

## Tools used

- Claude (Anthropic), Gemini (Google), ChatGPT (OpenAI) or Qwen (Alibaba, run by Groq): suggests the labels, whichever one is chosen
- Claude: wrote the code, with a person directing and checking it
- ChatGPT and Claude Code: made the photos in the report
- [Express](https://expressjs.com), [read-excel-file](https://www.npmjs.com/package/read-excel-file) and the [Anthropic SDK](https://www.npmjs.com/package/@anthropic-ai/sdk)
- Barlow typeface, by The Barlow Project Authors. Its own font licence is in `public/fonts` and covers only the font. This repo has no open-source licence.
