# Performance

How fast the dashboard is, how that is measured, and what has been tried.
Measured on 21 and 22 December 2026 on a MacBook Pro M4 Pro (10 performance
and 4 efficiency cores, 48 GB) with macOS 27.2.1, Google Chrome 159.0.8154.113
and Node 26.14.
Safari was not measured, because it can't be automated here.

## Run it

```sh
npm run perf                                   # build this source, measure every scenario
npm run perf -- --only load,idle-unstaking     # some scenarios
npm run perf -- --vs OLD_BUILD                 # compare a saved build (before) with this source (after)
npm run perf -- shots --vs OLD_BUILD           # compare screenshots of both, pixel by pixel
npm run perf -- open --only idle-unstaking     # hold one page open and print Chrome's process id
```

To save a build to compare with, run `npm run build -- --outDir OLD_BUILD` and
copy `_headers` into that folder.

Every scenario ten times takes roughly half an hour; `-n 3` is enough for a quick
look. The benchmark needs Google Chrome and nothing else. It serves the production
build on localhost the way Cloudflare Pages does (Brotli, ETags, `_headers`),
answers every API from made-up data in `scripts/perf/fixtures.mjs`, and blocks
every other host. No real market, wallet or account is contacted.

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

Before is commit `7f9743d`. After is the last code change on this branch.

### Opening a page

"Chart drawn" is when the page's main chart first shows data.

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Market flow: largest paint | ms | 348 ± 4 | 78 ± 4 | 10 | better |
| Market flow: chart drawn | ms | 724 ± 15.9 | 116 ± 2.97 | 10 | better |
| Market flow, second visit: largest paint | ms | 340 ± 10 | 68 ± 0 | 10 | better |
| Market flow, second visit: chart drawn | ms | 721 ± 27.3 | 115 ± 8.3 | 10 | better |
| Wallet: largest paint | ms | 340 ± 3 | 80 ± 19 | 10 | better |
| Wallet: chart drawn | ms | 735 ± 7.47 | 112 ± 7.55 | 10 | better |
| Tracked wallets: largest paint | ms | 622 ± 48 | 356 ± 25 | 10 | better |
| Tracked wallets: chart drawn | ms | 421 ± 19.2 | 132 ± 12 | 10 | better |
| Unstaking: largest paint | ms | 340 ± 7 | 78 ± 4 | 10 | better |
| Unstaking: chart drawn | ms | 397 ± 12.7 | 97 ± 1.18 | 10 | better |
| Liquidation map: largest paint | ms | 340 ± 10 | 76 ± 56 | 10 | better |
| Liquidation map: chart drawn | ms | 564 ± 19.1 | 117 ± 2.05 | 10 | better |
| Relative strength: largest paint | ms | 338 ± 8 | 76 ± 7 | 10 | better |
| Relative strength: chart drawn | ms | 702 ± 26 | 110 ± 5.4 | 10 | better |
| Market flow, slow: largest paint | ms | 1596 ± 12 | 1592 ± 6 | 7 | within noise |
| Market flow, slow: chart drawn | ms | 3431 ± 14 | 2817 ± 15.4 | 7 | better |
| Market flow, second visit, slow: largest paint | ms | 964 ± 12 | 344 ± 0 | 5 | better |
| Market flow, second visit, slow: chart drawn | ms | 1940 ± 17.9 | 786 ± 12.4 | 5 | better |

First paint did not change on a fast connection. On the slow one it was about
8 ms later in two separate comparisons (1000 to 1008 ms and 1004 to 1012 ms),
which is at the edge of what can be measured.

Main-thread time in the first 4 seconds (14 seconds when slow):

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Market flow | ms | 171 ± 10.6 | 135 ± 10.2 | 10 | better |
| Market flow, second visit | ms | 179 ± 22.1 | 134 ± 12.8 | 10 | better |
| Wallet | ms | 152 ± 7.35 | 116 ± 4.98 | 10 | better |
| Tracked wallets | ms | 345 ± 46.6 | 345 ± 24.3 | 10 | within noise |
| Unstaking | ms | 248 ± 13.3 | 116 ± 7.12 | 10 | better |
| Liquidation map | ms | 292 ± 19.3 | 117 ± 2.34 | 10 | better |
| Relative strength | ms | 122 ± 24.6 | 98.3 ± 2.06 | 10 | within noise |
| Market flow, slow | ms | 651 ± 19.5 | 626 ± 15.4 | 7 | better |
| Market flow, second visit, slow | ms | 636 ± 2.79 | 601 ± 4.13 | 5 | better |

### Using a page

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Refresh the liquidation map: typical click to next paint | ms | 125 ± 5.55 | 7.95 ± 0.95 | 5 | better |
| Refresh the liquidation map: slowest click to next paint | ms | 131 ± 3.1 | 12.4 ± 1.4 | 5 | better |
| Refresh the liquidation map: main thread per click | ms | 241 ± 0.96 | 46 ± 4.38 | 5 | better |
| Market flow, 8 controls: typical click to next paint | ms | 19.5 ± 1.35 | 19.7 ± 5.96 | 10 | within noise |
| Market flow, 8 controls: main thread per click | ms | 75.8 ± 3.1 | 67.6 ± 4.67 | 10 | better |
| Wallet, 6 tabs: typical click to next paint | ms | 19.7 ± 1.65 | 20 ± 3.2 | 5 | within noise |
| Wallet, 6 tabs: main thread per click | ms | 41 ± 2.14 | 38.1 ± 3.79 | 5 | within noise |
| Relative strength, moving over the chart: main thread per move | ms | 2.45 ± 0.031 | 2.32 ± 0.13 | 5 | within noise |

"Next paint" is the first frame after the click. New data arrives and is drawn
later, and the main-thread row includes that work.

### Leaving a page open

| What | Unit | Before | After | Runs | Result |
| --- | --- | --- | --- | --- | --- |
| Unstaking: Chrome's CPU | % | 6.04 ± 0.44 | 1.84 ± 0.11 | 5 | better |
| Unstaking: main thread | ms/s | 36.8 ± 0.46 | 6.42 ± 0.76 | 5 | better |
| Unstaking, hidden tab: Chrome's CPU | % | 20.8 ± 2.09 | 0.39 ± 0.083 | 5 | better |
| Unstaking, hidden tab: main thread | ms/s | 185 ± 18.7 | 0.18 ± 0.16 | 5 | better |
| Market flow: Chrome's CPU | % | 2.43 ± 0.1 | 2.53 ± 0.045 | 5 | within noise |
| Market flow: main thread | ms/s | 9.19 ± 0.3 | 8.93 ± 0.16 | 5 | within noise |
| Market flow, hidden tab: Chrome's CPU | % | 0.4 ± 0.064 | 0.38 ± 0.23 | 5 | within noise |
| Market flow, hidden tab: main thread | ms/s | 1.33 ± 0.19 | 0.26 ± 0.052 | 5 | better |
| Unstaking: Chrome's energy | mW | 103 ± 18.4 | 8 ± 4.15 | 5 | better |
| Unstaking: interrupt wakeups | per s | 26.6 ± 0.1 | 20.1 ± 0.5 | 5 | better |
| Unstaking: Chrome's memory | MB | 600 ± 12 | 497 ± 3 | 5 | better |
| Unstaking, hidden tab: Chrome's energy | mW | 21.8 ± 4.29 | 3.19 ± 1.05 | 5 | better |
| Unstaking, hidden tab: interrupt wakeups | per s | 15.9 ± 0.11 | 14 ± 0.11 | 5 | better |
| Unstaking, hidden tab: Chrome's memory | MB | 358 ± 4 | 349 ± 4 | 5 | within noise |
| Market flow: Chrome's energy | mW | 15.1 ± 3.67 | 15.7 ± 3.35 | 5 | within noise |
| Market flow: interrupt wakeups | per s | 31.2 ± 0.52 | 27.3 ± 3.44 | 5 | within noise |
| Market flow: Chrome's memory | MB | 533 ± 2 | 611 ± 1 | 5 | within noise |

The energy, wakeup and memory rows come from macOS counters for the whole
Chrome process tree, read by a tool that is not part of this repository.

Market flow's memory looks 78 MB higher because it was read once, 16 seconds in.
Chrome's GPU process switches between about 216 and 299 MB in both builds as the
page updates. Averaged over 75 seconds it held 263 MB in both (5 passes each).

### Size

| What | Before | After |
| --- | --- | --- |
| Whole build | 9.10 MB | 7.01 MB |
| SVG images, mostly token icons | 4.52 MB | 2.44 MB |
| JavaScript, uncompressed | 999.5 KB | 1,001.9 KB |
| First visit to market flow, downloaded | 626 KB | 609 KB |

### What got worse

- The JavaScript is 2.4 KB (0.2%) larger before compression.
- Market flow and relative strength hold 2 more page elements (3,483 instead of
  3,481 on market flow).
- First paint on a slow connection may be 8 ms later, as described above.

### Did the look change?

12 views were compared in dark and light, on desktop and mobile. At most 0.0196%
of the pixels differ, which is also the most the old build differs from itself.

## What was changed

Each commit message has the numbers for that change alone.

1. **Pages and charts show as soon as their code has loaded.** React holds a
   loading placeholder for at least 300 ms before it shows what replaced it.
   A page with a chart hit that twice. `PromptSuspense` re-renders when the
   code arrives, which avoids the wait.
2. **Number and date formatters are reused.** Tables built a new
   `Intl.NumberFormat` for each cell. `src/lib/intl.js` keeps at most 100.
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
    group with event handlers.
12. **The first page's code is requested before React renders** instead of when
    its route first draws.

## What was tried and dropped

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

The last three came one after another, which is where this round stopped. Most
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
