# Usability test: protocol

*[Deutsch](USABILITY-TEST.de.md) · English*

> **No results yet.** This test has not been done with anybody. Until it has, the project claims no usability figures.

A moderated test with 3–5 people. The **short version** takes 30 minutes per person and needs nothing but a computer
with the demo; the full version takes 45–60 minutes. It checks whether first-time users solve the core tasks
of the web app and the Android app without help, and yields a SUS score as a reference number for
later rounds. The accessibility of the app is checked separately in
[`Android-App/docs/TALKBACK-CHECKLIST.md`](../Android-App/docs/TALKBACK-CHECKLIST.md).

The cards, questionnaire and observation sheet are written for German-speaking participants; the
German version of this page holds the wording to read out. For participants in another language, switch
the interface language and translate the cards with the same meaning.

## Short version: 30 minutes

Enough to find the big problems, and to lift the ceiling that the [review standard](REVIEW-STANDARD.md#grade) sets for
an interface nobody has tried. One person watches, one uses; three people are better than one.

**Before (5 min, once):** start the demo as in [Setup](#setup); export a CSV with 10 sets (`meine-sets.csv`); print the
observation sheet; sign the browser in as `leer`. No mail server, no phone, no recording needed.

| Min. | Step |
|---|---|
| 0–3 | Welcome. "We are testing the app, not you. Please say aloud what you think." Write down: collects bricks? used such an app before? No names. |
| 3–23 | Tasks 1, 2 (account `leer`), then sign in as `demo`: 3, 4, 7. Read each card out once; at most 4 minutes each, then go on. |
| 23–27 | The person fills in the ten SUS statements alone. |
| 27–30 | Two questions: "What was hardest?" "What did you expect that was not there?" |

**While watching:** do not help, do not explain, do not defend. When the person asks, answer "What would you
try?". Write down the first click, every detour and the words the person uses.

**After (10 min):** fill in the [results](#results-template) and file every problem of severity 3–4, or seen twice, as
an issue. Then replace the note at the top of this page by date, version and number of people.

## Goals

1. **Success:** at least 4 out of 5 people (with 3 people: all of them) solve every task without help.
2. **Satisfaction:** mean SUS ≥ 75 (good), no person below 60.
3. **Findings:** every problem with a severity (1 cosmetic – 4 prevents the task) and the place
   in the interface, so that it can be filed as an issue.

## Participants

- 3–5 people who collect bricks or want to; at least one without experience with
  collection apps, at least one over 50 years old.
- No contributors to the project, nobody who has used the app before.
- For task 6, their own Android phone (Android 11 or newer) with the app from Google Play.
- Written consent to recording (screen and sound) before the start; recordings are deleted
  after the evaluation.

## Setup

**Web app:** the demo on the moderator's computer ([`docs/REVIEW-GUIDE.md`](REVIEW-GUIDE.md#starting-the-demo)):

```bash
cd Web-App && npm run build
DEMO_DATABASE_URL=postgres://postgres:demo@127.0.0.1:5432/postgres npm run demo -- --keep
```

- Account `demo` (300 sets) for tasks 3, 4, 5 and 7, account `leer` for tasks 1 and 2; password
  `Demo-Passwort-2026` for both. The browser is signed in beforehand, the start page open.
- **Before each person** restart the demo (Ctrl+C, `npm run demo` again), so that everyone starts with
  the same state.
- **CSV for task 2:** export once beforehand in the account `demo` under *More → Import and export*,
  take the set file from the ZIP and cut it to 10 lines; put it on the desktop
  (`meine-sets.csv`). Try beforehand in the account `leer` whether the import runs without internet.
- **Sharing (task 5)** needs a mail server. Locally, e.g. Mailpit
  (`docker run -d -p 1025:1025 -p 8025:8025 axllent/mailpit`); as `admin` under
  *More → Server administration → Email / SMTP* enter host `127.0.0.1`, port `1025`.
- **Pairing (task 6)** needs HTTPS; the app does not speak http. Use the installation with
  Compose behind a reverse proxy ([`Web-App/README.md`](../Web-App/README.md)) in the same Wi-Fi; without it, skip the
  task and note this in the result.
- Screen recording with sound, observation sheet on paper, stopwatch.

## Procedure per person

| Min. | Step |
|---|---|
| 0–5 | Welcome, consent, “We are testing the app, not you”, explain thinking aloud |
| 5–10 | Pre-interview: does the person collect? How do they manage their collection today? |
| 10–45 | Read out tasks 1–7, put down the card; do not help, only “What would you do now?” |
| 45–50 | Fill in the SUS questionnaire alone |
| 50–60 | Debriefing: what was the hardest? What is missing? |

**Help:** only after 2 minutes without progress or on explicit request. Any help turns the
task into “solved with help”. Abort after 5 minutes.

## Tasks

Every task is on its own card, without anticipating terms from the interface.

| # | Card (read out) | Success if … | Target time |
|---|---|---|---|
| 1 | **Record a set:** “Yesterday you bought the set 75192-1 new for 799 francs. Add it to your collection.” | the set is in the collection with purchase price 799 and condition new | 3 min |
| 2 | **Import a CSV:** “Your previous list is the file *meine-sets.csv* on the desktop. Take it over.” | the 10 sets are in the collection; the person can say whether everything was taken over | 4 min |
| 3 | **Look at parts:** “How many black parts do you have in total, from sets and single?” | parts page opened, filtered or grouped by colour, number given | 3 min |
| 4 | **Read the finances:** “Is your collection worth more today than you paid? By how much?” | market value and profit/loss found and interpreted correctly (amount and percent) | 2 min |
| 5 | **Create a share:** “Show your sister (*schwester@example.ch*) your sets, but not what you paid. She must not be able to change anything.” | share with the sets view, without purchase prices, invitation sent (visible in Mailpit) | 4 min |
| 6 | **Pair the app:** “Set up the Android app on your phone for this account.” | the app shows the collection, paired via the QR code (*More → Android app*) | 5 min |
| 7 | **Delete and restore a set:** “Delete the set *Farmhouse*. … That was a mistake – get it back.” | set deleted, restored via *More → Trash*, back in the collection | 3 min |

## Observation sheet (per person and task)

```
Person: P__   Date: ________   Moderator: ________   Device/browser: ________

Task __   Start __:__   End __:__   Duration ___ s
Result:   [ ] without help   [ ] with help   [ ] not solved   [ ] skipped (reason: ______)
Misclicks / detours: ___
First click: ____________________   correct? [ ] yes [ ] no
Quotes (thinking aloud):
  “…”
Problems (place in the interface · description · severity 1–4):
  1. ________________________________________ · __
  2. ________________________________________ · __
Ease (person, 1 very hard – 7 very easy): ___
```

## SUS questionnaire

Agreement per statement from 1 (strongly disagree) to 5 (strongly agree). This is the standard
System Usability Scale; the German version of this page holds the German wording.

| # | Statement | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| 1 | I think that I would like to use this app frequently. | | | | | |
| 2 | I found the app unnecessarily complex. | | | | | |
| 3 | I thought the app was easy to use. | | | | | |
| 4 | I think that I would need the support of a technical person to be able to use this app. | | | | | |
| 5 | I found the various functions in this app were well integrated. | | | | | |
| 6 | I thought there was too much inconsistency in this app. | | | | | |
| 7 | I would imagine that most people would learn to use this app very quickly. | | | | | |
| 8 | I found the app very cumbersome to use. | | | | | |
| 9 | I felt very confident using the app. | | | | | |
| 10 | I needed to learn a lot of things before I could get going with this app. | | | | | |

**Scoring:** odd statements: value − 1; even statements: 5 − value; sum × 2.5 = SUS (0–100).
Reference values: ≥ 68 average, ≥ 75 good, ≥ 85 excellent.

## Results (template)

**Session:** date ______, version (commit) ______, moderator ______, minutes ______.

| Task | P1 | P2 | P3 | P4 | P5 | Success without help | Mean duration | Target reached |
|---|---|---|---|---|---|---|---|---|
| 1 Record a set | | | | | | _/5 | _ s | |
| 2 Import a CSV | | | | | | _/5 | _ s | |
| 3 Look at parts | | | | | | _/5 | _ s | |
| 4 Read the finances | | | | | | _/5 | _ s | |
| 5 Create a share | | | | | | _/5 | _ s | |
| 6 Pair the app | | | | | | _/5 | _ s | |
| 7 Delete/restore | | | | | | _/5 | _ s | |

Entry per cell: ✓ without help · H with help · ✗ not solved · – skipped.

| Person | SUS | Profile (short) |
|---|---|---|
| P1 | | |
| P2 | | |
| P3 | | |
| P4 | | |
| P5 | | |
| **Mean** | | |

| # | Finding | Task | People | Severity | Proposal | Issue |
|---|---|---|---|---|---|---|
| 1 | | | _/5 | | | |

Findings with severity 3–4 or seen with at least two people are fixed before the next version;
the next round repeats the same tasks so that the numbers stay comparable.
