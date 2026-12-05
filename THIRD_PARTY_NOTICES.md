# Sources and licenses

Reviewed 5 December 2026. ArcLab application code is an independent implementation; no source, trained weights, datasets, profiles or visual assets were copied from the two inspiration repositories.

## Inspiration repositories

| Repository | Inspected revision | Finding | Use in ArcLab |
| --- | --- | --- | --- |
| https://github.com/jmakula87/shotlab | `0bc10990630e2137f33e037016d8fd32d69b72e0` (`master`) | GitHub license metadata is null; the complete recursive tree contains no LICENSE, COPYING or NOTICE file. | Read the root and app READMEs for feature/architecture context; no code or assets reused. |
| https://github.com/knolen923/ai-basketball-shot-trainer | `4040f0583e7f256a124baac02c1ff12885b3906a` (`main`) | MIT, copyright 2026 Nolen K.; inspected LICENSE, README and `aiTrainer.py`. | Conceptual reference for joint angles, HSV and manual hoop calibration; no Python code translated or copied. |

The machine-readable repository tree/license audit is in `repository-audit.json`. Absence of a license is not permission to reuse source. The tracker and state machine here were written independently. They retain an unknown outcome instead of assuming a missed detection is a missed shot.

## Bundled dependencies

- **MediaPipe Tasks Vision 0.10.21**, Google LLC, Apache-2.0. Includes `vision_bundle.mjs`, SIMD and non-SIMD WASM loaders/binaries. Original license comments remain in the supplied files. Full license: `vendor/MEDIAPIPE-LICENSE.txt`. Package metadata: https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/package.json . Upstream: https://github.com/google-ai-edge/mediapipe . Files are unmodified.
- **Pose Landmarker Lite, float16, model version 1**, Google / MediaPipe, BlazePose GHUM. Bundled from https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task . Apache-2.0 model distribution; upstream model card: https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf . Official model collection: https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite . Model file is unmodified.
- **Optional OpenCV and NumPy** are installed by the user for Python mode; no Python wheels are bundled. OpenCV uses Apache-2.0; NumPy uses BSD-3-Clause. Their installed distributions include their notices and component licenses.

The website uses system fonts and an original vector icon/empty-state court illustration. No paid data, models or APIs are required. See `asset-checksums.json` for hashes of the shipped model/runtime. The MIT license for this application's own code does not replace licenses of dependencies.

## Validation assets (not distributed)

Pipeline testing used Google's public `https://storage.googleapis.com/mediapipe-assets/pose.jpg` sample, converted to a short stationary-pose video with a generated orange ball. This was test input only, not real basketball footage, and is not included in `web/` or the deliverable archive. No user footage was accessed.
