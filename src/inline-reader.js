/**
 * Inline reading: highlight the sentence/word in the host lesson text with the
 * CSS Custom Highlight API. No DOM mutation and no reader surface.
 *
 * The narrator speaks a normalized form of the lesson: markdown emphasis and
 * code fences are removed and LaTeX is turned into words. The rendered lesson
 * therefore rarely matches a spoken sentence character-for-character, and a
 * sentence is usually split across several text nodes (bold spans, inline
 * code, KaTeX). The reading plan normally supplies the exact Range, and the
 * search fallback below still expands a compact alphanumeric match to a whole
 * rendered block. Code is skipped and hidden KaTeX MathML is ignored so the
 * search does not see the same equation twice.
 */

const SENTENCE_HIGHLIGHT = "teto-reading-sentence";
const WORD_HIGHLIGHT = "teto-reading-word";

const SOURCE_SELECTOR = ".lh-source-passage";
const PROMPT_SELECTOR = ".mb-3.font-medium";
const TRANSCRIPT_SELECTOR = ".lh-transcript-column";
const BLOCK_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption";

const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;
const SKIPPED_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT", "SELECT", "OPTION", "PRE", "CODE",
]);

const STOPWORDS = new Set([
  "the", "and", "that", "with", "for", "from", "this", "these", "those", "then", "than",
  "when", "what", "which", "while", "where", "why", "how", "into", "onto", "over", "under",
  "have", "has", "had", "are", "was", "were", "will", "would", "should", "could", "can",
  "may", "must", "not", "but", "you", "your", "yours", "our", "ours", "its", "it's",
  "they", "their", "them", "there", "here", "all", "any", "some", "one", "two", "three",
  "because", "about", "also", "just", "only", "very", "more", "most", "such", "same",
  "does", "did", "doing", "been", "being", "each", "other", "another", "between", "through",
]);

function supported() {
  return typeof CSS !== "undefined" && CSS.highlights && typeof Highlight !== "undefined";
}

function visible(element) {
  if (!element || !element.isConnected) return false;
  if (element.closest("[hidden], [aria-hidden='true']")) return false;
  return element.getClientRects().length > 0;
}

function isSkipped(element) {
  if (!element) return true;
  if (element.closest("pre, code, .katex-mathml, [hidden], .teto-reader, .teto-inline, .teto-dialog")) return true;
  return SKIPPED_TAGS.has(element.tagName);
}

/** True for text that belongs to a nested block inside `root`. */
function insideNestedBlock(node, root) {
  for (let element = node.parentElement; element && element !== root; element = element.parentElement) {
    if (element.matches(BLOCK_SELECTOR) || element.matches("ul, ol, table")) return true;
  }
  return false;
}

/** True when a mixed list item/table cell owns text outside nested blocks. */
function hasOwnText(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node !== element
          && (isSkipped(node) || node.matches(BLOCK_SELECTOR) || node.matches("ul, ol, table"))) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      }
      return node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  return Boolean(walker.nextNode());
}

function lower(ch) {
  const value = ch.toLowerCase();
  return value || ch;
}

/** Lowercase alphanumeric projection used for exact, formatting-insensitive matching. */
function compact(text) {
  const value = String(text ?? "").normalize("NFKC").toLowerCase();
  let output = "";
  for (const ch of value) if (WORD_CHAR.test(ch)) output += ch;
  return output;
}

/** Words plus their offsets in the compact projection. */
function compactWords(text) {
  const value = String(text ?? "").normalize("NFKC").toLowerCase();
  const words = [];
  let current = null;
  let offset = 0;
  for (const ch of value) {
    if (WORD_CHAR.test(ch)) {
      if (!current) current = { text: "", start: offset };
      for (const part of lower(ch)) {
        current.text += part;
        offset += 1;
      }
    } else if (current) {
      current.end = offset;
      words.push(current);
      current = null;
    }
  }
  if (current) {
    current.end = offset;
    words.push(current);
  }
  return words;
}

function significantWords(sentence) {
  return [...new Set(compactWords(sentence).map((word) => word.text).filter(
    (word) => word.length >= 3 && !STOPWORDS.has(word),
  ))];
}

/**
 * Flatten one rendered block into a compact string plus a map back to the DOM.
 * `tokens` keeps word offsets so a fuzzy match still produces a real Range.
 */
function scanBlock(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      if (isSkipped(node.parentElement)) return NodeFilter.FILTER_REJECT;
      if (insideNestedBlock(node, element)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const chars = [];
  const map = [];
  const tokens = [];
  let token = null;
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue;
    for (let index = 0; index < value.length; index += 1) {
      const ch = value[index];
      if (WORD_CHAR.test(ch)) {
        if (!token) token = { text: "", start: chars.length };
        for (const part of lower(ch)) {
          chars.push(part);
          map.push({ node, offset: index });
          token.text += part;
        }
      } else if (token) {
        token.end = chars.length;
        tokens.push(token);
        token = null;
      }
    }
    node = walker.nextNode();
  }
  if (token) {
    token.end = chars.length;
    tokens.push(token);
  }
  return { element, chars: chars.join(""), map, tokens };
}

function candidateBlocks() {
  const prompts = [...document.querySelectorAll(PROMPT_SELECTOR)]
    .filter((element) => visible(element) && element.textContent.trim());
  const passages = [...document.querySelectorAll(SOURCE_SELECTOR)]
    .filter((element) => visible(element) && element.textContent.trim());
  // Question prompts live outside `.lh-source-passage`, and the host view can
  // lag the rendered transcript. Search every visible prompt and passage,
  // preferring the newest prompt first.
  const transcript = [...document.querySelectorAll(TRANSCRIPT_SELECTOR)].filter(visible).reverse();
  const roots = [...prompts.reverse(), ...passages.reverse(), ...transcript];
  const chosen = [];
  for (const root of roots) {
    const blocks = [...root.querySelectorAll(BLOCK_SELECTOR)]
      .filter((element) => visible(element) && element.textContent.trim() && !isSkipped(element));
    // Prefer leaf blocks: `li > p` or `li > ul` would otherwise scan the same
    // text twice. A mixed list item that owns intro text is kept because
    // scanBlock skips its nested list. Roots are deduped because a prompt can
    // also be in a passage.
    const leaves = blocks.filter((element) => {
      const nested = [...element.children].some((child) =>
        child.matches(BLOCK_SELECTOR) || child.matches("ul, ol, table"));
      return !nested || hasOwnText(element);
    });
    chosen.push(...(leaves.length ? leaves : (blocks.length ? blocks : [root])));
  }
  return [...new Set(chosen)]
    .map(scanBlock)
    .filter((block) => block.chars.length > 0)
    .sort(documentOrder);
}

function rangeBetween(start, end) {
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset + 1);
  return range;
}

function wholeBlockRange(block) {
  if (!block.map.length) return null;
  return rangeBetween(block.map[0], block.map[block.map.length - 1]);
}

function exactLocation(block, at, needleLength, words) {
  const start = block.map[at];
  const end = block.map[at + needleLength - 1];
  if (!start || !end) return null;
  const range = rangeBetween(start, end);
  return {
    block,
    at,
    needleLength,
    words,
    exact: true,
    range,
    ranges: [range],
    element: block.element,
  };
}

function findTokenRun(block, needleTokens) {
  const size = needleTokens.length;
  for (let index = 0; index + size <= block.tokens.length; index += 1) {
    let matched = true;
    for (let offset = 0; offset < size; offset += 1) {
      if (block.tokens[index + offset].text !== needleTokens[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return { start: block.tokens[index].start, end: block.tokens[index + size - 1].end };
  }
  return null;
}

function documentOrder(a, b) {
  if (a === b) return 0;
  return a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

/**
 * Fuzzy anchoring: find the strongest word run, then include every block in
 * the same passage that clearly carries the same sentence. Whole blocks are
 * highlighted so headings, display equations and prose that the spoken form
 * paraphrases are all covered.
 */
function fuzzyLocation(sentence, anchor = null) {
  const words = compactWords(sentence);
  if (words.length < 2) return null;
  const texts = words.map((word) => word.text);
  const blocks = candidateBlocks();
  if (!blocks.length) return null;

  let primary = null;
  let primaryRun = null;
  const max = Math.min(10, texts.length);
  outer:
  for (let size = max; size >= 3; size -= 1) {
    for (let offset = 0; offset + size <= texts.length; offset += 1) {
      const needle = texts.slice(offset, offset + size);
      const significant = needle.filter((word) => word.length >= 3).length;
      if (significant < 2) continue;
      if (needle.join("").length < 12) continue;
      for (const block of blocks) {
        if (anchor?.isConnected && block.element !== anchor
          && !(anchor.compareDocumentPosition(block.element) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const run = findTokenRun(block, needle);
        if (run) {
          primary = block;
          primaryRun = run;
          break outer;
        }
      }
    }
  }

  if (primary && primaryRun) {
    // Highlight the single rendered block that carries the sentence. Expanding
    // a fuzzy token run alone cuts the line in half ("The chain rule tells us
    // how to differentiate"), while selecting several blocks highlights whole
    // unrelated paragraphs. One block is the useful middle ground.
    const range = wholeBlockRange(primary);
    if (range) {
      return {
        block: primary,
        exact: false,
        range,
        ranges: [range],
        element: primary.element,
      };
    }
  }

  // No literal word run: keep exactly one best block, never a cloud of
  // paragraphs. This is the display-equation / paraphrased-prose fallback.
  const wanted = significantWords(sentence);
  const wantedSet = new Set(wanted);
  if (!wanted.length) return null;
  const scored = blocks.map((block) => {
    const found = new Set(block.tokens.map((token) => token.text));
    let hits = 0;
    for (const word of wantedSet) if (found.has(word)) hits += 1;
    return { block, hits, coverage: hits / wanted.length };
  }).filter((item) => item.coverage >= 0.34 && item.hits >= Math.min(6, Math.max(3, Math.ceil(wanted.length * 0.16))))
    .sort((a, b) => b.coverage - a.coverage || b.hits - a.hits);
  const best = scored[0];
  if (!best) return null;
  const range = wholeBlockRange(best.block);
  if (!range) return null;
  return { block: best.block, exact: false, range, ranges: [range], element: best.block.element };
}

function findText(sentence, anchor = null, previous = null) {
  const needle = compact(sentence);
  if (!needle) return null;
  const blocks = candidateBlocks();
  const words = compactWords(sentence);
  const matches = [];
  for (const block of blocks) {
    let at = block.chars.indexOf(needle);
    while (at >= 0) {
      const loc = exactLocation(block, at, needle.length, words);
      if (loc) matches.push(loc);
      at = block.chars.indexOf(needle, at + needle.length);
    }
  }
  if (matches.length) {
    // Repeated identical sentences: prefer the next occurrence in the same
    // block instead of returning the first one forever.
    if (previous?.element?.isConnected && Number.isFinite(previous.at)) {
      const later = matches.find((loc) =>
        loc.element === previous.element && loc.at > previous.at);
      if (later) return later;
    }
    if (anchor?.isConnected) {
      const after = matches.find((loc) => loc.element === anchor
        || (anchor.compareDocumentPosition(loc.element) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (after) return after;
    }
    return matches[0];
  }
  return fuzzyLocation(sentence, anchor);
}

/**
 * Keep only word Ranges that belong to this unit. A stale or reused whole-
 * paragraph word list must not make the word timer restart at word 1 of a
 * different sentence.
 */
function alignWordRanges(unit) {
  const ranges = Array.isArray(unit?.wordRanges) ? unit.wordRanges.filter(Boolean) : [];
  if (!ranges.length || !unit.range || typeof Range === "undefined") return ranges;
  const aligned = ranges.filter((word) => {
    try {
      return unit.range.compareBoundaryPoints(Range.START_TO_START, word) <= 0
        && unit.range.compareBoundaryPoints(Range.END_TO_END, word) >= 0;
    } catch {
      return true;
    }
  });
  // Legacy callers can slice unit.text at a clicked word without updating the
  // (whole-unit) word Ranges. When the spoken text is shorter than the Range
  // list, start from the Range carrying its first word instead of word 1.
  const wanted = compactWords(unit.text || "").map((word) => word.text);
  if (wanted.length && wanted.length < aligned.length) {
    const first = wanted[0];
    const at = aligned.findIndex((word) => {
      try { return compactWords(word.toString())[0]?.text === first; } catch { return false; }
    });
    if (at > 0) return aligned.slice(at);
  }
  return aligned;
}

/** Rendered lesson blocks currently on screen, topmost first. */
export function visibleLessonBlocks() {
  const prompts = [...document.querySelectorAll(PROMPT_SELECTOR)]
    .filter((element) => visible(element) && element.textContent.trim() && !isSkipped(element));
  const blocks = [...document.querySelectorAll(`${SOURCE_SELECTOR} ${BLOCK_SELECTOR}`)]
    .filter((element) => visible(element) && element.textContent.trim()
      && !isSkipped(element) && hasOwnText(element));
  const leaves = blocks.filter((element) => {
    const nested = [...element.children].some((child) =>
      child.matches(BLOCK_SELECTOR) || child.matches("ul, ol, table"));
    return !nested || hasOwnText(element);
  });
  // Dedupe: a prompt block can also be part of the source passage.
  return [...new Set([...prompts, ...(leaves.length ? leaves : blocks)])]
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.bottom > 8 && rect.top < window.innerHeight * 0.82)
    .sort((a, b) => a.rect.top - b.rect.top)
    .map(({ element }) => element);
}

/** The topmost rendered lesson block the learner is looking at. */
export function topVisibleBlock(options) {
  return visibleLessonBlocks(options)[0] ?? null;
}

function longestTokenRun(left, right) {
  if (!left.length || !right.length) return 0;
  let best = 0;
  let previous = new Array(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i += 1) {
    const current = new Array(right.length + 1).fill(0);
    for (let j = 1; j <= right.length; j += 1) {
      if (left[i - 1] === right[j - 1]) {
        current[j] = previous[j - 1] + 1;
        if (current[j] > best) best = current[j];
      }
    }
    previous = current;
  }
  return best;
}

/** Best spoken sentence for a clicked/visible block, or -1 when unrelated. */
export function sentenceIndexForBlock(sentences, element) {
  const block = element?.closest?.(BLOCK_SELECTOR) ?? element;
  if (!block || !Array.isArray(sentences) || !sentences.length) return -1;
  const target = scanBlock(block);
  if (!target.tokens.length) return -1;
  const blockTokens = target.tokens.map((token) => token.text);
  let exact = -1;
  let best = -1;
  let bestScore = 0;

  sentences.forEach((sentence, index) => {
    const sentenceCompact = compact(sentence);
    // A paragraph commonly contains several sentences. Prefer the first one
    // literally present in the block, so clicking a paragraph starts at its
    // beginning instead of at whichever sentence shares the most common words.
    if (sentenceCompact && target.chars.includes(sentenceCompact)) {
      if (exact < 0) exact = index;
      return;
    }
    const sentenceTokens = compactWords(sentence).map((word) => word.text);
    if (!sentenceTokens.length) return;
    const run = longestTokenRun(blockTokens, sentenceTokens);
    const coverage = run / sentenceTokens.length;
    const blockWords = new Set(blockTokens);
    const words = significantWords(sentence);
    const hits = words.length ? words.filter((word) => blockWords.has(word)).length / words.length : 0;
    const score = coverage * 0.85 + hits * 0.25;
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  });

  if (exact >= 0) return exact;
  return bestScore >= 0.30 ? best : -1;
}

export class InlineReader {
  constructor(app) {
    this.app = app;
    this.loc = null;
    this.sentence = "";
    this.words = [];
    this.wordRanges = [];
    this.wordTimer = 0;
    this.currentWord = -1;
    this.lastElement = null;
    this.lastMatch = null;
  }

  setAnchor(element) {
    const block = element?.closest?.("p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption");
    this.lastElement = block
      ?? element?.querySelector?.("p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption")
      ?? element
      ?? null;
  }

  attach() {
    if (!supported()) return false;
    return true;
  }

  highlight(sentence, { scroll = true } = {}) {
    this.sentence = sentence;
    if (!supported()) return false;
    const needle = compact(sentence);
    const previous = this.lastMatch?.needle === needle && Number.isFinite(this.lastMatch.at)
      ? this.lastMatch
      : null;
    const loc = findText(sentence, this.lastElement, previous);
    // Never leave an older sentence highlighted under a sentence Teto is
    // currently speaking; a stale highlight is worse than no highlight.
    if (!loc) {
      const anchor = this.lastElement;
      this.clear();
      this.lastElement = anchor;
      return false;
    }
    this.stopWords();
    this.loc = loc;
    this.lastElement = loc.element;
    this.lastMatch = { needle, element: loc.element, at: loc.at, exact: loc.exact };
    this.words = loc.words || [];
    this.wordRanges = [];
    try {
      CSS.highlights.set(SENTENCE_HIGHLIGHT, new Highlight(...loc.ranges));
    } catch {
      this.loc = null;
      this.lastMatch = null;
      this.words = [];
      return false;
    }
    if (scroll) {
      try { loc.element.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ignore */ }
    }
    if (loc.exact) this.startWords();
    return true;
  }

  /**
   * Highlight one unit from the DOM reading plan. The block is already known,
   * so a repeated sentence elsewhere can never steal the highlight.
   */
  highlightUnit(unit, { scroll = true } = {}) {
    if (!unit?.block?.isConnected) return false;
    if (!supported()) return false;
    let range = unit.range;
    if (!range) {
      // A planned unit has raw offsets. Falling back to the whole block would
      // light up every split piece of the paragraph at once, so only legacy
      // units without offsets may use the whole-block fallback.
      if (Number.isFinite(unit.rawStart) || Number.isFinite(unit.rawEnd)) {
        this.stopWords();
        CSS.highlights.delete(SENTENCE_HIGHLIGHT);
        this.loc = null;
        this.lastMatch = null;
        this.sentence = "";
        this.words = [];
        this.wordRanges = [];
        return false;
      }
      const scan = scanBlock(unit.block);
      range = wholeBlockRange(scan);
    }
    if (!range) return false;
    const suppliedWords = Array.isArray(unit.wordRanges) ? unit.wordRanges.filter(Boolean) : [];
    const alignedWords = alignWordRanges(unit);
    if (range && alignedWords.length && suppliedWords.length > alignedWords.length) {
      // A caller that sliced unit.text at a word but left the whole-unit Range
      // still gets a Range beginning at the clicked word instead of reusing the
      // old whole-paragraph highlight.
      try {
        const trimmed = document.createRange();
        trimmed.setStart(alignedWords[0].startContainer, alignedWords[0].startOffset);
        trimmed.setEnd(range.endContainer, range.endOffset);
        range = trimmed;
      } catch { /* keep the planned Range */ }
    }
    this.stopWords();
    this.sentence = unit.text || "";
    this.lastElement = unit.block;
    this.lastMatch = null;
    this.wordRanges = alignedWords;
    this.words = this.wordRanges;
    this.loc = {
      block: { element: unit.block, map: [], tokens: [] },
      at: 0,
      needleLength: 0,
      exact: this.wordRanges.length > 0,
      split: Boolean(unit.split),
      range,
      ranges: [range],
      element: unit.block,
      words: this.words,
    };
    try {
      CSS.highlights.set(SENTENCE_HIGHLIGHT, new Highlight(range));
    } catch {
      this.loc = null;
      this.words = [];
      this.wordRanges = [];
      return false;
    }
    if (scroll) {
      try { unit.block.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ignore */ }
    }
    if (this.loc.exact) this.startWords();
    return true;
  }

  startWords() {
    this.stopWords();
    this.currentWord = -1;
    if (!this.loc?.exact || !this.words.length || !supported()) return;
    this.wordTimer = window.setInterval(() => this.updateWord(), 100);
  }

  updateWord() {
    const audio = this.app.audio;
    if (!this.loc?.exact || !audio || !this.words.length) return;
    const duration = Number(audio.duration) || 0;
    if (duration <= 0) return;
    let offset = 0;
    try { offset = Number(audio.currentOffset()) || 0; } catch { return; }
    const ratio = Math.max(0, Math.min(0.999, offset / duration));
    const index = Math.min(this.words.length - 1, Math.floor(ratio * this.words.length));
    if (index === this.currentWord) return;
    this.currentWord = index;
    const word = this.words[index];
    if (word instanceof Range) {
      try { CSS.highlights.set(WORD_HIGHLIGHT, new Highlight(word)); } catch { /* ignore */ }
      return;
    }
    const start = this.loc.block.map[this.loc.at + word.start];
    const end = this.loc.block.map[this.loc.at + word.end - 1];
    if (!start || !end) return;
    try {
      CSS.highlights.set(WORD_HIGHLIGHT, new Highlight(rangeBetween(start, end)));
    } catch { /* ignore */ }
  }

  stopWords() {
    if (this.wordTimer) window.clearInterval(this.wordTimer);
    this.wordTimer = 0;
    this.currentWord = -1;
    if (supported()) CSS.highlights.delete(WORD_HIGHLIGHT);
  }

  clear() {
    this.stopWords();
    if (supported()) {
      CSS.highlights.delete(SENTENCE_HIGHLIGHT);
      CSS.highlights.delete(WORD_HIGHLIGHT);
    }
    this.loc = null;
    this.sentence = "";
    this.words = [];
    this.wordRanges = [];
    this.lastElement = null;
    this.lastMatch = null;
  }
}
