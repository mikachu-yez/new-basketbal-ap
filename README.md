# ArcLab — GitHub Pages edition

Browser-only static edition of the supplied ArcLab prototype. No build step, Python server, API key, or dedicated GPU required.

## Publish
1. Extract this ZIP. Create a new public GitHub repository called `arclab`.
2. Upload the extracted contents to the root of the main branch (including `index.html`, `.nojekyll`, `js`, `models`, and `vendor`). Keep folders intact. Do not upload the ZIP itself.
3. In Settings > Pages > Build and deployment, choose Deploy from a branch, then main and / (root), and Save.
4. Open the HTTPS site URL displayed in Settings > Pages on your phone in Chrome.

## Use
Tap Start camera and grant camera access. Select Battery saver on slower phones. Position the phone securely so your body, ball and rim are visible. Calibrate hoop by tapping both rim edges, then Start analysis. Review estimated outcomes and correct errors in the shot log. Recorded video analysis also works.

The model and runtime are bundled locally. No camera footage is uploaded in this edition. Microphone is not requested. History stays in the browser. GitHub receives normal website asset requests. Laptop processing is disabled for this static edition.

## Validation
Original project: 10 algorithm tests passed again, and all seven runtime/model asset checksums verified. A fresh browser test was attempted but local navigation was blocked by the execution environment. See VALIDATION.md for the original project's reported tests; these were not independently reproduced on a physical phone. Real basketball shot accuracy is not validated. This package is ready for upload but is not a deployed site.

See LICENSE and THIRD_PARTY_NOTICES.md for licensing.
