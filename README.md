# Teto Study Buddy

A local LearnHarness companion. Teto reads the current teaching or practice material inline, highlights each sentence as it is spoken, and can use a different VRM/GLB model in the floating companion circle.

There is no full reader and no Chibi Haven village. Reading happens inline. The only 3D companion surface is the circular floating model.

## Features

- **Inline reading:** click a paragraph or sentence to start; Teto highlights the sentence and the current word. There is no separate reader window.
- **Voice:** Fish Audio by default, with Edge, RVC and GPT-SoVITS options in Settings.
- **Companion circle:** shows the built-in Teto portrait, an imported VRM head, or a GLB model. Drag to move, click to pause/continue, double-click to change the model.
- **Model library:** search a curated library of 3D models and install one in one click — no searching the web or manually finding files. Models are saved locally.
- **Import:** use the library's **Import VRM / GLB** control for a local file.
- **Leveling:** reading XP, levels, titles and daily streaks using the MEE6-style curve. The current level/title is shown on the home view and the companion badge.
- **Local only:** no cloud save, no remote profile, no model marketplace account.

## Model selector

Double-click the circular companion (or use **Select model** on the home view) to open the model selector.

- Search `spongebob` to see the available fan-made SpongeBob variants:
  - SpongeBob Classic
  - SpongeBob Fry Cook
  - SpongeBob Karate
  - SpongeBob Cowboy
- Every card shows the model's real online preview. **Install** downloads the direct GLB when the source allows it; **Open** opens the source page for the others.
- **Built-in Teto** returns to the original portrait.
- **Import VRM / GLB** still accepts a local file.
- The selector is paged and fixed-size: no page or panel scrolling.

Sources: [Poly Pizza](https://poly.pizza/m/fNyDdkUVVd1) (CC-BY 3.0, direct GLB) and [Sketchfab](https://sketchfab.com/3d-models/low-poly-spongebob-squarepants-1788ef9b785245dd9e2a6628ad01399c) previews (Free Standard / CC Attribution; download from their pages). The SpongeBob character is copyrighted; these are third-party fan models, not official assets.

## Install / update

```sh
cd teto-study-buddy
npm test
npm run build
node scripts/install-local.mjs ~/.config/LearnHarness/data/plugins
# restart LearnHarness
```

For the Antigravity profile installed here:

```sh
node scripts/install-local.mjs ../learnharness-run/data/plugins
```

Then enable **Teto Study Buddy** in Settings → Community plugins and restart LearnHarness.

## Using it

- Click a paragraph in a teaching/practice chat to start reading.
- Drag the circular companion to move it; click to pause/continue.
- Double-click the companion (or use **Change companion model** on the home view) to open the model library.
- Search for `knight`, `fox`, `robot`, `chibi`, etc.; press **Install**; the circle swaps to that model.
- **Use** under Installed switches back to a saved model or the built-in Teto portrait.
- **Import VRM / GLB** installs a local file and applies it.
- The level/title/streak stays on the home view and the companion badge; reading XP updates it without a reload.

## Files

```
src/main.js             activation, inline reading, companion, model library
src/model-library.js    searchable/installable companion model dialog
src/floating-head.js    circular companion stage and drag/click behavior
src/stage3d.js          VRM/GLB stage
src/inline-reader.js    CSS Custom Highlight API reader
src/reading-plan.js     exact DOM ranges and sentence/word plans
src/backend.cjs         TTS, voice references, model storage
src/reader/             settings, assets, progress
```

## Notes

- Teto's character rights belong to their respective holders. The bundled VRM is CC-BY-SA 4.0 by Fahmi4869; see `THIRD-PARTY.md`.
- Do not redistribute the RVC model or voicebank.
- Model library downloads need network access; imported/saved models then work offline.
