# Performance

How fast the dashboard is, how that is measured, and what has been tried.
Every result below was measured on 22 December 2026 on a Mac mini M4
(4 performance and 6 efficiency cores, 16 GB) with macOS 27.2.1, Google Chrome
159.0.8154.113 and Node 26.4. Safari was not measured, because it can't be
automated here.

This is the second round. The first ran on a MacBook Pro M4 Pro, and the commit
messages up to `ad7a724` quote it. Don't compare those figures with these.

## Run it

```sh
bun run perf                                   # build this source, measure every scenario
bun run perf --only load,idle-unstaking     # some scenarios
bun run perf --vs OLD_BUILD                 # compare a saved build (before) with this source (after)
bun run perf shots --vs OLD_BUILD           # compare screenshots of both, pixel by pixel
bun run perf open --only idle-unstaking     # hold one page open and print Chrome's process id
```

To save a build to compare with, run `bun run build --outDir OLD_BUILD`.
Vite includes `public/_headers` in the output.

`-n 3` is enough for a quick look. The benchmark needs Google Chrome and the
project's own `bun install --frozen-lockfile`, nothing else. It serves the production build on
localhost the way Cloudflare Pages does (Brotli, ETags, `_headers`), answers
every API from made-up data in `scripts/perf/fixtures.ts`, and blocks every
other host. No real market, wallet or account is contacted.

The sizes of the made-up answers are assumptions, not recordings: 230 perps,
2,600 TWAP orders, 6,000 unstaking entries, 1,500 liquidation levels, 9,000
fills per wallet and 8 tracked wallets. APIs answer at once, so real pages
wait longer for data than these numbers show.

Both builds take turns in the same Chrome. Tables show the median and, after
±, the distance between the quartiles. A change counts as real when it is
larger than both of those distances and unlikely to be chance
(rank-sum p < 0.01). Everything else is noise. "Slow" means a CPU four times
slower, 1.6 Mbit/s and 150 ms of latency.

The local server speaks HTTP/1.1, so Chrome fetches at most six files at once.
Cloudflare uses HTTP/2 or 3, which has no such limit. On the slow connection
this makes both builds wait longer than they would in production, and the gain
from caching files on repeat visits is probably larger here than there.

## Results

Before is commit `7f9743d`. After is `81220a8`, the last change to the app. The
old build compared with itself showed no difference in any measure (market flow
10 runs, liquidation refresh 5 runs).

### Opening a page

"Chart drawn" is when the page's main chart first shows data.

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Market flow: largest paint | ms | 356 ± 4 | 76 ± 7 | 10 | better |
| Market flow: chart drawn | ms | 759 ± 9.35 | 110 ± 2.28 | 10 | better |
| Market flow, second visit: largest paint | ms | 358 ± 4 | 72 ± 11 | 10 | better |
| Market flow, second visit: chart drawn | ms | 765 ± 13.5 | 115 ± 4.87 | 10 | better |
| Wallet: largest paint | ms | 348 ± 0 | 70 ± 8 | 10 | better |
| Wallet: chart drawn | ms | 770 ± 10 | 105 ± 2 | 10 | better |
| Tracked wallets: largest paint | ms | 640 ± 41 | 344 ± 30 | 10 | better |
| Tracked wallets: chart drawn | ms | 426 ± 22 | 121 ± 7.73 | 10 | better |
| Unstaking: largest paint | ms | 348 ± 3 | 76 ± 7 | 10 | better |
| Unstaking: chart drawn | ms | 411 ± 3.57 | 94.4 ± 0.55 | 10 | better |
| Liquidation map: largest paint | ms | 348 ± 4 | 76 ± 45 | 10 | better |
| Liquidation map: chart drawn | ms | 580 ± 3.57 | 114 ± 2.27 | 10 | better |
| Relative strength: largest paint | ms | 342 ± 7 | 78 ± 7 | 10 | better |
| Relative strength: chart drawn | ms | 740 ± 9.2 | 109 ± 11.1 | 10 | better |
| Market flow, slow: largest paint | ms | 1580 ± 6 | 1580 ± 6 | 6 | within noise |
| Market flow, slow: chart drawn | ms | 3407 ± 9.45 | 2790 ± 11.3 | 6 | better |
| Market flow, second visit, slow: largest paint | ms | 932 ± 20 | 332 ± 4 | 5 | better |
| Market flow, second visit, slow: chart drawn | ms | 1907 ± 7.6 | 762 ± 2.5 | 5 | better |
| Market flow, slow: first paint | ms | 988 ± 3 | 998 ± 4 | 6 | worse |
| Market flow, second visit, slow: first paint | ms | 456 ± 8 | 280 ± 8 | 5 | better |

First paint did not change on a fast connection: between 44 and 52 ms in both
builds, on every page.

Main-thread time in the first 4 seconds (14 seconds when slow):

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Market flow | ms | 204 ± 10.5 | 142 ± 4.28 | 10 | better |
| Market flow, second visit | ms | 208 ± 16.5 | 147 ± 3.97 | 10 | better |
| Wallet | ms | 169 ± 5.65 | 111 ± 0.53 | 10 | better |
| Tracked wallets | ms | 355 ± 42 | 338 ± 20.4 | 10 | within noise |
| Unstaking | ms | 288 ± 6.32 | 123 ± 3.76 | 10 | better |
| Liquidation map | ms | 301 ± 3.87 | 114 ± 1.94 | 10 | better |
| Relative strength | ms | 145 ± 8.11 | 94.4 ± 1.58 | 10 | better |
| Market flow, slow | ms | 598 ± 7.38 | 563 ± 3.71 | 6 | better |
| Market flow, second visit, slow | ms | 611 ± 22.1 | 569 ± 10.7 | 5 | better |

### Using a page

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Refresh the liquidation map: typical click to next paint | ms | 136 ± 9.15 | 9 ± 1.1 | 5 | better |
| Refresh the liquidation map: slowest click to next paint | ms | 138 ± 4.9 | 12.1 ± 1.9 | 5 | better |
| Refresh the liquidation map: main thread per click | ms | 259 ± 9.09 | 55.9 ± 4.6 | 5 | better |
| Market flow, 8 controls: typical click to next paint | ms | 21 ± 6.7 | 23.2 ± 4.28 | 10 | within noise |
| Market flow, 8 controls: main thread per click | ms | 94.7 ± 2.4 | 85.3 ± 2.54 | 10 | better |
| Wallet, 6 tabs: typical click to next paint | ms | 26.2 ± 1.05 | 20.8 ± 3.7 | 5 | better |
| Wallet, 6 tabs: main thread per click | ms | 51.6 ± 0.04 | 46.3 ± 2.34 | 5 | better |
| Relative strength, moving over the chart: main thread per move | ms | 3.64 ± 0.19 | 3.72 ± 0.1 | 5 | within noise |

"Next paint" is the first frame after the click. New data arrives and is drawn
later, and the main-thread row includes that work.

### Leaving a page open

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Unstaking: Chrome's CPU | % | 6.05 ± 0.44 | 1.47 ± 0.06 | 5 | better |
| Unstaking: main thread | ms/s | 43.2 ± 3.37 | 8.34 ± 0.3 | 5 | better |
| Unstaking: Chrome's energy | mW | 71.3 ± 5.15 | 1.74 ± 0.11 | 5 | better |
| Unstaking: interrupt wakeups | per s | 16.7 ± 1 | 11 ± 0.57 | 5 | better |
| Unstaking: Chrome's memory | MB | 514 ± 4 | 426 ± 6 | 5 | better |
| Unstaking, hidden tab: Chrome's CPU | % | 14.5 ± 6.37 | 0.45 ± 0.04 | 5 | better |
| Unstaking, hidden tab: main thread | ms/s | 148 ± 46.1 | 0.07 ± 0 | 5 | better |
| Unstaking, hidden tab: Chrome's energy | mW | 15.9 ± 1.44 | 0.21 ± 0.07 | 5 | better |
| Unstaking, hidden tab: interrupt wakeups | per s | 13.8 ± 0.73 | 12.7 ± 0.57 | 5 | within noise |
| Unstaking, hidden tab: Chrome's memory | MB | 372 ± 9 | 371 ± 2 | 5 | within noise |
| Market flow: Chrome's CPU | % | 3.01 ± 0.38 | 2.65 ± 0.09 | 4 | within noise |
| Market flow: main thread | ms/s | 11.9 ± 0.89 | 9.95 ± 0.42 | 4 | within noise |
| Market flow: Chrome's energy | mW | 8.22 ± 1.07 | 8.04 ± 0.41 | 4 | within noise |
| Market flow: interrupt wakeups | per s | 21.5 ± 2.19 | 21.6 ± 1.96 | 4 | within noise |
| Market flow: Chrome's memory | MB | 501 ± 2.75 | 507 ± 4.5 | 4 | within noise |
| Market flow, hidden tab: Chrome's CPU | % | 0.78 ± 0.08 | 0.7 ± 0.06 | 5 | within noise |
| Market flow, hidden tab: main thread | ms/s | 2.33 ± 1.09 | 0.12 ± 0.45 | 5 | better |
| Market flow, hidden tab: Chrome's energy | mW | 0.55 ± 0.32 | 0.42 ± 0.02 | 5 | within noise |
| Market flow, hidden tab: interrupt wakeups | per s | 15.7 ± 0.55 | 14.3 ± 0.68 | 5 | better |
| Market flow, hidden tab: Chrome's memory | MB | 378 ± 0 | 379 ± 2 | 5 | within noise |

All of these were read 8 seconds after the chart was drawn (11 for
unstaking), because Chrome does some one-time work of its own shortly after it
starts, with either build, and that would hide the difference. Energy, wakeups
and memory cover the whole Chrome process tree and were read by a tool that is
not part of this repository. Four runs are too few to call a change real, so
market flow in a visible tab can only show "within noise".

### Size

| What | Before | After |
| --- | --- | --- |
| Whole build | 9.10 MB | 7.01 MB |
| SVG images, mostly token icons | 4.52 MB | 2.44 MB |
| The 16 changed icons, compressed (Brotli 5) | 1.38 MB | 0.55 MB |
| JavaScript, uncompressed | 999.5 KB | 1,002.0 KB |
| First visit to market flow, downloaded | 626 KB | 609 KB |
| Page elements, unstaking | 5,681 | 2,635 |
| Page elements, liquidation map | 14,896 | 2,918 |
| JavaScript memory, unstaking | 24.1 MB | 14.1 MB |
| JavaScript memory, liquidation map | 42.5 MB | 16.5 MB |

### What got worse

- On a slow connection the first paint of a first visit comes 10 ms (1%) later.
  The largest paint is unchanged there: the changes up to `6da5dd7` made it
  about 28 ms later (1584 to 1612 ms) and change 12 won that back (1580 ms).
- The JavaScript is 2.5 KB (0.3%) larger before compression.
- Market flow, relative strength and tracked wallets hold 2 more page elements.

### Did the look change?

12 views were compared in dark and light, on desktop and mobile. At most 0.0024%
of the pixels differ, and 37 of the 48 pictures are identical. The old build
compared with itself differs in at most 0.0196%.

Some of the 16 smaller icons are not identical to the old ones. At the size the
app shows them (20 px, on 1x, 2x and 3x screens) the Meta icon differs in up to
3% of its pixels and NEIRO in up to 1.1%, by at most 64 of 255 levels. The
others stay at or below 0.5%. On a 1x screen 13 of the 16 are identical.

The liquidation map moves less while it loads: its layout shift fell from 0.115
to 0 in 8 of 10 loads (1 of 4 with a CPU four times slower). No other page
shifted measurably more or less.

## What was changed

Each commit message has the numbers for that change alone, from the first round.
The second round measured changes 1 to 6 and 9 to 12 again one by one (12 with
two small fixes on top), and each gain held. Changes 7 and 8 were checked in the
built files. The commit for change 7 says 1.66 to 0.56 MB compressed; the second
round found 1.38 to 0.55 MB.

1. **Pages and charts show as soon as their code has loaded.** React holds a
   loading placeholder for at least 300 ms before it shows what replaced it.
   A page with a chart hit that twice. `PromptSuspense` re-renders when the
   code arrives, which avoids the wait.
2. **Number and date formatters are reused.** Tables built a new
   `Intl.NumberFormat` for each cell. `src/lib/intl.js` keeps at most 100. Date
   formatters are kept apart by time zone, so dates stay right when the
   computer's zone changes while the page is open.
3. **The unstaking page updates only what changed.** Its one-second clock
   redrew the bar chart and every row. Now a row redraws when its own countdown
   text changes, and nothing runs while the tab is hidden.
4. **Charts download together with their page** instead of after its data.
5. **Market-flow cards redraw only when their data changes.**
6. **The TWAP countdown stops in hidden tabs.**
7. **16 token icons are smaller.** Fifteen stored their outlines far more finely
   than a screen can show, and one contained a 3,157-pixel picture.
8. **Geist Mono downloads once.** Both weights pointed at identical files.
9. **Files with a hash in their name are cached for a year.** Before, each visit
   asked the server about every file again. `public/assets/404.html` makes a
   missing file a real 404. Without it, Pages answers with `index.html`, and
   browsers would keep that under the script's name.
10. **The liquidation chart is drawn once per refresh** instead of twice.
11. **Liquidation bars are plain shapes.** Recharts wraps every bar in its own
    group with event handlers. They are clipped at the sides only, as recharts
    does; clipping the bottom too removes color from the last row of pixels.
12. **The first page's code is requested before React renders** instead of when
    its route first draws.

## What was tried and dropped

These figures are from the first round, on the MacBook Pro. They were not
measured again.

- **Preloading the visited page's code from `index.html`.** On the slow
  connection the largest paint came earlier (1616 to 1244 ms) but the first
  paint came later (1004 to 1176 ms), because the page's code competes with the
  main script. Asking for it at low priority changed nothing (1016 to 1180 ms).
- **Drawing each side's liquidation bars as one path.** Faster still, but Chrome
  smooths one big path differently from many thin ones: 3.8% of the pixels on
  desktop and 4.6% on mobile changed.
- **Keeping each tracked wallet's moves between updates.** No gain: 8354 ± 686
  against 8520 ± 545 million instructions to load the page.
- **Turning tracked wallets' fills into numbers once.** No gain in time, and the
  page's JavaScript memory grew from 18 to 32 MB.
- **Skipping in-between states while tracked wallets arrive**
  (`useDeferredValue`). No gain: 8630 ± 1213 against 8969 ± 1276 million
  instructions.
- **Finding 4-hour chart buckets with arithmetic instead of dates.** No gain:
  6218 ± 105 against 6171 ± 33 million instructions for eight clicks.

The last three came one after another, which is where that round stopped. Most
of the time that is left is spent inside React and recharts.

## What could still be done

- `index.html` opens an early connection to `api.qwantify.io`, but only the
  server functions call that host. The browser calls `api.hypurrscan.io`, which
  gets no early connection. Swapping them should help a first visit, but it
  can't be measured without contacting those hosts.
- Nothing refers to `public/logo.png` (3.2 MB) or `public/fonts` (88 KB) in this
  repository. If nothing outside links to them either, they can go.
- Preloading the page's code from `index.html` (see above) is worth having if an
  earlier largest paint matters more than an earlier first paint.
- `/tracked` works out every wallet's figures again each time one arrives. Doing
  it per wallet and merging would need the totals, signals and timeline to be
  rewritten.
- The market-flow and wallet charts still use recharts' own bars. Plain shapes
  helped the liquidation map because it has 1,500 bars. These have far fewer.

## Not measured

- Safari, iPhone and iPad.
- The deployed site, its real API delays and connection setup.
