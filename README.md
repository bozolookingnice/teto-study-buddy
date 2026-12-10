# Teto Study Buddy

A local LearnHarness companion. Teto reads the current teaching or practice material inline, highlights each sentence as it is spoken, and can use a different VRM/GLB model in the floating companion circle.

There is no full reader and no Chibi Haven village. Reading happens inline. The only 3D companion surface is the circular floating model.

## Features

- **Inline reading:** click a paragraph or sentence to start; Teto highlights the sentence and the current word. There is no separate reader window.
- **Voice:** Fish Audio by default, with Edge, RVC and GPT-SoVITS options in Settings.
- **Companion circle:** shows the built-in Teto portrait, an imported VRM head, or a GLB model. Drag to move, click to pause/continue, double-click to change the model.
- **Model search:** the selector's search box queries Sketchfab live — type any subject and real models, previews, creators and licences come back over the Internet. Imported and installed models are saved locally.
- **Import:** use the library's **Import VRM / GLB** control for a local file.
- **Leveling:** reading XP, levels, titles and daily streaks using the MEE6-style curve. The current level/title is shown on the home view and the companion badge.
- **Local only:** no cloud save, no remote profile, no model marketplace account.

## Model selector

Double-click the circular companion (or use **Select model** on the home view) to open the model selector. The companion circle stays visible while you choose.

- The search box is a live Internet search. Every query (after a short debounce, or on Enter) is sent to the plugin backend, which asks Sketchfab and returns the first 24 matches.
- Each card carries the model's real thumbnail, its creator, its licence and **Free download** / **Animated** badges when Sketchfab reports them.
- **Open** takes you to the model page on Sketchfab, where a free account can download the GLB; models that allow direct download are marked **Free download**.
- The **‹ ›** pager continues the same Internet search through Sketchfab's cursors, so it is not limited to the first page.
- Filters **All / Free downloads / Animated** are applied by the search itself, not by hiding local rows.
- **Built-in Teto** returns to the original portrait; **Import VRM / GLB** installs a local file.
- The selector is fixed-size: no page or panel scrolling.

The backend caches identical queries for five minutes, times out after ten seconds, and reports an unreachable network as a normal error with a **Try again** button. Search terms, results and previews come from [Sketchfab](https://sketchfab.com); respect each model's licence and the character rights of its owner.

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
