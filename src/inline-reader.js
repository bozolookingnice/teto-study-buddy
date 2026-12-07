/**
 * Inline reading: highlight the sentence/word in the host lesson text with the
 * CSS Custom Highlight API. No DOM mutation and no reader surface.
 *
 * The narrator speaks a normalized form of the lesson: markdown emphasis and
 * code fences are removed and LaTeX is turned into words. The rendered lesson
 * therefore rarely matches a spoken sentence character-for-character, and a
 * sentence is usually split across several text nodes (bold spans, inline
 * code, KaTeX). Anchoring searches every rendered passage by a compact
 * alphanumeric projection, then expands to whole matching blocks so a spoken
 * sentence never highlights only half of what the learner can see.
 */

const SENTENCE_HIGHLIGHT = "teto-reading-sentence";
const WORD_HIGHLIGHT = "teto-reading-word";

const SOURCE_SELECTOR = ".lh-source-passage";
const PROMPT_SELECTOR = ".mb-3.font-medium";
const TRANSCRIPT_SELECTOR = ".lh-transcript-column";
const BLOCK_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption";

const WORD_CHAR = /[\p{L}\p{N}]/u;
const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT", "SELECT", "OPTION"]);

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
  if (element.closest(".teto-reader, .teto-inline, .teto-dialog")) return true;
  return SKIPPED_TAGS.has(element.tagName);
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
      .filter((element) => visible(element) && element.textContent.trim());
    // Prefer leaf blocks: `li > p` would otherwise scan the same text twice.
    const leaves = blocks.filter((element) => ![...element.children].some((child) => child.matches(BLOCK_SELECTOR)));
    chosen.push(...(leaves.length ? leaves : (blocks.length ? blocks : [root])));
  }
  return chosen.map(scanBlock).filter((block) => block.chars.length > 0).sort(documentOrder);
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

function findText(sentence, anchor = null) {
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
    if (anchor?.isConnected) {
      const after = matches.find((loc) => loc.element === anchor
        || (anchor.compareDocumentPosition(loc.element) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (after) return after;
    }
    return matches[0];
  }
  return fuzzyLocation(sentence, anchor);
}

/** Rendered lesson blocks currently on screen, topmost first. */
export function visibleLessonBlocks() {
  const prompts = [...document.querySelectorAll(PROMPT_SELECTOR)]
    .filter((element) => visible(element) && element.textContent.trim());
  const blocks = [...document.querySelectorAll(`${SOURCE_SELECTOR} ${BLOCK_SELECTOR}`)]
    .filter((element) => visible(element) && element.textContent.trim());
  const leaves = blocks.filter((element) => ![...element.children].some((child) => child.matches(BLOCK_SELECTOR)));
  return [...prompts, ...(leaves.length ? leaves : blocks)]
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
    this.wordTimer = 0;
    this.currentWord = -1;
    this.lastElement = null;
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
    const loc = findText(sentence, this.lastElement);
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
    this.words = loc.words || [];
    try {
      CSS.highlights.set(SENTENCE_HIGHLIGHT, new Highlight(...loc.ranges));
    } catch {
      this.loc = null;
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
    if (!unit?.block?.isConnected || !unit.text) return false;
    this.sentence = unit.text;
    if (!supported()) return false;
    const scan = scanBlock(unit.block);
    if (!scan.map.length) return false;
    const words = compactWords(unit.text);
    let at = -1;
    let length = 0;
    let matched = words;
    const full = compact(unit.text);
    if (full) {
      at = scan.chars.indexOf(full);
      if (at >= 0) length = full.length;
    }
    if (at < 0) {
      // Math is verbalized ("∈" -> "in") so the tail of a spoken sentence no
      // longer matches the rendered block. Anchor by the longest matching
      // word prefix from the clicked word, then highlight that prefix.
      for (let count = words.length - 1; count >= 1; count -= 1) {
        const prefix = words.slice(0, count).map((word) => word.text).join("");
        if (prefix.length < 3) continue;
        const found = scan.chars.indexOf(prefix);
        if (found >= 0) {
          at = found;
          length = prefix.length;
          matched = words.slice(0, count);
          break;
        }
      }
    }
    let range = at >= 0 && length ? rangeBetween(scan.map[at], scan.map[at + length - 1]) : null;
    if (!range) range = wholeBlockRange(scan);
    if (!range) return false;
    this.stopWords();
    this.lastElement = unit.block;
    this.words = at >= 0 ? matched : [];
    this.loc = {
      block: { ...scan, element: unit.block },
      at: Math.max(0, at),
      needleLength: length,
      exact: at >= 0,
      range,
      ranges: [range],
      element: unit.block,
      words: this.words,
    };
    try { CSS.highlights.set(SENTENCE_HIGHLIGHT, new Highlight(range)); }
    catch { return false; }
    if (scroll) {
      try { unit.block.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* ignore */ }
    }
    if (this.loc.exact) this.startWords();
    return true;
  }

  startWords() {
    this.stopWords();
    if (!this.loc?.exact || !this.words.length || !supported()) return;
    this.wordTimer = window.setInterval(() => this.updateWord(), 100);
  }

  updateWord() {
    const audio = this.app.audio;
    if (!this.loc?.exact || !audio || !this.words.length) return;
    const duration = Number(audio.duration) || 0;
    if (duration <= 0) return;
    const ratio = Math.max(0, Math.min(0.999, audio.currentOffset() / duration));
    const index = Math.min(this.words.length - 1, Math.floor(ratio * this.words.length));
    if (index === this.currentWord) return;
    this.currentWord = index;
    const word = this.words[index];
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
    this.lastElement = null;
  }
}
