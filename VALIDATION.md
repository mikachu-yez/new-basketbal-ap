# Prototype validation — 5 December 2026

This report separates executed checks from field validation that has not happened.

## Algorithm checks

10 regression tests passed using Node 26.13.0 on Windows. They cover aspect-correct joint angles, occlusion handling, orange component detection, distractor rejection, one-shot state transitions, estimated make/miss crossings, unknown outcomes after gaps, upward crossings, reset behavior, statistics denominators, and withholding measured coaching from manual entries.

These are deterministic synthetic cases, not real basketball precision/recall measurements.

## Browser execution

Executed in the Chromium-based in-app browser on Windows (reported user agent Chrome 158), on an **AMD Ryzen 5 3500U with Radeon Vega Mobile Graphics**. Pose inference used the CPU WebAssembly delegate, not a GPU backend.

| Check | Result |
| --- | --- |
| Website load | Passed; dashboard renders with empty statistics |
| Local MP4 selection | Passed; file read via object URL |
| Bundled model and worker | Passed; Pose Lite loads entirely from local files |
| Pose inference / overlay | Passed; visible skeleton and angles on public test image |
| Color tracking / path | Passed on generated moving orange ball |
| Video sampling | Completed 24 samples of a 2-second clip at the 12 fps profile |
| False shot on static pose fixture | 0 automatic events, as expected |
| Manual entry and correction | Passed; manual make changed to miss, missing metrics stayed blank |
| History | Passed; corrected metrics visible in saved session |
| Test-event deletion | Passed; dashboard returned to 0 events |
| Benchmark export | Passed; raw output saved in `browser-benchmark.json` |
| Responsive layout | Desktop 1440 × 1000 and phone 390 × 844 viewport checks; narrow layout had equal document/client widths (375 px excluding scrollbar) |
| Console errors during tested path | None observed |
| Hoop calibration | Passed; two pointer taps set normalized rim edges and rendered the calibration |
| Slow-motion replay | Passed; 0.25× selection and frame stepping |
| Synthetic live stream | Passed; the camera acquisition API was replaced by a canvas stream in a test-only harness; no physical camera was accessed |
| Silent live recording | Passed on that synthetic stream; recording stopped, replay opened, 0.25× playback and end-seeking worked even with a WebM reporting infinite duration |

The pose fixture used Google's public `pose.jpg` (a stationary pose), combined with a generated orange ball and an explicit TEST FIXTURE label. It is not real shooting footage, and is excluded from the deliverable.

## Recorded benchmark

The exported measurements are in `browser-benchmark.json`. Times vary with browser load and warmup. The first MediaPipe frame took approximately **375 ms**, so startup is slower than the median.

| Measurement | Observed |
| --- | --- |
| Pose inference, 24 fixture samples | Median **54.8 ms** (upper-middle convention used by the dashboard) |
| Ball tracking on fixture, 320 × 213 | Median **9.6 ms** |
| Completed fixture throughput including seek/decode overhead | **11.4 analyzed frames/s** |
| Standalone browser synthetic tracker, 60 × 320 × 180 | Initial run median **3.0 ms**, p95 **4.6 ms** |
| Exported repeat synthetic run | Median **1.7 ms**, p95 **2.6 ms** |
| Node synthetic tracker, 120 × 320 × 180 | Median **2.80 ms**, p95 **3.63 ms** |

The synthetic target was found in 60/60 generated frames. This does **not** imply 100% ball accuracy on actual footage. Synthetic and fixture measurements have different scene contents and dimensions. They are not interchangeable with sustained real-camera results.

## Optional Python service

Executed Python 3.12 with OpenCV 4.10.0 on loopback. Passed health/capability discovery, static HTML serving, JPEG color-ball tracking, and rejection of a request carrying an unrelated Origin. A generated test circle was returned near normalized (0.5, 0.5). No video frame persistence is implemented.

OpenCV dependencies are not bundled; install `server/requirements.txt` in your own virtual environment. End-to-end browser offloading also completed all 24 fixture samples, with no console errors observed. Its median pose time was **62.1 ms**, ball processing plus frame-transfer time **24.4 ms**, and throughput **9.0 analyzed frames/s**. Raw output is in `server-benchmark.json`. Browser-only processing was faster on this test, so it remains the default.

## Not yet validated

- Physical camera acquisition, actual rear-camera selection and silent live recording on a real phone.
- Real shooting-release precision/recall, make/miss accuracy, rim occlusions, rebounds and pump fakes.
- Sustained phone performance, heat, battery, memory and portrait-camera rotation.
- Trusted LAN HTTPS certificate setup or phone-to-laptop latency.
- A live GitHub Pages deployment or its Actions run; the deployment workflow and relative asset layout are provided, but no repository/account was supplied for publication.

Automatic outcomes remain estimates and missing evidence remains unclassified. No result from this report is preloaded into the user's shooting history.
