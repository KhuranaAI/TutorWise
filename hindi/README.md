# Bolo! — Hindi learning game (Module 1 MVP)

A static, no-build web app. Open `hindi/index.html` from any static host (it's served at `/hindi/` on this site).

| File | Purpose |
| --- | --- |
| `content.js` | Module 1 content: sentence pattern, verbs, accepted spellings, common-mistake explanations |
| `modules.js` | Modules 2–8 content and the shared word list (lexicon) — see the guide at the top of the file |
| `app.js` | Game engine: stage runner, exercise types, sentence checker, progress (localStorage key `bolo.m1.v1`) |
| `app.css` | Styles |
| `config.js` | Cloud save settings (Firebase; empty = device-only saving) |
| `firestore.rules` | Firebase security rules for cloud save |
| `manifest.webmanifest`, `sw.js`, `icons/` | Home-screen app: name, icon, full-screen, offline support |

## The course (made for Anissa)

**Layout:** a bottom tab bar — Home · Learn · Album · Hands-free · Profile (name, account incl. Delete account, settings,
voices, reminder). `S.usage` keeps simple per-day numbers (opens, minutes, hands-free minutes), visible in the
Firebase console under `users/{uid}`.

**First run:** a new phone shows a welcome (Create account · Sign in · Try it first), then “What should we call you?”. For anyone but Anissa, their name is swapped into every greeting and
sentence (`LEARNERS` / `personalize` at the top of `app.js`); the Hindi is the same. Saved in `settings.learner` /
`settings.learnerName` and synced with the account. Phones that already had progress are Anissa's.

**Talking to Him 💙** (module id `him`, after “What Am I Doing?”): the masculine forms for when she asks *him* things —
casual `tum … ho`, `rahe`, `gaye`, `-oge` — built around one rule: the ending matches whoever is doing the action
(`Main … rahi hoon` about herself, `Tum … rahe ho` about him). The chat partner's name comes from `C.himName`
(default “Him 💙”).

She always speaks as herself (female forms: rahi, gayi, aaungi) and uses **aap** + **ji** with Aunty, Uncle and
other elders. Everyday family Hindi with plenty of Hinglish (e.g. *bhaag* for run, *shopping kar*). Every module is open from the
start, so she can jump ahead; stages inside a module go in order. **Test mode** (all Filmi cards open, until the app is
closed): press and hold the “Namaste” greeting on the home screen for 3 seconds and enter the PIN (only its SHA-256 is in
`app.js`, `TEST_PIN_SHA256`).

| # | Module | She learns to say |
| --- | --- | --- |
| 1 | Main, Aap & the 3 H Words *(from her Hindi class)* | Main Anissa hoon · Aap Canada mei hain · Main Toronto mei rehti hoon · Mumma kahan hain? · Remote kahan hai? |
| 2 | Voh, Kaam aur Acha *(her Nov 9 class)* | Voh Jack hai · Voh court mei kaam karti hai · Papa ache hain · Aap kahan kaam karte hain? |
| 3 | Jaa Rahi Hoon — Going *(Dec 1 class)* | Main office jaa rahi hoon · Jack bahar jaa raha hai · Hum ghar jaa rahe hain · Aap kahan jaa rahe hain? |
| 4 | Aa Rahi Hoon — Coming *(Dec 4 class)* | Main ghar aa rahi hoon · Haan, main panch minute mei aa rahi hoon · numbers 1–10 · Main gaadi mei hoon |
| 5 | Subah, Shaam aur Nahi *(Dec 15 class)* | subah / dopahar / shaam / raat · Main kal office nahi jaa rahi hoon · Main nau baje se panch baje tak kaam karti hoon |
| 3 | What Am I Doing? | Main kha rahi hoon — 8 everyday verbs |
| 4 | Chai, TV aur Kaam | Main chai pee rahi hoon · when to use **kar** · Main shopping kar rahi hoon |
| 5 | Namaste! Kaise Hain? | Namaste Aunty ji · Main theek / khush / busy hoon · Main thak gayi hoon · Aur aap? |
| 6 | Understanding Their Questions | Kya kar rahi ho? Khana khaya? Chai piyogi? → Haan ji, kha liya · Abhi nahin |
| 7 | Asking Them Back | Aunty / Uncle, aap kaise hain? · aap kya kar rahe hain? · Sab kaisa chal raha hai? |
| 8 | Food & Home | Khana bahut accha hai! · Mujhe dal pasand hai · Thoda aur · Bas, shukriya · Mera pet bhar gaya |
| 9 | Today & Plans | Aaj main office ja rahi hoon · Main ghar par / mei hoon · Kal main aaungi |
| 10 | The Family Call | Review + a full call with Aunty and Uncle |

Module numbers follow the order in `modules.js` (ids such as `class1`, `m1`… never change, so progress is safe when
modules are added or reordered). The class module follows her teacher: the respectful forms (kaise / rahe / rehte +
hain) are accepted for anyone, and the -i forms (kaisi / rahi) are accepted for women too.

Modules 2–8 use these stages (some skip one): Learn → Words → Quiz → Build → Transform → **Family Chat** → Challenge
(typing practice + mastery test). The family chat is a message conversation with Aunty or Uncle where she picks or
types her replies.

## ⚡ Practice (the main way to use a module)

Every module page leads with **Practice**: one screen, always the same. It shows an English sentence, she types or
says the Hindi (🎤) and gets ✅ or the correct answer with a short reason, then taps Next (Enter works too). A round is
10 sentences, weakest first; a missed one comes back once before the round ends. Results feed the same weak-spot
tracking as Review. The step-by-step lessons (flashcards, tiles, chat…) are still there below, marked optional.

## Module 1 flow

1. **Learn** — tap colour blocks (`Main` / verb / `rahi hoon`), swap verbs live, order blocks, quick checks.
2. **Words** — 8 verbs in two batches of 4: flip cards → one multiple-choice question per verb (mixed directions) → matching. Misses are re-queued.
3. **Build** — 8 tile rounds (one per verb). Help fades: pattern hint + colours → colours only → neutral tiles with more distractors. Tiles can be tapped, removed, and dragged to reorder.
4. **Transform** — a chained sentence: tap the verb block and swap it. English-labelled picker → Hindi-only picker → type the verb. Two "what changed?" comprehension rounds.
5. **Challenge** — 4 typed translations with a 3-level hint button, then a 10-question mastery test and results screen.

## Adding words

Add an entry to `verbs` in `content.js`:

```js
{ id: "cook", roman: "pakaa", deva: "पका", en: "cook", enLabel: "cook", ing: ["cooking"], emoji: "🍳",
  sounds: "puh-KAA", accept: ["pakaa", "paka", "पका"] }
```

`accept` is the list of spellings treated as correct when typing. Anything one letter off from a known spelling is also accepted, with a spelling tip. Note: the vocabulary stage and the transformer chain are currently sized for 8 verbs.

## Pronunciation audio

Audio uses the browser's built-in speech synthesis, and only when the device has a Hindi (`hi-*`) voice. Otherwise the speaker buttons are hidden and each word shows a written "sounds like" hint instead.

## Install on iPhone

Open the page in Safari → Share → **Add to Home Screen**. It then opens full-screen from its own icon and works offline.
App files are cached by `sw.js` and refreshed in the background, so a new version appears the next time the app is opened.

## Saving progress

- Progress is saved on the device after every screen: XP, finished stages, best score, and the exact screen inside the
  current stage. Leaving or closing the app never loses anything.
- **Accounts** (Firebase Authentication, email + password): once Email/Password sign-in is enabled in the Firebase
  console, the start screen shows "Save your progress" with Sign in / Create account. Creating an account uploads
  everything already on the phone; signing in on a new phone brings it back. Progress lives at `users/{uid}`, readable
  only by that account (see `firestore.rules`). Until accounts are enabled, the save-code option below is shown instead.
- **Cloud save code** (older option, kept as a backup): create a Firebase project and a Firestore database, paste `firestore.rules`
  into Firestore → Rules → Publish, then put `projectId` and the web `apiKey` into `config.js`. A "Cloud save" card
  appears on the start screen. Turning it on gives the player a save code (e.g. `CHAI-TARA-MOR-4821`); typing it on
  another phone, or after reinstalling, restores everything. Saves can only be opened by exact code, never listed.

Every lesson screen has a **‹ Back** button (top left). Going back to a screen she already answered never awards XP
twice or changes her test score.

## Updating the app without touching anyone's progress

Progress is stored separately from the app files, so pushing a new version never resets it. Keep it that way:

1. **Never change** the storage key (`KEY` in `app.js`) or rename a stage/module `id`.
2. **Changing the shape of saved data?** Bump `STATE_VERSION` and add a step to `migrate()`. Old saves (on the phone
   and in the cloud) are upgraded on load; the pre-upgrade copy is kept in localStorage as a backup.
3. **Changing the screens inside a stage?** Bump that stage's `rev` in `STAGES`. Anyone mid-way through it restarts
   just that stage (with a note); XP, finished stages and scores are kept.
4. Adding stages, modules or words is safe — progress is keyed by id, not position.
5. Updates reach installed phones the next time the app is opened online (the service worker always fetches fresh
   files when it can, and falls back to the cached copy offline).

## Home screen

Top to bottom: greeting → **streak card** (flame, today's goal bar, goal setting) → **Up next** (the exact module and
stage Continue opens) → four tiles that are always shown, even before they unlock (**⚡ 5-minute review**,
**🎁 Daily gift**, **🃏 Phrase cards**, **🎬 Filmi moments**) → **Your modules** → **Settings** (Devanagari, quiet
mode, dark mode, sound, Hindi voice, each with a one-line description) → account / cloud save.

## Speaking, review and themes

- **🚗 Hands-free practice** (home-screen tile): a spoken lesson for driving or walking. English prompt → a pause while
  she says it out loud → the Hindi answer twice. New sentences are heard first ("Listen… That means… Say it with me"),
  then quizzed a few steps later and again after that; Aunty's questions (`ask`) are asked in Hindi for her to answer.
  Weak sentences come first. Choose the modules, length (10 / 20 min / non-stop) and thinking time. Car and AirPods
  buttons work through the Media Session API (a silent audio loop holds the session); the screen is kept awake with the
  Wake Lock API where supported; the lesson pauses if the app goes to the background. +1 XP per sentence said.

- **Speak It! 🎙️** (every module except "What Am I Doing?"): she answers out loud with no tiles, typing or English sentence — Aunty
  asks a Hindi question (`ask` on an item) or she gets a picture cue (`cue`). Where the browser supports speech
  recognition, 🎤 listens in Hindi (hi-IN) and checks the answer; otherwise she reveals the answer and rates herself.
- **Daily 5-minute review ⚡** (home-screen tile): every answer updates `weak` (misses / first-try wins per sentence); the
  review mixes her weakest sentences with others from modules she has started — mostly spoken.
- **Daily streak 🔥**: a day counts at 30 XP; a streak freeze is earned every 7 days.
- **Dark mode 🌙**: in Settings on the home screen (`body.dark` overrides the colour tokens in `app.css`).
- **🎬 Filmi Album** (`filmi.js`): collectable cards of famous lines and songs from classic Hindi films, each using
  Hindi she has just learned. Every stage in Modules 1–3 unlocks one (`after: "moduleId:stageId"`); bonus cards
  (`bonus: true`) drop for a 90%+ first-try stage, from the daily gift, and for the day's first 5-minute review.
  Cards have a category (`cat`: romance · comedy · swag · family · songs, each with its own card skin) and a rarity
  (`common` · `rare` · `legendary` — gold foil). Badges: bronze/silver/gold per category plus card-count milestones
  (`BOLO_FILMI_CATS`, `BOLO_FILMI_MILESTONES`). `yt` plays an official clip inside the card (one shared player is built
  ahead of time so the clip can start with sound on her tap); `start`/`end` trim a longer upload. Test mode
  (see above) opens every card from the album. Card ids are saved in her progress — never rename one.
- **Tap a word 👆**: every word in chat messages, Speak It questions, example sentences, phrase cards and Filmi lines is
  underlined; tapping it shows the meaning, Devanagari and 🔊. Meanings come from the lexicon, then from `C.gloss` in
  `modules.js` for words that only appear inside sentences. `Bolo.glossAudit()` (browser console) lists any word without
  a meaning, so new content can be checked.
