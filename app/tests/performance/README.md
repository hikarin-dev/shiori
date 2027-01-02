# Reader measurements

Build the site with `npm run build` from the repository root. The runner uses the app and Desktop development dependencies, a local Chrome installation, an ephemeral loopback site, a disposable Desktop library and a throwaway browser profile. It does not use a running instance or the user's library.

Run the scorer and marker checks with `node --test app/tests/reader-coverage.test.mjs app/tests/browser/reader-coverage.browser.mjs`. Run the short comparison with `node app/tests/performance/reader.mjs`. Each output line is JSON. These timings are diagnostics, so they have no fixed pass threshold in the regular tests.

A short dense WebP run in PowerShell

```powershell
$env:DETAIL = '1'
$env:PAGES = '10'
$env:STAGES = '1'
$env:RATES = '30,120'
node app/tests/performance/reader.mjs
```

To start turning 120 ms after the reader controls appear, use these settings in a fresh PowerShell session.

```powershell
$env:FROM_READY = '1'
$env:SETTLE_MS = '120'
$env:CAPTURE = '0'
$env:CADENCE = '1'
$env:PIPELINE = '1'
$env:DETAIL = '1'
$env:MODES = 'strip'
$env:VIEWS = 'study'
node app/tests/performance/reader.mjs
```

| Variable | Default | Meaning |
|---|---|---|
| PAGES | 12 | Pages per direction. Use an even count for either paired mode. The marker supports up to 2,047 page IDs including the starting spread. |
| TAIL | 0 | Add this many fixture pages past the turnaround to measure reads beyond the route. The total including the starting spread must fit the 2,047 markers. |
| RATES | 120 | Comma-separated pages/s. Both double layouts advance two pages per step. |
| ENGINES | classic,webgpu,webgl2 | Requested backends. A silent fallback fails the run. |
| MODES | single,double,strip,double-strip | Fit height for page modes. Both strips use the full width. A double strip visit requires both pictures and both sets of lettering together. |
| VIEWS | translate,study | Also accepts off and rendered. Translate uses editable text. Study uses vertical source text. Rendered stores an image. |
| CODEC | webp | Also accepts jpeg. |
| DETAIL | 0 | Set 1 for deterministic high-entropy backgrounds. The default simple bars compress very well and mainly exercise lettering and navigation. |
| VARIED | 0 | Set 1 to mix grayscale and colour pages, three bundled fonts, variable line lengths, sizes, bold and italic runs. |
| THUMBS | 1 | Seed thumbnails before timing. Set 0 to clear them in the disposable library before each tab and include generation work. |
| STAGES | unset | Set only to isolate stages, 1 to run them before navigation, or delivery for paired Desktop reads at four concurrent requests. |
| DELIVERY | 0 | Set 1 for Desktop image byte accounting without running a control. Both comparisons enable these counts automatically. |
| COMPARE_HEADERS | 0 | Set 1 to compare full and compact single-image decoder replies over the same direct path. Use with STAGES=delivery or X navigation. Choose only one comparison. |
| COMPARE_DELIVERY | 0 | Set 1 to pair fresh tabs with and without the direct Desktop page reply. Use REPEAT to alternate order. |
| CADENCE | 0 | Set 1 for main-thread callback rate, 95th-percentile callback gap and input dispatch delay during discrete turns. The sample spans first through last scheduled input. Report these separately from GPU draws and captured pages. |
| CALIBRATE | 0 | Set 1 to measure animation callback cadence and capture delay in a separate tab before trials. |
| POWER | unknown | Label the hardware power setting in the calibration record. This does not change the machine's settings. |
| OPEN | 0 | Set 1 to record from before navigation and measure the first matching composition from navigation time origin. Requires capture. |
| SETTLE_MS | 1800 | Initial wait in milliseconds after the reader and input clock open. FROM_READY changes the start of this interval. |
| FROM_READY | 0 | Set 1 for a fixed delay from the first animation frame with the loading screen hidden and a numeric page counter. Requires discrete turns, CAPTURE=0 and no replay. |
| REPLAY | 0 | Set 1 to run a complete unscored round trip before timing discrete turns. The reader retains its usual cache limits. |
| TEXT | unset | Supply a positive sample count to isolate lettering on the first visible page instead of navigating. Use translate and study views. |
| SWAPS | unset | Positive number of rounds toggling off and on, followed by that many rounds saving and restoring the first page while open. Use translate, study or rendered, with PAGES at least 2 and capture enabled. Rendered also switches directly to Study and back. |
| INSPECT | 0 | Set 1 to leave the network inspector active during both settling and navigation. By default it disconnects once the input clock has loaded. This can substantially slow delivery. |
| PIXELS | unset | Set a positive CSS pixel speed with MODES=strip or MODES=double-strip to replay ordinary wheel input in both directions. The paired route covers half as many row heights for the same page count. Reports motion and dispatch times independently of discrete paint counts. |
| PANEL | unset | Set 1 with PIXELS to change the viewport width during each leg and draw a synthetic pen stroke on a separate canvas. |
| HZ | measured or 144 | Sets the extra grace interval. With CALIBRATE=1 and no HZ override, the median callback interval without recording supplies the grace period. It does not configure the display. |
| REPEAT | 1 | Alternate engine order on successive rounds. |
| CAPTURE | 1 | Set 0 to compare input dispatch without screencasting. |
| SUBMISSIONS | 0 | Set 1 for the X render worker's last submitted pages on each tick. Discrete trials fail if any synthetic page failed to decode. Includes extra diagnostic work. Can run with CAPTURE=0. |
| PIPELINE | 0 | Set 1 to include SUBMISSIONS plus per-stage counts and durations on discrete Engine X runs. TRACE also prints raw events. |
| TRACE | unset | Set 1 to print the individual timed inputs and marker observations. |

Discrete trials report `firstInputMs` from the start of navigation to the first dispatched wheel event. With FROM_READY=1, `readyMs` records when the reader controls appeared. A picture can still be loading then. The scheduled turn is at `readyMs + settleMs`. Setup that overruns this deadline increases `firstInputLateMs`. The original deadlines and the list of loaded pages at the scheduled turn still apply. Use `preparationMs` for controller setup time only. Compare trials with the same clock setting and check late inputs alongside the score.

With PIPELINE=1, counts include preparation, repeated work and speculative pages through each cutoff. The first 120 ms cutoff is capped at the end of a shorter trial. File arrivals are on the render worker. Text readiness is the first report of a prepared text scene after each build. Timings include jobs completed by the end of the trace. The first file-to-upload value follows page 1 through settling, including retries. Decode-to-upload time matches the exact job and includes queuing and GPU validation. These timings measure application work, separate from disk throughput and display.

For discrete Engine X trials, `pipeline.atDeadline` groups scheduled page visits by the furthest image stage recorded strictly before that visit ends. It counts both pages of a spread at its slower half's stage. `noFile` includes pages the reader never requested. `fileOnly`, `sent` and `decoded` distinguish arrival, dispatch and a decoder reply. `evicted` means the worker dropped a texture without replacing it by that deadline. `uploaded` can include a partial texture or a late replacement. The figures describe progress on static pages and do not establish sharpness, lettering or display. `firstTargetUploadMs` measures when the first turn's last required page got its first upload relative to the scheduled start. Negative values mean all required pages were uploaded early, and null means the trace lacks an upload.

The `pipeline.promotedDecodes` count includes completed jobs that moved ahead of the normal queue to finish a spread by the end of the trace. A promotion does not guarantee an upload or a visible frame. The fifth field of each completed `decodeLog` entry is 1 when promoted and 0 otherwise. Older traces omit it.

`pipeline.inFlightAtReversal` follows decodes already running when the driver sends the first backward input. By the scheduled end, each job has an upload (`uploaded`), a result without a matching upload (`decodedOnly`), or no recorded completion (`unfinished`). Retrying the same page cannot credit an earlier job. A result may still upload after the trial. If the first backward input arrives after the trial ends, the field is null. The cumulative `pipeline.reversal` cutoff stays on the original schedule.

The `pairs.forward` and `pairs.back` tables in `pipeline.atDeadline` count **spreads**. Each spread contributes once, with both stages in pipeline order regardless of which side arrived first. For example, `fileOnly+uploaded` means the partner of an uploaded page had its file but no recorded dispatch by the deadline. Compare with `fileOnly+fileOnly` to tell whether prioritizing a single missing partner could help. Single-page visits leave the tables empty. These use the same static stage history as the page counts, so an eviction remains recorded until a replacement upload.

Within that report, `missingFiles` counts **individual** page visits that have yet to reach the render worker. If just one side is missing, both pages score `noFile` and only the missing page enters this breakdown. For the active picture variant, `unrequested` means the page never reached the main thread's request list, `withdrawn` means it left before reading began, and `queued` means it is waiting for a slot. The remaining states cover a read in progress, a file posted but still in transit, or a discarded result. The opening page can reuse a file read during setup. These events cover the reader's own queue and include no image bytes.

On discrete strip turns `submitted.leadingRow` reports on-time page visits for the first visible row. A short row can show another below it. In double strip both target pages and any required text must still match together in the leading positions. The usual `forward` and `back` scores require an exact match across all visible slots. Only those strict results contribute delivery credits.

With SUBMISSIONS=1, `submitted.forward.atStart` separates visits by the last loaded-page list published before the input clock starts. A spread belongs to `loaded` only if both pages were listed. Each group reports requested and on-time pages using the same deadlines as the full trace. A loaded strip page can be a first-screen texture. Pending pages may already have files or jobs in flight. Use separate evidence for physical display or cold SSD reads.

The fixture has 2,400 × 3,400 pixels and 72 bubbles per page. It exercises layout under repetition and is deliberately easy to identify. It does not reproduce real font variety or image content. High-detail WebP pages cost about 6 MiB of temporary storage per original/clean pair, plus the rendered image when requested. Start small. Long runs cost more time to encode, and captured PNGs stay in memory until the end of each trial.

## Interpretation

An independent worker schedules held-button wheel inputs, using up to one CPU core at high rates. Input remains on the main thread. A delayed dispatch keeps its original deadline. The run waits for an initial matching frame when capturing. The default warm-up lasts 1.8 s. The network inspector is disabled before timed navigation since recording each socket payload can distort delivery. The stage sweep measures both versions on the same data.

- `onTime` counts requested page visits whose matching picture and ink first appeared in a captured frame within the scheduled window after dispatch. A double spread earns two together. `withGrace` permits one additional configured refresh, capped at reversal.
- `inOrder` counts page visits observed in sequence before the end of each leg, including late ones. `observedPagesPerSecond` uses that count. The observed p50, p95 and p99 times cover only those confirmed visits. The end-of-run counter check in `returned` cannot establish a visual landing.
- `noSample` counts requested pages with no capture in their time window. `sampledAfterInput` counts pages with a sample after dispatch in that window. Late inputs can leave no such opportunity. `longestUnconfirmed` includes these gaps. `unreadableFrames` includes missing, obscured and undecodable markers. `mismatchedFrames` counts readable image and lettering IDs that disagree. `partialFrames` counts samples with some ready slots but an incomplete or extra set. `staleFrames` counts complete samples of the wrong pages after dispatch.
- Calibration compares 60 animation callbacks with and without recording and matches numbered patterns to estimate capture delay. `cadenceCeiling` estimates how many pages the callbacks can cover per leg. It assumes a steady cadence and counts both pages in a spread. Use `firstCorrectMs` to compare fresh tabs under the same instrumentation. It includes startup with network inspection active. Missing matches are null.
- `reverseMs` and `landingMs` measure time from dispatch to the first matching observed change. A null means it was unconfirmed. Captures continue for 650 ms after dispatch ends.
- The stages use three passes over up to 24 clean backgrounds at increasing concurrency. `folderWarm` reads verified copies of the same bytes directly from the temporary gallery folder. Setup and verification warm the OS cache. This test cannot estimate cold disk speed. `library` reads the records and pictures through Desktop, `metadata` omits the pictures and `encode` packs a complete Blob reply from memory. `desktopWithInspector` and `desktop` measure delivery to the browser with network inspection on and off. `desktopDecoder` requests an owned byte view with inspection off. `decode` uses in-memory Blobs, `decodeBytes` uses the owned views. Each decode closes the image immediately. Decoding excludes upload, lettering and drawing. The runner checks total compressed bytes in each image stage. MiB/s refers to compressed bytes or encoded wire bytes.
- The delivery comparison reads up to 24 clean images five times per condition with network inspection disabled. `direct` enables the server's fast path for large individual page files. The control uses a Blob and a contiguous message. `serviceMs` and `receiptMs` report p50, p95 and p99 for the library call and the entire browser request. The header comparison keeps direct delivery enabled in both conditions. `compact` enables the decoder's reduced record and `headerBytesPerRead` reports the average number of bytes in the received frame outside its compressed picture.
- In discrete turns `delivery.bytes` counts completed Desktop pageGet image bytes from opening through the 650 ms settling period. This excludes headers, thumbnails and lettering. Once per page and variant, `requestedBytes` counts images matching the requested view, `alternateBytes` counts other versions of those pages and `outsideBytes` counts images beyond the route. `repeatedBytes` counts subsequent reads. These four groups sum to the total. `missingFiles` counts target images never served in that window. `preparedBytes` counts requested bytes read by Desktop through the scheduled first turn with FROM_READY=1. Otherwise the cutoff is just before mouse-down, including any replay. It does not establish browser receipt.
- The `captured` and `submitted` byte counts give each matching file credit once across both directions. An on-time hit on either leg qualifies. These are conservative intersections with the same ordered and deadline scores, excluding the opening frame. A null means the corresponding probe was off. A missing match cannot establish waste. Even a file outside the route could help if the reader kept going.
- The text run builds a sibling layer with the same CSS and fonts. It measures parsing, metadata preparation, DOM construction, layout and a last-bubble change. X also measures reading positioned glyphs, transferring a typed buffer through structured clone, and recomputing the edited scene. It checks every key and glyph against a fresh layout after the change. Each timing array contains p50, p95 and p99 milliseconds after three warm-ups. These measurements exclude deferred observers, Classic outline painting, GPU work and presentation. The edit applies only to the temporary DOM.
- The swap run requires a transition into a matching frame after button activation or resolution of the local write. A retained frame or partial ink over the original cannot confirm a swap. A separate green stripe identifies the rendered image when it has the same page and ink as Study. `originalFlashes` counts readable original images observed during direct Study and rendered switches. Misses are null and excluded from warm percentiles. The first round supplies the cold observations. Each new revision uses another fixture page's image and lettering. The measurement includes capture latency.
- The optional `submitted` counts require a texture marked sharp by X and a glyph run for text views. They ignore camera targets, cannot independently check the lettering revision or sharpness and do not confirm GPU completion or display. `placeholderTicks` counts render ticks where at least one visible slot has no image. `unsharpTicks` flags a lower quality texture. Both can occur in one tick. Use `ticks` as the denominator. Missing observations never count as placeholders.
- Continuous motion uses trusted wheel input and the first row's reported position. A slow dispatch can lengthen a leg. Stationary samples include a 500 ms landing period. This mode does not measure image readiness or letters. Resizing changes row heights and therefore the remaining scroll distance. Pen times cover event dispatch and the next animation callback. Neither measures physical display latency.

Screen capture can miss frames and add load. These are observed marker counts at reduced capture resolution. The display's physical refresh, all visible pixels, every glyph, exact revisions and full image quality need independent verification. Never infer that each unconfirmed page was skipped or that every unreadable sample was blank.
