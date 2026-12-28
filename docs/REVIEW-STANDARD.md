# Review standard

*[Deutsch](REVIEW-STANDARD.de.md) · English*

Every full review of this project follows this page, so that the grades of two rounds can be compared.
Where to find things: [REVIEW-GUIDE.md](REVIEW-GUIDE.md).

## Severity and evidence

| Severity | Meaning | Examples |
| --- | --- | --- |
| **High** | Data, money or access is lost or exposed, a main task fails, or all users of one kind are locked out | the CSV import stores CHF 1299 as 1; the parts tab breaks from 150 parts; default settings lock every app out on a fixed date |
| **Medium** | A normal user meets it and is misled, blocked or slowed down, or the maintainers will build bugs on it | a failed page ends scrolling for good; two parallel deletes leave two trash entries; a title with 1.02:1 contrast |
| **Low** | Real, but rare, or with an easy way around it | "back to top" covers a button; a query takes 240 ms instead of 30 |
| **Minor** | Polish | an ISO date in a mail; a stale comment |

| Evidence | Meaning | Lowers the grade |
| --- | --- | --- |
| **Reproduced** | run or measured, with steps | yes |
| **Read** | followed through the code to its effect, with file and line | yes |
| **Suspected** | plausible, not confirmed | **no**; confirm it or list it apart |

One root cause is one finding, counted in one area, at its worst severity.

## Grade

Scale 1.0 (best) to 6.0 (worst), per area. Nobody chooses a grade; it is calculated from the confirmed
findings that are open **at the reviewed commit**:

```
grade = 1.0 + 0.60 × high
            + 0.15 × each of the first four medium, 0.05 × each further one
            + 0.03 × low    (together at most 0.15)
            + 0.01 × minor  (together at most 0.05)
```

Rounded to one decimal (0.05 upwards), at most 6.0. So **no high and at most two medium findings always
give 1.5 or better; one high finding never does.**

Missing evidence sets a floor, because "nothing found" is worth little where nothing was run:

- The app of the area was not run (architecture: its static checks were not run): not better than **1.7**.
- UX without a recorded test with people ([protocol](USABILITY-TEST.md)): not better than **1.5**.
- Open source project with one maintainer and no outside contributor: not better than **1.8**.

There is no overall grade. If a round adds checks that are not listed below, give two grades: one from
the listed checks (**comparable**) and one from everything (**full**). New checks join the list.

## Checklist

Run all of it, every time, also what was fixed long ago. Per line: passed, finding, or not run (why).
**(T)** marks a check that a test already covers: run the test, then try it by hand once.

**Security, web:** another account's id on every route **(T)** · abort a request during its gate
queries (upload, export, stream), then use the account again · restore an old backup: are revoked
tokens, sessions and takeovers still revoked? · sign-in, lock, second factor, step-up, recovery **(T)** ·
share link: other areas, writing, after revocation **(T)** · hostile PDF, image, ZIP, CSV · outbound
hosts and redirects **(T)** · one ordinary account using up slots, quota or connections of others ·
**default configuration at dates in the future (T)** · secrets in logs, image, backup · dependency audit.

**Security, Android:** sign-in to key binding with the server's **default settings** · device that can
never be bound · sign-out and session end: what stays on the device? · app lock, PIN, clipboard, recents ·
server change, new certificate, silent key change · guest link of a hostile server · exported components ·
release chain · privacy policy against the real behaviour.

**Architecture (both):** static checks pass · follow three writes from button to database and back ·
**parallel deletes and edits** of the same entry · failure between two writes · contract: one change,
all generated files · outbox: every edit type once offline · jobs after a lost database connection ·
due dates in `compat.json` · names a stranger would misread · docs against code: ten random statements.

**Performance, web:** the measurements below · finance year and maximum with prices present · first
call after a price change · long lists scrolled to the end, also manual parts and figures · layout
shift · heavy calls of one account while another one works · one page from the phone budget.

**Performance, Android:** cold start, list scroll, open a set, search with the large data set ·
**silent server** (accepts, never answers) with thumbnails in the store · server gone while syncing ·
memory with 20,000 parts · what the baseline profile covers.

**UX, web:** **first setup → first set → build list by hand (T)** · CSV with Swiss amounts
(`1'299.00`, `CHF 99.90`, `1.299,00`, negative, unknown condition) · **failed page while scrolling** ·
filter that matches nothing · offline: read, search, edit · every dialog by keyboard, Escape · **all
designs at 390 px, light and dark, contrast measured** including texts axe reports as "incomplete" ·
200 % font · all four languages, one screen each · empty states · guest view.

**UX, Android:** first start to first set · scan with a failing lookup · **filter choice without
sets, then restart the app** · airplane mode and silent server · undo · currency change with old
alerts · 200 % font in every area · tablet · TalkBack
([list](../Android-App/docs/TALKBACK-CHECKLIST.md)).

**Open source project:** quick start, update and "build it yourself" exactly as written · every link
and promise in README, SECURITY, SUPPORT, ROADMAP against reality (releases, assets, settings) · how
the last ten pull requests were really merged · first contribution as a newcomer · licences and
third-party terms · stale figures.

## Measurement conditions

| | Fixed value |
| --- | --- |
| Web, daily use | `npm run loadtest -- --latency --sets 5000 --parts-per-set 20` ([LOADTEST.md](../Web-App/docs/ops/LOADTEST.md)): 5,000 sets, 100,000 set parts, 18,000 parts entered by hand, years of price history in the account's own currency |
| Web, large household | the same script with `--sets 3000 --parts-per-set 100 --manual-parts 200 --concurrent`: 300,000 set parts, linked accounts, 50 users at once |
| Web, browser | the household from `npm run seed -- --sets 3000` ([LOADTEST.md](../Web-App/docs/ops/LOADTEST.md)) in Chrome at 390 px, with the throttling of `lighthouserc*.json` |
| Android | the macrobenchmarks (`LargeStockBenchmark`: 20,000 parts; `StartupBenchmark`; `GalleryScrollBenchmark`) on one named device or emulator |
| Repetitions | web: 20 calls after one warm-up, p95; browser: 5 runs, median; Android: the iterations in the benchmark, median and P90 |
| **Check first** | the finance pages show market values. Without prices every finance number is worthless; that hid a high finding before |
| Finding if | over the limit, or more than 15 % slower than the last round under the same conditions |
| Limits | web: [`latency-budget.json`](../Web-App/scripts/ops/latency-budget.json), [`loadtest-budget.json`](../Web-App/scripts/ops/loadtest-budget.json), `lighthouserc*.json`; Android: [`benchmark-gate.json`](../Android-App/baselineprofile/benchmark-gate.json) |

Name the machine, its load and the versions beside every number. A number from other conditions is
reported but does not enter the grade.

## Rules for the reviewer

1. Read the code as if for the first time. Do not read the last findings before your own list is done.
2. Work on a copy, change nothing, and try to refute each finding before reporting it.
3. Each finding: what goes wrong for whom, where, evidence, fix, effort.
4. Afterwards compare with the last round: fixed, still open, came back, new. Explain each grade that
   moved by more than 0.2: was the code changed, or was more looked at?
5. **Each fixed finding gets a test** that was red before the fix, if a test can show it.
6. Say what was not looked at.

### Accepted trade-offs

They are not findings, unless the reason no longer holds; then say why.

| Decision | Reason | Where |
| --- | --- | --- |
| Frontend in JavaScript, no framework | small, no build risk, typed by JSDoc | [ADR 0001](../Web-App/docs/adr/0001-frontend-stays-javascript.md), [0009](../Web-App/docs/adr/0009-frontend-without-framework.md) |
| Own job queue | same transaction as the data | [ADR 0008](../Web-App/docs/adr/0008-own-job-queue.md) |
| No Paging 3 in the app | lists sort and filter over local data | [CI.md](../Android-App/docs/CI.md) |
| No Play Integrity | would lock out free Android systems | [security design](SECURITY-DESIGN.md#bekannte-restrisiken) |
| `core-data-remote` holds the device settings and the trust store too | the `device` package depends one way on a single type; a module of its own would be the 29th and make about 24 internal types public | [MODULES.md](../Android-App/docs/MODULES.md) |
| Own detekt rules in the app | no standard rule covers one of them fully; the closest need type resolution, which detekt runs without here | [CI.md](../Android-App/docs/CI.md) |
| Data key on the same machine | protects backups; a second machine is too much for a home server | same |
| An administrator can reset accounts | a household needs a way back; it is announced and logged | same |
| A stolen session can edit the collection | only lasting changes need a second proof | same |
| Stored German values | renaming would break data and old apps | [ADR 0004](../Web-App/docs/adr/0004-german-names-that-stay.md) |

## Results

Given = grade of the reviewer. Standard = calculated by this page.

| Round | Commit | Area | High | Medium | Low | Minor | Given | Standard |
| --- | --- | --- | --: | --: | --: | --: | --: | --: |
| 27.12.2026 ¹ | `a5e7c1b7` | Web security | 0 | 2 | 0 | 5 | 1.9 | 1.4 |
| | | Web architecture | 0 | 3 | 7 | 9 | 1.7 | 1.7 |
| | | Web performance | 1 | 4 | 4 | 6 | 2.6 | 2.4 |
| | | Web UX | 1 | 9 | 10 | 12 | 2.1 | 2.7 |
| | | Android security | 1 | 1 | 1 | 2 | 1.8 | 1.8 |
| | | Android architecture | 0 | 1 | 4 | 3 | 1.7 | 1.7 ² |
| | | Android performance | 0 | 2 | 3 | 4 | 1.7 | 1.7 ² |
| | | Android UX | 0 | 1 | 5 | 7 | 1.8 | 1.7 ² |
| | | Open source project | 2 | 8 | 7 | 5 | 2.7 | 3.2 |

¹ Graded before this standard existed; the counts were taken from the reports afterwards.
² Floor: nothing was run on a device, an emulator or Gradle. Calculated: 1.3, 1.4 and 1.4.
