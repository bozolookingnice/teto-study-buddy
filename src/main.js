/** Teto Study Buddy — LearnHarness frontend entry. */

import {
  DEFAULT_SETTINGS, loadSettings, saveSettings, listAssets, putAsset,
} from "./reader/assets.js";
import { findCharacter, loadCatalog, pluginAssetUrl } from "./reader/catalog.js";
import { AudioEngine } from "./reader/audio.js";
import { Narrator } from "./reader/narrator.js";
import { Stage2D } from "./reader/stage2d.js";
import { Stage3DAdapter } from "./reader/stage3dadapter.js";
import { open3DDialog, openAssetsDialog, openVoiceDialog } from "./reader/dialogs.js";
import { selectPassages } from "./reader/extract.js";
import { InlineReader, visibleLessonBlocks } from "./inline-reader.js";
import { FloatingHead } from "./floating-head.js";
import { Progress } from "./reader/progress.js";
import { buildReadingPlan, planForLatestAssistant, planAtOffset, rawOffsetAtPoint } from "./reading-plan.js";
import { loadGameCore, hashText, localDayNumber } from "./game-core.js";
import {
  EDGE_VOICES, ENGINES, FISH_DEFAULT_VOICE, FISH_MODELS, engineForSource, setEngine, ttsRequest, voiceSource,
} from "./reader/tts-request.js";

const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5z"></path><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5z"></path></svg>`;

/** The view id is shared by the home button, the chibi and the registry. */


function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * Fetch a plugin asset as a Blob. XHR is used for the bundled VRM because
 * Chromium intermittently aborts a 19 MB `fetch()` response after the 200
 * headers even though the same URL succeeds through XHR. The host serves the
 * whole file from memory; retrying `fetch` just repeats the abort.
 */
function assetBlob(url, timeout = 30_000) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("GET", url, true);
    request.responseType = "blob";
    request.timeout = timeout;
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response instanceof Blob) {
        resolve(request.response);
      } else {
        reject(new Error(`asset request failed (${request.status || "network error"})`));
      }
    };
    request.onerror = () => reject(new Error("asset request failed"));
    request.ontimeout = () => reject(new Error("asset request timed out"));
    request.send();
  });
}

/** Built-in VRMs are split into <2 MB parts by build.mjs. */
async function assetBlobForPath(urlFor, path) {
  if (!/\.vrm$/i.test(path)) return assetBlob(urlFor(path));
  let meta = null;
  try { meta = JSON.parse(await (await assetBlob(urlFor(`${path}.parts.json`))).text()); } catch { /* unsplit asset */ }
  if (meta && Array.isArray(meta.parts) && meta.parts.length) {
    const slash = path.lastIndexOf("/");
    const directory = slash >= 0 ? path.slice(0, slash + 1) : "";
    const parts = [];
    for (const part of meta.parts) parts.push(await assetBlob(urlFor(`${directory}${part}`)));
    return new Blob(parts, { type: meta.mime || "model/gltf-binary" });
  }
  return assetBlob(urlFor(path));
}

const LINES = {
  start: [
    "Ready when you are. Let's take it one sentence at a time.",
    "I'm here. We'll read it together.",
    "Let's begin. You can pause me whenever you need a moment.",
  ],
  done: [
    "That was a good run. I'm proud of you!",
    "Nice work. Want to hear it once more, or take a break?",
    "You made it through. Let's keep that momentum.",
  ],
  cheer: [
    "You can do this. One small step at a time.",
    "Ganbatte! I'm right here with you.",
    "Focus on the next step. You've got this.",
    "Don't rush. Understanding beats speed.",
  ],
  error: [
    "The voice engine hiccuped. Let's try that again.",
    "I lost my voice for a second. One more time?",
  ],
};

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function base64ToBlob(base64, mime) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime || "audio/mpeg" });
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/* ------------------------------------------------------------ Chibi models */

const CHIBI_STYLE_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/u;

/** Generated chibis are identified by a stable, URL-safe style id. */
export function normalizeChibiStyle(value) {
  const style = String(value ?? "").trim().toLowerCase();
  return CHIBI_STYLE_RE.test(style) ? style : "";
}

/**
 * Chibi records deliberately carry no Blob and no size: the four-direction
 * sprite is generated from `style`. The Haven UI consumes `{name,kind,style}`.
 */
export function chibiModelRecord(entry) {
  const style = normalizeChibiStyle(entry?.style);
  if (!style) return null;
  const name = String(entry?.name ?? "").trim().slice(0, 80) || style;
  return { name, kind: "chibi", style };
}

export function normalizeChibiLibrary(entries) {
  const result = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const record = chibiModelRecord(entry);
    if (!record || seen.has(record.style)) continue;
    seen.add(record.style);
    result.push(record);
    if (result.length >= 32) break;
  }
  return result;
}

function modelLabel(record, fallback = "Companion") {
  const raw = String(record?.name || fallback).split("/").pop() || fallback;
  return raw.replace(/\.(vrm|glb)$/iu, "").trim().slice(0, 80) || fallback;
}

function modelType(record, fallback = "glb") {
  const declared = String(record?.type || "").toLowerCase();
  if (declared === "vrm" || declared === "glb") return declared;
  return /\.vrm$/iu.test(String(record?.name || "")) ? "vrm" : fallback;
}

/**
 * The level panel contract shared with the Haven view. Keeping this pure makes
 * the snapshot easy to test and keeps `onProgress` from leaking Progress
 * internals into the UI.
 */
export function progressSnapshotFor(progress) {
  if (!progress) {
    return { level: 1, xp: 0, nextXp: 155, ratio: 0, title: "Kouhai", streak: 0, totalXp: 0 };
  }
  return {
    level: progress.level,
    xp: progress.xp,
    nextXp: progress.nextXp,
    ratio: progress.ratio,
    title: progress.title,
    streak: progress.streak,
    totalXp: progress.totalXp,
  };
}

/**
 * Build the Haven roster without touching the DOM.
 *
 * - The bundled Teto is a blob-free chibi sprite and is added when no custom
 *   VRM is active. The built-in VRM is never added as a second village model.
 * - Imported VRM/GLB records keep their Blob and are de-duplicated by
 *   type/name/size, so IndexedDB and `haven.list` copies of one file show once.
 * - Library chibis need only `{name, style}`; a Blob is never required.
 */
export function buildHavenModels({ vrm = null, model = null, imported = [], library = [] } = {}) {
  const models = [];
  const seenModels = new Set();
  const seenStyles = new Set();
  const chibis = normalizeChibiLibrary(library);

  const addChibi = (entry) => {
    const record = chibiModelRecord(entry);
    if (!record || seenStyles.has(record.style)) return;
    seenStyles.add(record.style);
    models.push(record);
  };
  const addModel = (record, fallbackType) => {
    if (!record?.blob) return;
    const name = modelLabel(record);
    const type = modelType(record, fallbackType);
    const size = Number(record.size ?? record.blob.size) || 0;
    const key = `${type}:${name}:${size}`;
    if (seenModels.has(key)) return;
    seenModels.add(key);
    models.push({ name, blob: record.blob, type, size });
  };

  // The village cast is made of real 3D models. The bundled Teto VRM is the
  // default; imported VRM/GLB models join it. No procedural sprite is forced
  // into the roster.
  const customVrm = Boolean(vrm?.blob && !vrm.builtin);
  if (!customVrm) models.push({ name: "Teto", kind: "chibi3d", style: "teto", size: 0 });
  if (customVrm) addModel(vrm, "vrm");
  addModel(model, "glb");
  for (const record of Array.isArray(imported) ? imported : []) addModel(record, "glb");
  return models;
}



class App {
  constructor(ctx) {
    this.ctx = ctx;
    this.activationSignal = ctx.signal;
    this.settings = { ...DEFAULT_SETTINGS };
    this.catalog = [];
    this.character = findCharacter([], DEFAULT_SETTINGS.characterId);
    this.pack = { records: [] };
    this.voiceState = { hasRef: false };
    this.narrator = null;
    this.audio = null;
    this.mode = "latest";
    this.lastView = null;
    this.narratorListeners = new Set();
    this.inlineListener = null;
    this.inlineReader = new InlineReader(this);
    this.floatingHead = null;
    this.headPromise = null;
    this.repairingPack = false;
    this.progress = null;
    this.game = null;
    this.gameSaveTimer = 0;
    this.gameSaveQueue = Promise.resolve();
    this.progressSaveQueue = Promise.resolve();
    this.lifeRevision = 0;
    this.lifeLoaded = false;
    this.havenProgressListeners = new Set();
    this.awardedSentences = new Set();
    this.chibiLibrary = [];
    this.lastContext = null;
    this.lastPassages = null;
    this.sourcePassages = null;
    this.readingPassages = null;
    this.basePlan = null;
    this.basePlanChatId = "";
    this.planDirty = true;
    this.promptOffset = 0;
    this.runComplete = false;
    this.lessonClick = null;
    this.unlockAudio = null;
    this.autoReadTimer = null;
    this.autoReadSignature = "";
    this.lastQuestionPrompt = "";
    this.manualRun = false;
    this.seenPrompts = new Set();
    this.lastAutoReadAt = 0;
    this.pendingAutoRead = "";
    this.questionObserver = null;
    this.questionTimer = null;
    this.unsubscribeEvents = null;
  }

  pluginAssetUrl(path) {
    return pluginAssetUrl(this.ctx, path);
  }

  start() {
    this.audio = new AudioEngine();
    this.audio.onStateChange = (state) => {
      if (state !== "running") this.floatingHead?.setBubble("Sound is paused — click Teto to re-enable audio.", 6000);
    };
    // Create/resume the context inside the first real pointer gesture so a
    // later, delayed TTS response is still allowed to play.
    this.unlockAudio = () => {
      void this.audio.unlock().then((ok) => {
        if (!ok) return;
        document.removeEventListener("pointerdown", this.unlockAudio, true);
        this.unlockAudio = null;
        if (this.pendingAutoRead) {
          const chatId = this.pendingAutoRead;
          this.pendingAutoRead = "";
          void this.autoReadLatest(chatId);
        } else if (this.settings.autoRead !== false && this.currentQuestionPrompt()) {
          const chatId = this.currentChatId();
          if (chatId) void this.autoReadLatest(chatId);
        }
      }).catch(() => {});
    };
    document.addEventListener("pointerdown", this.unlockAudio, true);
    this.narrator = new Narrator({
      ctx: this.ctx,
      engine: this.audio,
      getSettings: () => this.settings,
      getVoiceState: () => this.voiceState,
      onEvent: (event) => {
        for (const listener of [...this.narratorListeners]) {
          try { listener(event); } catch (error) { console.warn("Teto: narrator listener failed.", error); }
        }
        if (event.type === "state") {
          this.ctx.refreshActions();
          this.floatingHead?.setSpeaking(event.state === "playing" || event.state === "clip");
        }
        if (event.type === "level") this.floatingHead?.setLevel(event.value);
        if (event.type === "sentence-done") void this.awardSentence(event);
        if (event.type === "done") void this.finishRun();
        if (event.type === "notice") this.floatingHead?.setBubble(event.message, 6500);
      },
    });
    this.unsubscribeEvents = this.ctx.onAppEvent((event) => this.onAppEvent(event));
    this.questionObserver = new MutationObserver(() => {
      this.planDirty = true;
      this.onQuestionMutation();
    });
    this.questionObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    this.visibilityHandler = () => {
      if (document.visibilityState !== "visible") return;
      this.rollDay();
      void this.saveGame();
    };
    document.addEventListener("visibilitychange", this.visibilityHandler);

    // Registrations must be synchronous during activation. Data and assets are
    // hydrated afterwards; views/actions await `ready` when they actually need it.
    this.registerView();
    this.registerActions();
    this.registerSettings();
    this.ready = this.hydrate();

    this.ctx.cleanup(() => this.dispose());
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.floatingHead?.dispose();
    this.floatingHead = null;
    if (this.lessonClick) document.removeEventListener("pointerup", this.lessonClick, true);
    this.lessonClick = null;
    if (this.unlockAudio) document.removeEventListener("pointerdown", this.unlockAudio, true);
    this.unlockAudio = null;
    if (this.autoReadTimer) window.clearTimeout(this.autoReadTimer);
    this.autoReadTimer = null;
    if (this.questionTimer) window.clearTimeout(this.questionTimer);
    this.questionTimer = null;
    this.questionObserver?.disconnect();
    this.questionObserver = null;
    if (this.visibilityHandler) document.removeEventListener("visibilitychange", this.visibilityHandler);
    this.visibilityHandler = null;
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.inlineReader?.clear();
    this.havenProgressListeners.clear();
    try { await this.saveGame(); } catch { /* the backend may already be gone */ }
    this.narrator?.dispose();
    await this.audio?.dispose();
  }

  async hydrate() {
    try {
      if (this.activationSignal.aborted || this.disposed) return;
      this.catalog = await loadCatalog(this.ctx);
      if (this.activationSignal.aborted || this.disposed) return;
      this.settings = await loadSettings(this.ctx);
      this.character = findCharacter(this.catalog, this.settings.characterId);
      if (this.settings.characterId !== this.character.id) {
        this.settings.characterId = this.character.id;
        void this.saveSettings();
      }
      if (this.activationSignal.aborted || this.disposed) return;
      this.pack = await this.loadPack(this.character.id);
      void this.restoreActiveModel();
      // Chibi Haven was removed; the on-page companion model is the only 3D surface.
      this.progress = await Progress.load(this.ctx);
      this.syncProgressLevels();
      this.notifyHavenProgress();
      try { await this.refreshVoiceState(); } catch (error) { console.warn("Teto Study Buddy: voice config unavailable.", error); }
      if (this.activationSignal.aborted || this.disposed) return;
      this.bindLessonClick();
      void this.mountFloatingHead();
      if (!this.pack?.vrm) void this.repairBuiltInModel();
    } catch (error) {
      console.error("Teto Study Buddy: could not load local data.", error);
    }
  }

  /* ---------------------------------------------------------------- chibi */

  async mountFloatingHead() {
    if (this.disposed || this.activationSignal.aborted) return null;
    if (this.floatingHead) return this.floatingHead;
    if (this.headPromise) return this.headPromise;
    this.headPromise = (async () => {
      const head = new FloatingHead(this);
      this.floatingHead = head;
      try { await head.mount(); } catch (error) { console.warn("Teto chibi failed to mount.", error); }
      if (this.disposed || this.activationSignal.aborted) {
        head.dispose();
        return null;
      }
      return head;
    })();
    return this.headPromise;
  }

  async toggleNarration() {
    const narrator = this.narrator;
    if (!narrator) return;
    const wasRunning = this.audio?.running;
    if (!wasRunning) {
      const ok = await this.audio?.unlock().catch(() => false);
      if (!ok) {
        this.floatingHead?.setBubble("Still no audio output. Check the system volume and output device, then click me again.", 6500);
        return;
      }
      // The first click wakes a suspended context; do not also pause the
      // sentence the learner is trying to hear.
      if (narrator.state === "playing" || narrator.state === "clip") return;
    }
    if (narrator.state === "playing") { narrator.pause(); return; }
    if (narrator.state === "paused") { void narrator.resume(); return; }
    this.runComplete = false;
    if (this.lastPassages?.sentences?.length) {
      const index = narrator.state === "done" ? 0 : Math.max(0, narrator.index || 0);
      void narrator.start(index);
      return;
    }
    if (this.lastContext) { void this.startInline(this.lastContext); return; }
    void this.autoReadLatest(this.currentChatId());
  }

  currentChatId() {
    const path = this.ctx.app.pathname();
    const match = /\/chat\/([^/?#]+)/u.exec(path);
    return match ? decodeURIComponent(match[1]) : "";
  }

  onAppEvent(event) {
    if (!event || (event.type !== "turn-settled" && event.type !== "record-changed")) return;
    this.planDirty = true;
    if (this.settings.autoRead === false) return;
    if (event.type === "turn-settled") this.manualRun = false;
    else if (this.manualRun) return;
    const chatId = event.chatId || this.currentChatId();
    if (!chatId) return;
    const current = this.currentChatId();
    if (current && current !== chatId) return;
    this.scheduleAutoRead(chatId);
  }

  scheduleAutoRead(chatId, delay = 550) {
    if (this.settings.autoRead === false) return;
    if (this.autoReadTimer) window.clearTimeout(this.autoReadTimer);
    this.autoReadTimer = window.setTimeout(() => {
      this.autoReadTimer = null;
      void this.autoReadLatest(chatId);
    }, delay);
  }

  questionPromptNodes() {
    const shown = (element) => Boolean(element?.isConnected && element.getClientRects().length && element.innerText.trim().length >= 8);
    return [...document.querySelectorAll(".mb-3.font-medium")].filter(shown);
  }

  currentQuestionPrompt() {
    const onScreen = this.questionPromptNodes().filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    return onScreen[onScreen.length - 1]?.innerText.trim() ?? "";
  }

  questionPromptForReading() {
    const assistants = [...document.querySelectorAll('.lh-transcript-column [class*="is-assistant"]')];
    const wrapper = assistants[assistants.length - 1];
    const inWrapper = wrapper
      ? [...wrapper.querySelectorAll(".mb-3.font-medium")].filter((element) => element.innerText.trim())
      : [];
    if (inWrapper.length) return inWrapper[inWrapper.length - 1].innerText.trim();
    const modal = [...document.querySelectorAll('.mb-3.font-medium')].find((element) =>
      element.closest('[role="dialog"], [aria-modal="true"]') && element.getClientRects().length);
    return modal?.innerText.trim() ?? this.currentQuestionPrompt();
  }

  onQuestionMutation() {
    if (this.settings.autoRead === false || !this.audio?.running) return;
    // A manual click should finish where the learner put it. New prompts are
    // picked up by the next settled turn, not by whatever scrolls into view.
    if (this.manualRun) return;
    // Teto's own XP/speaking DOM updates also mutate `body`; don't let those
    // turn into a replay while she is speaking or just after she finishes.
    if (["playing", "loading", "paused", "clip"].includes(this.narrator?.state)) return;
    if (this.autoReadTimer) return;
    if (Date.now() - this.lastAutoReadAt < 1500) return;
    if (this.questionTimer) window.clearTimeout(this.questionTimer);
    this.questionTimer = window.setTimeout(() => {
      this.questionTimer = null;
      const prompt = this.currentQuestionPrompt();
      if (!prompt || prompt === this.lastQuestionPrompt) return;
      const key = this.promptKey(prompt);
      if (this.seenPrompts.has(key)) return;
      const chatId = this.currentChatId();
      if (!chatId) return;
      this.seenPrompts.add(key);
      this.lastQuestionPrompt = prompt;
      this.scheduleAutoRead(chatId, 0);
    }, 250);
  }

  latestPromptText() {
    const shown = (element) => Boolean(element?.isConnected && element.getClientRects().length);
    const assistants = [...document.querySelectorAll('.lh-transcript-column [class*="is-assistant"]')]
      .filter((element) => shown(element) && element.innerText.trim());
    const wrapper = assistants[assistants.length - 1] ?? null;

    // Prose answer/explanation from the latest assistant turn.
    const passages = [...(wrapper ?? document).querySelectorAll(".lh-source-passage")]
      .filter((element) => shown(element) && element.innerText.trim());
    const passage = passages[passages.length - 1]?.innerText.trim() ?? "";

    // Actual question prompts live in question/recall cards (including a card
    // opened in the dock/modal), not in the prose passage. The prompt body is
    // the `.mb-3.font-medium` block; learner answer/verdict stay outside it.
    const allPrompts = this.questionPromptNodes();
    const onScreen = allPrompts.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    const inWrapper = wrapper ? allPrompts.filter((element) => wrapper.contains(element)) : [];
    const chosen = onScreen.length ? onScreen.slice(-1) : inWrapper.slice(-1);
    const prompts = chosen.map((element) => element.innerText.trim());
    const modal = chosen.some((element) => element.closest('[role="dialog"], [aria-modal="true"]'));
    if (prompts.length) {
      // The question is the task. Read it before the surrounding explanation,
      // otherwise auto-read starts mid-lesson and never reaches the question.
      return modal ? prompts.join("\n\n") : [...prompts, passage].filter(Boolean).join("\n\n");
    }
    if (passage) return passage;

    if (!wrapper) return "";
    const lines = wrapper.innerText.split(/\n+/u).map((line) => line.trim()).filter(Boolean)
      .filter((line) => !/^(agent.?s thinking|your thinking|preparing question|open|submit answer|check your understanding|plan|teaching|practice|flashcards|[a-d])$/iu.test(line));
    return lines.join("\n").trim();
  }

  textSignature(text) {
    const sessionId = this.currentChatId() || "session";
    return `${sessionId}|${String(text || "").length}|${String(text || "").slice(0, 140)}|${String(text || "").slice(-140)}`;
  }

  async autoReadLatest(chatId = "") {
    if (this.settings.autoRead === false) return;
    if (!this.audio?.running) {
      this.pendingAutoRead = chatId || this.currentChatId();
      return;
    }
    const current = this.currentChatId();
    if (current && chatId && current !== chatId) return;
    const text = this.latestPromptText();
    if (!text || text.length < 20) return;
    const visiblePrompt = this.currentQuestionPrompt();
    // A prompt that was already present when this run started is not a new
    // prompt just because Teto scrolled it into view at the end.
    if (visiblePrompt && this.seenPrompts.has(this.promptKey(visiblePrompt))) return;
    this.lastQuestionPrompt = visiblePrompt || this.lastQuestionPrompt;
    this.lastAutoReadAt = Date.now();
    const sessionId = chatId || current || "session";
    const signature = this.textSignature(text);
    if (signature === this.autoReadSignature) return;
    this.autoReadSignature = signature;
    const view = { transcript: [{ id: `auto-${Date.now()}`, role: "assistant", parts: [{ type: "text", text }] }] };
    const context = { surface: "session", sessionId, kind: "teaching", surfaceTarget: null, view, autoRead: true };
    this.mode = "latest";
    try { await this.startInline(context, 0); }
    catch (error) { console.warn("Teto auto-read failed.", error); }
  }


  jumpToPlanUnit(plan, index, word = "") {
    const unit = plan?.units?.[index];
    if (!unit) return false;
    let next = plan;
    if (word) {
      const at = unit.text.toLowerCase().indexOf(word.toLowerCase());
      if (at > 0) {
        const units = [...plan.units];
        const sentences = [...plan.sentences];
        units[index] = { ...unit, text: unit.text.slice(at) };
        sentences[index] = units[index].text;
        next = { ...plan, units, sentences };
      }
    }
    this.readingPlan = next;
    this.sourcePassages = next;
    this.readingPassages = next;
    this.lastPassages = next;
    this.promptOffset = 0;
    this.mode = "all";
    this.runComplete = false;
    this.inlineReader.setAnchor(unit.block);
    this.narrator.setSentences(next.sentences, { title: next.title });
    this.prefetchFrom(index);
    this.narrator.jump(index);
    return true;
  }

  documentPlan() {
    const chatId = this.currentChatId();
    if (!this.basePlan || this.planDirty || this.basePlanChatId !== chatId) {
      this.basePlan = buildReadingPlan({ scope: document, promptFirst: false });
      this.basePlanChatId = chatId;
      this.planDirty = false;
    }
    return this.basePlan;
  }

  prefetchFrom(index, count = 3) {
    if (!this.narrator?.sentences?.length) return;
    for (let offset = 0; offset <= count; offset += 1) {
      const at = index + offset;
      if (at >= 0 && at < this.narrator.sentences.length) this.narrator.prefetch(at);
    }
  }

  bindLessonClick() {
    if (this.disposed || this.activationSignal.aborted) return;
    if (this.lessonClick) return;
    this.lessonClick = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest("button, a, input, select, textarea, [contenteditable='true'], .teto-chibi, .teto-inline, .teto-dialog")) return;
      if ((window.getSelection()?.toString() ?? "").trim()) return;
      const block = target.closest("p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption");
      if (!block) return;
      // Use a pristine cached plan. A word-sliced plan is never stored here,
      // so clicking a different word on the same line starts there.
      let plan = this.documentPlan();
      let index = plan.indexByBlock.get(block);
      if (index === undefined) {
        void this.autoReadLatest(this.currentChatId());
        return;
      }
      // Resolve the caret to a raw block offset and start at that word.
      try {
        let node = null;
        let offset = 0;
        if (typeof document.caretPositionFromPoint === "function") {
          const point = document.caretPositionFromPoint(event.clientX, event.clientY);
          node = point?.offsetNode ?? null;
          offset = point?.offset ?? 0;
        } else if (typeof document.caretRangeFromPoint === "function") {
          const range = document.caretRangeFromPoint(event.clientX, event.clientY);
          node = range?.startContainer ?? null;
          offset = range?.startOffset ?? 0;
        }
        const rawOffset = rawOffsetAtPoint(plan, block, node, offset);
        if (rawOffset != null) {
          const sliced = planAtOffset(plan, block, rawOffset);
          plan = sliced.plan;
          index = sliced.index;
        }
      } catch { /* block start */ }
      this.jumpToPlanUnit(plan, index);
    };
    document.addEventListener("pointerup", this.lessonClick, true);
  }


  /** Snapshot consumed by Chibi Haven's level panel. */
  progressSnapshot() {
    return progressSnapshotFor(this.progress);
  }

  /** Subscribe a Haven view to live progress; returns an unsubscribe function. */
  subscribeHavenProgress(listener) {
    if (typeof listener !== "function") return () => {};
    const wrapped = (snapshot) => {
      try { listener(snapshot); } catch (error) { console.warn("Teto: Haven progress listener failed.", error); }
    };
    this.havenProgressListeners.add(wrapped);
    wrapped(this.progressSnapshot());
    return () => this.havenProgressListeners.delete(wrapped);
  }

  notifyHavenProgress() {
    if (!this.havenProgressListeners.size) return;
    const snapshot = this.progressSnapshot();
    for (const listener of [...this.havenProgressListeners]) listener(snapshot);
    return snapshot;
  }

  /**
   * Award the reading XP for one spoken sentence exactly once per app
   * session. The narrator can emit a sentence-done event again after a seek,
   * replay or pause/resume; without this ledger the XP (and the level petals
   * derived from it) would be paid twice.
   */
  async awardSentence(event) {
    if (!this.progress || !event) return;
    const text = String(event.text || "").trim();
    if (!text) return;
    const key = `${localDayNumber()}|${hashText(text)}`;
    if (this.awardedSentences.has(key)) {
      this.floatingHead?.setProgress(this.progress, {
        xp: 0, leveled: false, level: this.progress.level, title: this.progress.title,
      });
      return;
    }
    this.awardedSentences.add(key);

    const dayBonus = this.progress.touchDay();
    const result = this.progress.awardSentence(text);
    if (dayBonus) {
      const extra = this.progress.add(dayBonus);
      result.leveled = result.leveled || extra.leveled;
      result.level = this.progress.level;
    }

    // The game call happens before the first await so concurrent narrator
    // events cannot interleave a stale snapshot write.
    if (this.game) {
      this.rollDay();
      // levels_paid is persisted in life.json, so a reload cannot pay the same
      // level reward again. It is cumulative (level - 1), not per-event.
      const levelTarget = Math.max(0, this.progress.level - 1);
      const unpaidLevels = Math.max(0, levelTarget - this.game.levelsPaid);
      const petals = this.game.awardStudy(
        result.xp,
        unpaidLevels,
        dayBonus > 0 ? this.progress.streak : 0,
        hashText(text),
      );
      if (unpaidLevels > 0) this.game.setLevelsPaid(levelTarget);
      if (petals > 0) this.floatingHead?.setBubble(`+${petals} ✿`, 1800);
      void this.saveGame();
    }

    this.floatingHead?.setProgress(this.progress, result);
    this.notifyHavenProgress();
    await this.saveProgress();
  }

  async finishRun() {
    this.floatingHead?.setSpeaking(false);
    this.inlineReader.stopWords();
    this.lastAutoReadAt = Date.now();
    this.lastQuestionPrompt = this.questionPromptForReading()
      || this.currentQuestionPrompt()
      || this.lastQuestionPrompt;
    if (this.runComplete || !this.progress) return;
    this.runComplete = true;
    const result = this.progress.add(15);
    this.floatingHead?.setProgress(this.progress, result);
    this.notifyHavenProgress();
    await this.saveProgress();
  }

  async saveProgress() {
    if (!this.progress) return;
    const save = this.progressSaveQueue.then(() => this.progress.save(this.ctx));
    this.progressSaveQueue = save.catch(() => {});
    try { await save; } catch { /* memory-only progress is still usable */ }
  }

  /**
   * A fresh install can already have a high reading level. Paying every
   * historical level on the first sentence would be a windfall; mark them as
   * already paid when there is no life.json yet.
   */
  syncProgressLevels() {
    if (!this.game || !this.progress || this.lifeLoaded) return;
    const paid = Math.max(0, this.progress.level - 1);
    if (this.game.levelsPaid !== paid) {
      this.game.setLevelsPaid(paid);
      void this.saveGame();
    }
  }

  /* ---------------------------------------------------------------- actions */

  registerNavigationActions() {
    const actions = [
      ["teto-previous-sentence", "Teto: previous sentence", "alt+k", () => this.narrator?.previous()],
      ["teto-next-sentence", "Teto: next sentence", "alt+j", () => this.narrator?.next()],
      ["teto-back-words", "Teto: back three words", "alt+h", () => this.narrator?.seekWords(-3)],
      ["teto-forward-words", "Teto: forward three words", "alt+l", () => this.narrator?.seekWords(3)],
      ["teto-replay-sentence", "Teto: replay current sentence", "alt+r", () => this.narrator?.replay()],
      ["teto-toggle-pause", "Teto: pause or resume", "alt+p", () => this.toggleNarration()],
    ];
    for (const [id, name, defaultBinding, run] of actions) {
      this.ctx.registerAction({
        id,
        name,
        shortcut: { scope: { sessions: ["teaching", "practice"] }, defaultBinding },
        run: () => { run(); },
      });
    }
  }

  registerActions() {
    this.registerNavigationActions();
    this.ctx.registerAction({
      id: "read-with-teto",
      name: "Read with Teto",
      icon: ICON,
      shortcut: {
        scope: { sessions: ["teaching", "practice"] },
        defaultBinding: "mod+shift+u",
      },
      run: (context) => this.runReader(context),
    });
    this.ctx.placeAction({
      id: "read-with-teto-top",
      actionId: "read-with-teto",
      location: "top-bar",
      sessions: ["teaching", "practice"],
    });
  }

  planPromptText(plan) {
    const unit = plan?.units?.find((item) => item.block?.closest?.(".mb-3.font-medium"));
    return unit?.text?.trim() || "";
  }

  promptKey(text) {
    return `${this.currentChatId()}|${String(text || "").trim()}`;
  }

  rememberPrompts(extra = "") {
    for (const node of this.questionPromptNodes()) this.seenPrompts.add(this.promptKey(node.innerText.trim()));
    if (extra) this.seenPrompts.add(this.promptKey(extra));
  }

  async startInline(context, startIndex = null) {
    await this.ready;
    if (this.disposed || this.activationSignal.aborted) return;
    this.lastContext = context;
    this.manualRun = !context.autoRead;

    // Inline reading is built from the rendered blocks themselves, so every
    // sentence has a block identity. No global text search is involved.
    let plan = context.autoRead
      ? planForLatestAssistant({ promptFirst: true })
      : this.documentPlan();
    if (!plan.sentences.length) {
      const fallback = selectPassages(context.view, this.mode);
      plan = { ...fallback, units: [], unitsByBlock: new Map(), indexByBlock: new Map() };
    }
    this.readingPlan = plan;
    this.sourcePassages = plan;
    this.readingPassages = plan;
    this.lastPassages = plan;
    this.promptOffset = 0;
    {
      const latest = this.latestPromptText();
      if (latest) this.autoReadSignature = this.textSignature(latest);
    }
    // Remember the prompt we are actually reading (and the prompt visible in
    // the lesson) so the mutation observer cannot mistake Teto's own XP DOM
    // update at the end of the run for a brand-new prompt and restart at 0.
    this.lastQuestionPrompt = this.planPromptText(plan)
      || this.questionPromptForReading()
      || this.currentQuestionPrompt()
      || this.lastQuestionPrompt;
    this.rememberPrompts(this.lastQuestionPrompt);

    const top = visibleLessonBlocks()[0];
    const preferred = plan.indexByBlock.get(top) ?? 0;
    const start = Number.isInteger(startIndex) && startIndex >= 0
      ? Math.min(startIndex, Math.max(0, plan.sentences.length - 1))
      : Math.min(context.autoRead ? 0 : preferred, Math.max(0, plan.sentences.length - 1));

    this.runComplete = false;
    this.inlineReader.clear();
    if (top) this.inlineReader.setAnchor(top);
    void this.audio.ensure().catch(() => {});
    this.narrator.setSentences(plan.sentences, { title: plan.title });
    const ok = this.inlineReader.attach();
    if (this.inlineListener) this.clearNarratorListener(this.inlineListener);
    const listener = (event) => {
      if (event.type === "sentence") {
        const unit = this.readingPlan?.units?.[event.index];
        const found = unit
          ? this.inlineReader.highlightUnit(unit, { scroll: this.settings.autoScroll !== false })
          : this.inlineReader.highlight(event.text, { scroll: this.settings.autoScroll !== false });
        if (!found) console.warn("Teto: could not anchor the sentence in the rendered lesson.");
      }
      if (event.type === "state") {
        if (event.state !== "playing") this.inlineReader.stopWords();
        else this.inlineReader.startWords();
        this.ctx.refreshActions();
      }
      if (event.type === "done" || event.type === "error") this.inlineReader.stopWords();
    };
    this.inlineListener = listener;
    this.setNarratorListener(listener);
    if (!ok) console.warn("Teto: CSS Custom Highlight API is unavailable in this window.");
    this.prefetchFrom(start);
    await this.narrator.start(start);
  }

  async runReader(context) {
    if (!context || context.surface !== "session") return;
    void this.audio?.unlock().catch(() => {});
    await this.ready;
    // Create/resume the AudioContext inside the click's user activation.
    void this.audio.ensure().catch(() => {});
    await this.startInline(context);
  }

  async openModelLibrary() {
    await this.ready;
    if (this.activationSignal.aborted) return;
    try {
      const module = await import(this.pluginAssetUrl("model-library.js"));
      const models = (await this.loadHavenModels()).filter((record) => record.blob);
      const opener = module.openModelSelector ?? module.openModelLibrary;
      opener(this, { models });
    } catch (error) {
      console.warn("Teto: could not open the companion model library.", error);
    }
  }

  /* ---------------------------------------------------------------- state */

  async refreshVoiceState() {
    const all = await this.ctx.call("voiceConfig.list");
    this.voiceStates = all && typeof all === "object" ? all : {};
    this.voiceState = this.voiceStates[this.character.id] ?? { hasRef: false, promptText: "", promptLang: "ja" };
    return this.voiceState;
  }

  async loadPack(characterId) {
    const character = findCharacter(this.catalog, characterId);
    const pack = { records: [], clips: {}, builtin: [] };

    // Shipped Teto assets. They are fetched as blobs
    // so the stage treats them exactly like imported ones.
    for (const [kind, path] of Object.entries(character.assets || {})) {
      try {
        let blob;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            blob = await assetBlobForPath((value) => this.pluginAssetUrl(value), path);
            break;
          } catch {
            await new Promise((resolve) => window.setTimeout(resolve, 250 * (attempt + 1)));
          }
        }
        if (!blob) throw new Error(`asset ${path}: unavailable`);
        const mime = blob.type || (path.endsWith(".png") ? "image/png" : path.endsWith(".webm") ? "video/webm" : "application/octet-stream");
        const record = {
          key: `builtin:${characterId}:${kind}`,
          builtin: true,
          characterId,
          kind,
          name: path.split("/").pop() || path,
          blob,
          mime,
          size: blob.size,
        };
        pack.builtin.push(record);
        pack[kind] = record;
      } catch (error) {
        console.warn("Teto Study Buddy: built-in asset unavailable.", path, error);
      }
    }

    const records = await listAssets(characterId);
    pack.records = records;
    for (const record of records) {
      if (record.kind.startsWith("clip:")) {
        const kind = record.kind.slice(5);
        (pack.clips[kind] ||= []).push(record);
      } else if (record.kind === "model") {
        pack.model = record;
      } else {
        pack[record.kind] = record;
      }
    }
    return pack;
  }

  async setCharacter(id) {
    this.settings.characterId = id;
    await this.saveSettings();
    this.character = findCharacter(this.catalog, id);
    this.pack = await this.loadPack(this.character.id);
    try { await this.refreshVoiceState(); } catch { this.voiceState = { hasRef: false }; }
    this.narrator.stop();
    this.narrator.clearCache();
    this.floatingHead?.dispose();
    this.floatingHead = null;
    this.headPromise = null;
    void this.mountFloatingHead();
    return this.character;
  }

  async reloadPack() {
    this.pack = await this.loadPack(this.character.id);
    this.floatingHead?.dispose();
    this.floatingHead = null;
    this.headPromise = null;
    void this.mountFloatingHead();
    return this.pack;
  }

  /**
   * The bundled 19 MB VRM can fail its first fetch while the plugin asset
   * route is still warming up. Retry in the background and re-mount once it
   * becomes available, instead of leaving the chibi on the static head crop.
   */
  async repairBuiltInModel() {
    if (this.repairingPack || this.pack?.vrm) return;
    this.repairingPack = true;
    try {
      for (const delay of [2500, 4000, 7000, 10_000]) {
        await new Promise((resolve) => window.setTimeout(resolve, delay));
        if (this.activationSignal?.aborted || this.pack?.vrm) return;
        if (this.disposed || this.activationSignal.aborted) return;
        try {
          await this.reloadPack();
        } catch (error) {
          console.warn("Teto Study Buddy: model retry failed.", error);
        }
        if (this.pack?.vrm) return;
      }
    } finally {
      this.repairingPack = false;
    }
  }

  async saveSettings() {
    this.settings = await saveSettings(this.settings, this.ctx);
    return this.settings;
  }

  setMode(mode, view) {
    this.mode = mode === "all" ? "all" : "latest";
    this.lastView = view || this.lastView;
    return selectPassages(this.lastView, this.mode);
  }

  createStage(container) {
    const onNotice = (message) => this.narrator?.emit?.({ type: "notice", message });
    const has3d = Boolean(this.pack?.vrm) || (this.settings.use3d && Boolean(this.pack?.model));
    if (has3d) {
      const stage = new Stage3DAdapter(container, { app: this, onNotice });
      void stage.setCharacter(this.character, this.pack);
      return stage;
    }
    const stage = new Stage2D(container, { onNotice });
    stage.setCharacter(this.character, this.pack);
    return stage;
  }

  setNarratorListener(fn) {
    if (typeof fn === "function") this.narratorListeners.add(fn);
    return () => this.clearNarratorListener(fn);
  }
  clearNarratorListener(fn) { this.narratorListeners.delete(fn); }

  randomLine(kind = "cheer") {
    return pick(LINES[kind] ?? LINES.cheer);
  }

  getClip(kind) {
    const list = this.pack?.clips?.[kind] ?? [];
    return list.length ? pick(list) : null;
  }

  async playReaction(kind) {
    const clip = this.getClip(kind);
    if (!clip?.blob) return false;
    await this.narrator.playClip(clip.blob);
    return true;
  }

  async speakLine(text) {
    const result = await this.ctx.call("tts", ttsRequest(this.settings, this.voiceState, text));
    await this.narrator.playClip(base64ToBlob(result.audioBase64, result.mime));
    return result;
  }

  async playCheer() {
    this.narrator.stop();
    const line = this.randomLine("cheer");
    const played = await this.playReaction("praise");
    if (!played) {
      try { await this.speakLine(line); } catch (error) { console.warn(error); }
    }
  }

  async openVoiceDialog(options) { await this.ready; return openVoiceDialog(this, options); }
  async openAssetsDialog() { await this.ready; return openAssetsDialog(this); }
  async open3DDialog() { await this.ready; return open3DDialog(this); }

  /* ---------------------------------------------------------------- views */

  async restoreActiveModel() {
    const wanted = this.settings.havenActiveModel;
    if (!wanted) return;
    try {
      const models = await this.loadHavenModels();
      const record = models.find((item) => item.name === wanted && item.blob);
      if (record && !this.disposed) {
        this.pack.activeModel = record;
        this.floatingHead?.dispose();
        this.floatingHead = null;
        this.headPromise = null;
        void this.mountFloatingHead();
      }
    } catch (error) {
      console.warn("Teto: could not restore the companion model.", error);
    }
  }

  async useBuiltInCompanion() {
    this.settings.havenActiveModel = "";
    await this.saveSettings();
    this.pack.activeModel = this.pack?.vrm?.builtin ? this.pack.vrm : null;
    this.floatingHead?.dispose();
    this.floatingHead = null;
    this.headPromise = null;
    void this.mountFloatingHead();
  }

  async setCompanionModel(record) {
    if (!record?.blob) return;
    this.pack.activeModel = record;
    this.settings.havenActiveModel = record.name;
    await this.saveSettings();
    this.floatingHead?.dispose();
    this.floatingHead = null;
    this.headPromise = null;
    void this.mountFloatingHead();
  }

  /**
   * Apply the local calendar day exactly once. WASM makes both calls
   * idempotent for a day, so calling this on load, visibility and the first
   * sentence of a new day is safe and never double-decays needs.
   */
  rollDay(day = localDayNumber()) {
    if (!this.game) return;
    this.game.setDay(day);
    this.game.dailyReset(day);
    this.game.spawnVisitor(day);
  }

  async loadGame() {
    try {
      this.game = await loadGameCore(this.pluginAssetUrl("game-core.wasm"));
    } catch (error) {
      console.warn("Teto: WASM game core unavailable.", error);
      this.game = null;
      return;
    }
    let saved = null;
    try { saved = await this.ctx.call("life.get"); }
    catch (error) { console.warn("Teto: could not read Chibi Haven state.", error); }
    try {
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        this.lifeRevision = Number.isFinite(Number(saved.revision)) ? Number(saved.revision) : 0;
        this.lifeLoaded = this.game.restore(saved);
      }
      if (!this.lifeLoaded) {
        this.game.init(Date.now());
        this.lifeRevision = 0;
      }
      // A same-day reload is a no-op in WASM (set_visitor hydrates reset_day),
      // while a newer calendar day applies one daily pass and one visitor.
      this.rollDay();
      // Persist the first-run state immediately, so reopening the plugin on the
      // same day does not reroll the visitor or repeat overnight decay.
      void this.saveGame();
    } catch (error) {
      console.warn("Teto: could not restore Chibi Haven state.", error);
    }
  }

  async saveGame() {
    if (!this.game) return;
    const snapshot = this.game.snapshot();
    const write = this.gameSaveQueue.then(async () => {
      const payload = { ...snapshot };
      if (Number.isFinite(this.lifeRevision)) payload.revision = this.lifeRevision;
      const result = await this.ctx.call("life.set", payload);
      if (Number.isFinite(Number(result?.revision))) this.lifeRevision = Number(result.revision);
    });
    this.gameSaveQueue = write.catch(() => {});
    try {
      await write;
    } catch (error) {
      if (/revision|conflict/iu.test(String(error?.message || error))) {
        try {
          const fresh = await this.ctx.call("life.get");
          if (Number.isFinite(Number(fresh?.revision))) this.lifeRevision = Number(fresh.revision);
        } catch { /* next write will retry from scratch */ }
      }
      console.warn("Teto: could not save Chibi Haven state.", error);
    }
  }

  syncHavenVillagers(models) {
    if (!this.game) return;
    let changed = false;
    while (this.game.count < Math.min(8, models.length)) {
      this.game.addVillager(this.game.count, 0);
      changed = true;
    }
    if (changed) void this.saveGame();
  }

  async loadChibiLibrary() {
    try {
      const saved = await this.ctx.call("chibi.list");
      if (Array.isArray(saved)) this.chibiLibrary = normalizeChibiLibrary(saved);
    } catch { /* generated chibis stay in memory for this session */ }
    return this.chibiLibrary;
  }

  async installChibi(entry) {
    const record = chibiModelRecord(entry);
    if (!record) throw new Error("A chibi style is required.");
    try {
      const saved = await this.ctx.call("chibi.add", { name: record.name, style: record.style });
      this.chibiLibrary = Array.isArray(saved)
        ? normalizeChibiLibrary(saved)
        : normalizeChibiLibrary([...this.chibiLibrary, record]);
    } catch (error) {
      console.warn("Teto: the chibi library is using session storage.", error);
      this.chibiLibrary = normalizeChibiLibrary([...this.chibiLibrary, record]);
    }
    // The Haven view adds the sprite itself; the WASM roster needs a matching
    // villager so movement/care/shop state has a slot for it. A Blob is never
    // involved in this path.
    if (this.game && this.game.count < 8) {
      this.game.addVillager(this.game.count, 0);
      void this.saveGame();
    }
    return record;
  }

  async removeChibi(style) {
    const wanted = normalizeChibiStyle(style);
    if (!wanted) return this.chibiLibrary;
    try {
      const saved = await this.ctx.call("chibi.remove", { style: wanted });
      if (Array.isArray(saved)) this.chibiLibrary = normalizeChibiLibrary(saved);
    } catch { /* remove locally below */ }
    this.chibiLibrary = this.chibiLibrary.filter((item) => item.style !== wanted);
    return this.chibiLibrary;
  }

  async loadHavenModels() {
    const imported = [];
    try {
      const records = await listAssets(this.character.id);
      for (const record of records.filter((item) => item.kind === "haven")) imported.push(record);
    } catch { /* backend copy may still work */ }
    try {
      const saved = await this.ctx.call("haven.list");
      for (const item of Array.isArray(saved) ? saved : []) {
        try {
          if (!(Number(item.size) > 0)) continue;
          const parts = [];
          const chunk = 512_000;
          for (let offset = 0; offset < item.size; offset += chunk) {
            const data = await this.ctx.call("haven.readChunk", {
              name: item.name, offset, length: Math.min(chunk, item.size - offset),
            });
            parts.push(base64ToBlob(data.dataBase64, item.mime));
          }
          const blob = new Blob(parts, { type: item.mime || "model/gltf-binary" });
          imported.push({ ...item, blob, size: blob.size });
        } catch (error) {
          console.warn("Teto: could not restore a haven model.", item.name, error);
        }
      }
    } catch { /* no saved models yet */ }
    const library = await this.loadChibiLibrary();
    // "Use in lesson" can select an imported VRM without changing pack.vrm;
    // that active custom VRM must replace the built-in chibi, not duplicate it.
    const active = this.pack?.activeModel;
    const activeVrm = active?.blob && modelType(active) === "vrm" ? active : this.pack?.vrm;
    return buildHavenModels({
      vrm: activeVrm,
      model: this.pack?.model,
      imported,
      library,
    });
  }

  async importHavenModel(file) {
    if (!file) throw new Error("Choose a .vrm or .glb file.");
    if (!/\.(vrm|glb)$/i.test(file.name)) throw new Error("Use a .vrm or .glb file.");
    if (file.size > 80 * 1024 * 1024) throw new Error("Model is larger than 80 MB.");
    const record = {
      name: file.name.replace(/\.(vrm|glb)$/i, ""),
      blob: file,
      type: /\.vrm$/i.test(file.name) ? "vrm" : "glb",
    };
    // Add it to the haven immediately. Persisting a 20 MB model over IPC can
    // take a few seconds; that must not block the model from appearing.
    void (async () => {
      try {
        const upload = await this.ctx.call("haven.begin", { name: file.name, size: file.size });
        const chunk = 512_000;
        for (let offset = 0, index = 0; offset < file.size; offset += chunk, index += 1) {
          const dataBase64 = await blobToBase64(file.slice(offset, offset + chunk));
          await this.ctx.call("haven.chunk", { id: upload.id, index, dataBase64 });
        }
        await this.ctx.call("haven.commit", { id: upload.id });
        return;
      } catch (error) {
        console.warn("Teto: haven model is using browser-only storage.", error);
      }
      try { await putAsset(this.character.id, "haven", file, { name: file.name }); }
      catch { /* the scene copy is still usable for this session */ }
    })();
    return record;
  }


  registerView() {
    this.ctx.registerView({
      id: "home",
      name: "Teto Study Buddy",
      mount: (container, signal) => this.mountHome(container, signal),
    });
  }

  async mountHome(container, signal) {
    await this.ready;
    if (signal.aborted) return () => {};
    const root = el("div", "teto-home");
    root.innerHTML = `
      <div class="teto-home__hero">
        <div class="teto-home__hero-copy">
          <div class="teto-home__eyebrow">LearnHarness model</div>
          <h1>Study with your Teto.</h1>
          <button type="button" class="teto-btn" data-act="models">Select model</button>
          <div class="teto-home__level" data-role="level"></div>
        </div>
        <div class="teto-home__hero-stage" data-role="stage"></div>
      </div>
      <p class="teto-home__legal">Personal use only. Teto’s character rights belong to their respective holders. The built-in VRM is CC-BY-SA 4.0 by Fahmi4869; see THIRD-PARTY.md. Do not redistribute the RVC model or voicebank.</p>`;

    const levelEl = root.querySelector('[data-role="level"]');
    if (levelEl && this.progress) {
      levelEl.textContent = `Lv ${this.progress.level} · ${this.progress.title} · ${this.progress.streak} day streak`;
      levelEl.title = `${this.progress.xp} / ${this.progress.nextXp} XP`;
    }
    root.querySelector('[data-act="models"]')?.addEventListener("click", () => this.openModelLibrary());
    const stageHost = root.querySelector('[data-role="stage"]');
    const stage = this.createStage(stageHost);
    stage.setSpeaking(false);
    void stage.setCharacter(this.character, this.pack);

    container.append(root);
    const abort = () => { stage.dispose(); root.remove(); };
    signal.addEventListener("abort", abort, { once: true });
    return abort;
  }

  /* ---------------------------------------------------------------- settings */

  registerSettings() {
    this.ctx.registerSettings(async (container, signal) => {
      await this.ready;
      if (signal.aborted) return () => {};
      const root = el("div", "teto-settings");
      root.innerHTML = `
        <h2>Teto Study Buddy</h2>
        <p class="teto-settings__lead">How Teto reads your lessons.</p>

        <section class="teto-settings__section">
          <div class="teto-settings__grid">
            <label class="teto-field"><span class="teto-field__label">Character</span><select class="teto-input" data-role="character"></select></label>
            <label class="teto-field"><span class="teto-field__label">Reading speed</span><select class="teto-input" data-role="speed">
              <option value="0.75">0.75×</option><option value="0.9">0.9×</option><option value="1">1×</option>
              <option value="1.1">1.1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option>
            </select></label>
          </div>
        </section>

        <section class="teto-settings__section">
          <h3 class="teto-settings__heading">Voice</h3>
          <div class="teto-source" role="radiogroup" aria-label="Where the voice runs">
            <button type="button" class="teto-source__option" role="radio" data-source="cloud">
              <strong>Cloud</strong><span>Fish Audio or Microsoft Edge. Needs internet, nothing to install.</span>
            </button>
            <button type="button" class="teto-source__option" role="radio" data-source="local">
              <strong>Local</strong><span>RVC or GPT-SoVITS running on this computer.</span>
            </button>
          </div>
          <div class="teto-settings__grid">
            <label class="teto-field teto-field--wide"><span class="teto-field__label">Engine</span><select class="teto-input" data-role="engine"></select></label>
            <label class="teto-field teto-panel" data-for="fish"><span class="teto-field__label">Model</span><select class="teto-input" data-role="fish-model"></select></label>
            <label class="teto-field teto-panel" data-for="fish"><span class="teto-field__label">Voice ID</span><input class="teto-input" data-role="fish-voice" spellcheck="false" maxlength="32"></label>
            <div class="teto-field teto-field--wide teto-panel" data-for="fish"><span class="teto-field__hint" data-role="fish-key"></span></div>
            <label class="teto-field teto-field--wide teto-panel" data-for="edge rvc"><span class="teto-field__label" data-role="edge-label">English voice</span><select class="teto-input" data-role="edge"></select></label>
            <label class="teto-field teto-field--wide teto-panel" data-for="rvc"><span class="teto-field__label">RVC server</span><input class="teto-input" data-role="rvc-url" type="url"><span class="teto-field__hint">Start it with scripts/start-teto.sh or the teto-rvc service.</span></label>
            <label class="teto-field teto-field--wide teto-panel" data-for="clone"><span class="teto-field__label">GPT-SoVITS server</span><input class="teto-input" data-role="clone-url" type="url"><span class="teto-field__hint">Add the reference clip in Voice setup.</span></label>
          </div>
          <div class="teto-settings__actions">
            <button type="button" class="teto-btn" data-act="voice"></button>
            <button type="button" class="teto-btn teto-btn--ghost" data-act="preview">Preview voice</button>
            <span class="teto-status" data-role="status" role="status" aria-live="polite"></span>
          </div>
        </section>

        <section class="teto-settings__section">
          <h3 class="teto-settings__heading">Reading</h3>
          <div class="teto-settings__checks">
            <label><input type="checkbox" data-role="auto"> Read each new prompt automatically (including probes)</label>
            <label><input type="checkbox" data-role="scroll"> Auto-scroll the highlighted sentence</label>
          </div>
          <p class="teto-field__hint">Shortcuts: Alt+P pause / resume, Alt+K / Alt+J previous / next sentence, Alt+H / Alt+L back / forward three words, Alt+R replay. Customize them in Settings → Keyboard shortcuts.</p>
        </section>

        <section class="teto-settings__section">
          <h3 class="teto-settings__heading">Character</h3>
          <div class="teto-settings__checks">
            <label><input type="checkbox" data-role="3d"> Show the 3D model when one is installed</label>
            <label><input type="checkbox" data-role="clips"> Play Japanese reaction clips</label>
          </div>
          <div class="teto-settings__actions">
            <button type="button" class="teto-btn teto-btn--ghost" data-act="assets">Character assets</button>
          </div>
        </section>`;

      const $ = (selector) => root.querySelector(selector);
      const fill = (selectEl, options) => {
        selectEl.replaceChildren();
        for (const [value, label] of options) {
          const option = el("option", "", label);
          option.value = value;
          selectEl.append(option);
        }
      };

      const charSelect = $('[data-role="character"]');
      fill(charSelect, this.catalog.map((character) => [character.id, character.name]));
      charSelect.value = this.character.id;
      const speed = $('[data-role="speed"]');
      speed.value = String(this.settings.speed || 1);
      const engine = $('[data-role="engine"]');
      const sourceButtons = [...root.querySelectorAll("[data-source]")];
      const panels = [...root.querySelectorAll(".teto-panel")];
      const fishModel = $('[data-role="fish-model"]');
      fill(fishModel, FISH_MODELS);
      fishModel.value = this.settings.fishModel;
      const fishVoice = $('[data-role="fish-voice"]');
      fishVoice.value = this.settings.fishVoiceId;
      fishVoice.placeholder = FISH_DEFAULT_VOICE;
      const fishKey = $('[data-role="fish-key"]');
      const edge = $('[data-role="edge"]');
      fill(edge, EDGE_VOICES);
      edge.value = this.settings.edgeVoice;
      const edgeLabel = $('[data-role="edge-label"]');
      const rvcUrl = $('[data-role="rvc-url"]');
      rvcUrl.value = this.settings.rvcUrl;
      const cloneUrl = $('[data-role="clone-url"]');
      cloneUrl.value = this.settings.cloneUrl;
      const voiceButton = $('[data-act="voice"]');
      const checks = {
        autoRead: $('[data-role="auto"]'),
        autoScroll: $('[data-role="scroll"]'),
        use3d: $('[data-role="3d"]'),
        useClips: $('[data-role="clips"]'),
      };
      for (const [key, box] of Object.entries(checks)) {
        box.checked = key === "autoRead" ? this.settings[key] !== false : Boolean(this.settings[key]);
      }
      const status = $('[data-role="status"]');
      let statusTimer = 0;
      const say = (text, clearAfter = 0) => {
        window.clearTimeout(statusTimer);
        status.textContent = text;
        if (clearAfter) statusTimer = window.setTimeout(() => { status.textContent = ""; }, clearAfter);
      };

      const showVoice = () => {
        const current = this.settings.engine;
        const source = voiceSource(current);
        for (const option of sourceButtons) {
          const on = option.dataset.source === source;
          option.classList.toggle("is-active", on);
          option.setAttribute("aria-checked", String(on));
        }
        fill(engine, ENGINES[source]);
        engine.value = current;
        for (const panel of panels) panel.hidden = !panel.dataset.for.split(" ").includes(current);
        edgeLabel.textContent = current === "rvc" ? "Base voice (RVC turns it into Teto)" : "English voice";
        voiceButton.textContent = current === "fish" ? "Fish Audio setup" : current === "clone" ? "Reference clip setup" : "Voice setup";
        if (current === "fish") {
          void this.ctx.call("fish.status").then((state) => {
            fishKey.textContent = state?.hasKey
              ? `API key saved (${state.hint}).`
              : "No API key yet: open Fish Audio setup to add one. Until then Teto uses the Edge voice.";
          }).catch(() => { fishKey.textContent = ""; });
        }
      };

      const persist = async () => {
        const voiceId = fishVoice.value.trim().toLowerCase();
        const validVoice = !voiceId || /^[a-f0-9]{32}$/.test(voiceId);
        if (!validVoice) {
          if (this.settings.engine === "fish") {
            say("Fish Audio voice IDs are 32 hex characters (the end of the voice's page URL).");
            return;
          }
          // Never persist a malformed hidden Fish value while using local RVC.
          fishVoice.value = this.settings.fishVoiceId || FISH_DEFAULT_VOICE;
        }
        const savedVoiceId = validVoice ? (voiceId || FISH_DEFAULT_VOICE) : (this.settings.fishVoiceId || FISH_DEFAULT_VOICE);
        this.settings.characterId = charSelect.value;
        this.settings.speed = Number(speed.value) || 1;
        this.settings.fishModel = fishModel.value;
        this.settings.fishVoiceId = savedVoiceId;
        this.settings.edgeVoice = edge.value;
        this.settings.rvcUrl = rvcUrl.value.trim();
        this.settings.cloneUrl = cloneUrl.value.trim();
        for (const [key, box] of Object.entries(checks)) this.settings[key] = box.checked;
        await this.saveSettings();
        say("Saved.", 1800);
      };

      for (const option of sourceButtons) {
        option.addEventListener("click", () => {
          setEngine(this.settings, engineForSource(this.settings, option.dataset.source));
          showVoice();
          void persist();
        });
      }
      engine.addEventListener("change", () => {
        setEngine(this.settings, engine.value);
        showVoice();
        void persist();
      });
      charSelect.addEventListener("change", async () => {
        await this.setCharacter(charSelect.value);
        await persist();
      });
      for (const control of [speed, fishModel, fishVoice, edge, rvcUrl, cloneUrl, ...Object.values(checks)]) {
        control.addEventListener("change", () => { void persist(); });
      }
      voiceButton.addEventListener("click", () => {
        // The dialog can change the engine, voice or key; reflect it here.
        const onClosed = () => {
          fishModel.value = this.settings.fishModel;
          fishVoice.value = this.settings.fishVoiceId;
          edge.value = this.settings.edgeVoice;
          rvcUrl.value = this.settings.rvcUrl;
          cloneUrl.value = this.settings.cloneUrl;
          showVoice();
        };
        void this.openVoiceDialog({ onClosed });
      });
      $('[data-act="assets"]').addEventListener("click", () => { void this.openAssetsDialog(); });
      $('[data-act="preview"]').addEventListener("click", async () => {
        say("Synthesizing…");
        try {
          const result = await this.speakLine(`Hello! I'm ${this.character.name}. Let's study together.`);
          say(result?.fallbackReason ? `Used the Edge voice: ${result.fallbackReason}` : "Playing preview.", 6000);
        } catch (error) {
          say(error instanceof Error ? error.message : "Preview failed.");
        }
      });
      showVoice();

      container.append(root);
      const abort = () => root.remove();
      signal.addEventListener("abort", abort, { once: true });
      return abort;
    });
  }
}

export function activate(ctx) {
  const app = new App(ctx);
  try { app.start(); }
  catch (error) { console.error("Teto Study Buddy failed to activate.", error); }
  return () => { void app.dispose(); };
}
