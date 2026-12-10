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

## Model library sources

The built-in searchable library links directly to permissively licensed, browser-fetchable models:

- [KayKit Adventurers](https://kaylousberg.itch.io/kaykit-adventurers) — CC0, Kay Lousberg (Knight, Mage, Rogue, Barbarian, Hooded Rogue)
- [RobotExpressive](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf/RobotExpressive) — CC0, Tomás Laulhé / Don McCurdy
- [Fox](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) — CC0 model, CC-BY 4.0 rig/animation
- [Poly Pizza](https://poly.pizza) — Mako (CC0, Quaternius), Chibi Witch (CC0, AliceCassie), Lowpoly Chibi (CC BY 3.0, mehreen1919)

Licence and credit are shown on every library card. Imported files stay in the plugin's local data directory (`haven/` and the browser asset store).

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
