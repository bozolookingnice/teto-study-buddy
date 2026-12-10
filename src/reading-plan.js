/**
 * Build a reading plan directly from the rendered lesson DOM.
 *
 * The plan stores, for every sentence, the exact DOM Range that produced it.
 * Highlighting is then a Range lookup, not a text search, so repeated words,
 * bullets, math symbols and line breaks cannot point at an older occurrence.
 *
 * A rendered sentence may be too long for comfortable narration. Long
 * sentences are split into several units, and every unit keeps its own
 * non-overlapping Range and word Ranges. A split unit is never allowed to fall
 * back to the whole paragraph in the inline reader.
 */
import { markdownToSpeech } from "./reader/extract.js";

export const BLOCK_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption";
const SOURCE_SELECTOR = ".lh-source-passage";
const PROMPT_SELECTOR = ".mb-3.font-medium";
const NESTED_SELECTOR = `${BLOCK_SELECTOR}, ul, ol, table`;
const SKIP_TEXT_SELECTOR = "script, style, noscript, pre, code, .katex-mathml, [hidden]";

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const DOCUMENT_POSITION_FOLLOWING = 4;
const WORD_JOINER = /[\p{L}\p{N}\p{M}'’_-]/u;

function visible(element) {
  return Boolean(element?.isConnected && element.getClientRects().length && element.innerText.trim());
}

function skipped(element) {
  return Boolean(element.closest(
    `pre, code, .katex-mathml, .teto-reader, .teto-inline, .teto-dialog, .teto-chibi, [hidden]`,
  ));
}

/** Text that belongs to the block itself, not to a nested list/table/block. */
function hasOwnText(element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === ELEMENT_NODE) {
        if (node !== element && (node.matches(SKIP_TEXT_SELECTOR) || node.matches(NESTED_SELECTOR))) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      }
      return node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  return Boolean(walker.nextNode());
}

function leafBlocks(root) {
  const candidates = root.matches?.(BLOCK_SELECTOR) ? [root] : [];
  candidates.push(...root.querySelectorAll(BLOCK_SELECTOR));
  const all = candidates
    .filter((element, index, list) => list.indexOf(element) === index)
    .filter((element) => visible(element) && !skipped(element));
  // A mixed list item (`<li>intro<ul>…</ul></li>`) owns the intro text and has
  // nested blocks. Keep it when it has its own text; rawInfo skips the nested
  // block so the sub-list is not read twice.
  const leaves = all.filter((element) => {
    const nested = [...element.children].some((child) => child.matches(NESTED_SELECTOR));
    return !nested || hasOwnText(element);
  });
  return leaves.length ? leaves : all;
}

function promptBlocks(scope) {
  const all = [...document.querySelectorAll(PROMPT_SELECTOR)].filter(visible);
  const scoped = scope === document
    ? all
    : all.filter((element) => scope.contains(element)
      || element.closest('[role="dialog"], [aria-modal="true"]'));
  const blocks = [];
  const seen = new Set();
  for (const root of scoped) {
    const leaves = leafBlocks(root);
    for (const block of (leaves.length ? leaves : [root])) {
      if (!seen.has(block)) {
        seen.add(block);
        blocks.push(block);
      }
    }
  }
  return blocks;
}

function lessonBlocks(scope) {
  const roots = scope === document
    ? [...document.querySelectorAll(SOURCE_SELECTOR)]
    : [...scope.querySelectorAll(SOURCE_SELECTOR)];
  if (scope !== document && scope.matches?.(SOURCE_SELECTOR)) roots.unshift(scope);
  const blocks = [];
  const seen = new Set();
  for (const root of roots.filter(visible)) {
    for (const block of leafBlocks(root)) {
      if (!seen.has(block)) {
        seen.add(block);
        blocks.push(block);
      }
    }
  }
  return blocks.sort((a, b) =>
    a.compareDocumentPosition(b) & DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}

function lastDescendant(node) {
  let last = node;
  while (last?.lastChild) last = last.lastChild;
  return last;
}

/** Separator used when a skipped subtree sits between two visible runs. */
function skipSeparator(element) {
  if (element.matches(".katex-mathml, script, style, noscript")) return "";
  if (element.matches("pre, ul, ol, table") || element.matches(BLOCK_SELECTOR)) return "\n";
  return " ";
}

function insideSkippedText(node, block) {
  for (let element = node.parentElement; element && element !== block; element = element.parentElement) {
    if (element.matches(SKIP_TEXT_SELECTOR) || element.matches(NESTED_SELECTOR)) return true;
  }
  return false;
}

/** Plain text plus a character-to-DOM map for one block. */
function rawInfo(block) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const map = [];
  let raw = "";
  // Source formatting newlines are visually spaces. Keep `flat` for sentence
  // segmentation while `raw` stays exact for Range slices.
  let flat = "";
  const append = (value, node, offset) => {
    raw += value;
    flat += value === "\n" || value === "\r" || value === "\t" ? " " : value;
    map.push({ node, offset });
  };
  const separator = (value) => {
    if (!value || !map.length) return;
    const previous = flat[flat.length - 1];
    if (previous === "\n") return;
    if (value === " " && /\s/u.test(previous)) return;
    const last = map[map.length - 1];
    raw += value;
    flat += value;
    map.push({ node: last.node, offset: last.offset });
  };

  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === TEXT_NODE) {
      if (!insideSkippedText(node, block)) {
        const value = node.nodeValue || "";
        for (let index = 0; index < value.length; index += 1) append(value[index], node, index);
      }
      node = walker.nextNode();
      continue;
    }
    if (node.nodeType === ELEMENT_NODE) {
      if (node.nodeName === "BR") {
        separator("\n");
        node = walker.nextNode();
        continue;
      }
      if (node.matches(SKIP_TEXT_SELECTOR) || node.matches(NESTED_SELECTOR)) {
        separator(skipSeparator(node));
        walker.currentNode = lastDescendant(node);
        node = walker.nextNode();
        continue;
      }
    }
    node = walker.nextNode();
  }
  return { raw, flat, map };
}

function rangeFromOffsets(info, start, end) {
  if (!info?.map?.length || !(end > start)) return null;
  const first = info.map[start];
  const last = info.map[end - 1];
  if (!first?.node || !last?.node) return null;
  if (typeof document === "undefined" || typeof document.createRange !== "function") return null;
  try {
    const range = document.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, last.offset + 1);
    return range;
  } catch {
    return null;
  }
}

/** Every word's absolute raw offsets, independent of the DOM. */
export function wordSpans(raw, start = 0, end = undefined) {
  const text = String(raw ?? "");
  const from = Math.max(0, Math.min(Number(start) || 0, text.length));
  const to = end == null
    ? text.length
    : Math.max(from, Math.min(Number(end) || 0, text.length));
  const spans = [];
  const pattern = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu;
  const slice = text.slice(from, to);
  let match;
  while ((match = pattern.exec(slice))) {
    spans.push({ start: from + match.index, end: from + match.index + match[0].length });
  }
  return spans;
}

function wordRanges(info, start, end) {
  const ranges = [];
  for (const span of wordSpans(info.raw, start, end)) {
    const range = rangeFromOffsets(info, span.start, span.end);
    if (range) ranges.push(range);
  }
  return ranges;
}

function segments(raw) {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      return [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(raw)]
        .map((part) => ({ start: part.index, end: part.index + part.segment.length }))
        .filter((part) => part.end > part.start && /\S/u.test(raw.slice(part.start, part.end)));
    } catch {
      // Fall through to the punctuation/newline splitter.
    }
  }
  const result = [];
  const regex = /[^.!?\r\n]+[.!?]*/gu;
  let match;
  while ((match = regex.exec(raw))) result.push({ start: match.index, end: match.index + match[0].length });
  return result;
}

function isWhitespace(ch) {
  return /\s/u.test(ch);
}

/**
 * Cut at a code-point/grapheme boundary so a long unbroken token never splits
 * a surrogate pair, combining sequence or emoji ZWJ cluster.
 */
function graphemeSafeCut(raw, start, limit) {
  const target = Math.min(raw.length, start + limit);
  if (target <= start) return target;
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const probeEnd = Math.min(raw.length, target + 32);
      const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
      let safe = start;
      for (const part of segmenter.segment(raw.slice(start, probeEnd))) {
        const end = start + part.index + part.segment.length;
        if (end <= target) safe = end;
        else break;
      }
      if (safe > start) return safe;
    } catch {
      // Use the surrogate-pair fallback below.
    }
  }
  let cut = target;
  if (cut > start && cut < raw.length) {
    const code = raw.charCodeAt(cut - 1);
    if (code >= 0xD800 && code <= 0xDBFF) cut += 1;
  }
  return Math.max(start + 1, cut);
}

function pieceCut(raw, start, end, limit) {
  const target = Math.min(end, start + limit);
  const floor = start + limit * 0.45;
  for (const mark of ["\n\n", "\n", "; ", ": ", ", ", " "]) {
    const at = raw.lastIndexOf(mark, target - 1);
    if (at < start || at <= floor) continue;
    const cut = at + mark.length;
    if (cut > target) {
      // The only chars past the limit may be the mark's trailing whitespace;
      // that whitespace is trimmed from the piece and skipped at the next one.
      let safe = true;
      for (let index = target; index < cut; index += 1) {
        if (!isWhitespace(raw[index])) {
          safe = false;
          break;
        }
      }
      if (!safe) continue;
    }
    let trimmed = cut;
    while (trimmed > start && isWhitespace(raw[trimmed - 1])) trimmed -= 1;
    if (trimmed <= start || trimmed - start > limit) continue;
    return cut;
  }
  return graphemeSafeCut(raw, start, limit);
}

/**
 * Split a block's raw text into non-overlapping, non-whitespace-padded pieces.
 * Pieces never repeat a previous range, even when the same sentence occurs
 * several times in the same paragraph.
 */
export function rawPieces(raw, maxLength = 260) {
  const text = String(raw ?? "");
  const requested = Number(maxLength);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.floor(requested)) : 260;
  const result = [];
  if (!text) return result;
  for (const part of segments(text)) {
    let start = Math.max(0, Math.min(part.start, text.length));
    let end = Math.max(start, Math.min(part.end, text.length));
    while (start < end && isWhitespace(text[start])) start += 1;
    while (end > start && isWhitespace(text[end - 1])) end -= 1;
    while (end - start > limit) {
      const cut = pieceCut(text, start, end, limit);
      if (!(cut > start)) break;
      let pieceEnd = cut;
      while (pieceEnd > start && isWhitespace(text[pieceEnd - 1])) pieceEnd -= 1;
      if (pieceEnd > start) result.push({ start, end: pieceEnd });
      else result.push({ start, end: cut });
      start = cut;
      while (start < end && isWhitespace(text[start])) start += 1;
    }
    if (end > start) result.push({ start, end });
  }
  return result;
}

/**
 * @param {{scope?: Document|Element, promptFirst?: boolean, includePrompts?: boolean, promptLimit?: number}} options
 */
export function buildReadingPlan({ scope = document, promptFirst = false, includePrompts = true, promptLimit = 0 } = {}) {
  let prompts = includePrompts ? [...new Set(promptBlocks(scope))] : [];
  if (promptLimit > 0) prompts = prompts.slice(-promptLimit);
  const lessons = lessonBlocks(scope);
  const promptSet = new Set(prompts);
  const ordered = promptFirst
    ? [...prompts, ...lessons.filter((block) => !promptSet.has(block))]
    : [...new Set([...prompts, ...lessons])].sort((a, b) =>
      a.compareDocumentPosition(b) & DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

  const sentences = [];
  const units = [];
  const unitsByBlock = new Map();
  const indexByBlock = new Map();
  const rawByBlock = new Map();

  for (const block of ordered) {
    const info = rawInfo(block);
    rawByBlock.set(block, info);
    const blockUnits = [];
    const start = sentences.length;
    const usedPieces = new Set();
    for (const part of rawPieces(info.flat ?? info.raw)) {
      const rawStart = part.start;
      const rawEnd = part.end;
      if (rawStart >= rawEnd) continue;
      const key = `${rawStart}:${rawEnd}`;
      if (usedPieces.has(key)) continue;
      const text = markdownToSpeech((info.flat ?? info.raw).slice(rawStart, rawEnd));
      if (!text) continue;
      const range = rangeFromOffsets(info, rawStart, rawEnd);
      // Every planned unit must have its own real Range. A missing Range is
      // skipped rather than silently reusing the whole block later.
      if (!range) continue;
      usedPieces.add(key);
      const unit = {
        block, text, index: sentences.length, start,
        rawStart, rawEnd,
        range,
        wordRanges: wordRanges(info, rawStart, rawEnd),
      };
      units.push(unit);
      blockUnits.push(unit);
      sentences.push(text);
    }
    if (blockUnits.length) {
      // Let the inline reader refuse a whole-paragraph fallback if a split
      // unit ever loses its Range (for example in a stale plan object).
      if (blockUnits.length > 1) for (const unit of blockUnits) unit.split = true;
      unitsByBlock.set(block, blockUnits);
      for (let element = block; element && element !== document.body; element = element.parentElement) {
        if (!indexByBlock.has(element)) indexByBlock.set(element, start);
      }
    }
  }
  return {
    title: "Rendered lesson",
    messages: [],
    sentences,
    units,
    unitsByBlock,
    rawByBlock,
    blocks: ordered,
    indexByBlock,
  };
}

export function planForLatestAssistant({ promptFirst = true } = {}) {
  const assistants = [...document.querySelectorAll('.lh-transcript-column [class*="is-assistant"]')]
    .filter((element) => visible(element));
  const wrapper = assistants[assistants.length - 1] ?? document;
  return buildReadingPlan({ scope: wrapper, promptFirst, includePrompts: true, promptLimit: 1 });
}

/**
 * Caret point -> block raw offset. The map, not a blind text-node sum, is the
 * source of truth: skipped inline code, `<br>` separators and hidden KaTeX
 * nodes change raw offsets without changing the visible text length.
 */
export function rawOffsetFromMap(info, node, offset) {
  if (!info?.map?.length || !node) return null;
  const length = typeof node.nodeValue === "string" ? node.nodeValue.length : 0;
  const numeric = Number(offset);
  const target = Math.max(0, Math.min(
    Number.isFinite(numeric) ? Math.floor(numeric) : 0,
    length,
  ));
  let last = -1;
  for (let index = 0; index < info.map.length; index += 1) {
    const entry = info.map[index];
    if (!entry || entry.node !== node) continue;
    last = index;
    if (entry.offset >= target) return index;
  }
  if (last >= 0) return last + 1;
  // Clicking skipped content (inline code, hidden math) still has to resolve
  // to the nearest planned position instead of restarting at block offset 0.
  if (typeof node.compareDocumentPosition === "function") {
    for (let index = 0; index < info.map.length; index += 1) {
      const entry = info.map[index];
      if (entry?.node && (node.compareDocumentPosition(entry.node) & DOCUMENT_POSITION_FOLLOWING)) {
        return index;
      }
    }
    return typeof info.raw === "string" ? info.raw.length : 0;
  }
  return null;
}

export function rawOffsetAtPoint(plan, block, node, offset) {
  const info = plan?.rawByBlock?.get(block);
  if (!info || !node || node.nodeType !== TEXT_NODE) return null;
  if (typeof block?.contains === "function" && !block.contains(node)) return null;
  return rawOffsetFromMap(info, node, offset);
}

export function wordStart(info, offset) {
  if (!info || offset == null || typeof info.raw !== "string") return null;
  const numeric = Number(offset);
  let start = Math.max(0, Math.min(
    Number.isFinite(numeric) ? Math.floor(numeric) : 0,
    info.raw.length,
  ));
  while (start > 0 && WORD_JOINER.test(info.raw[start - 1])) start -= 1;
  return start;
}

/**
 * The unit containing `offset`, or the next unit when the offset is in the gap
 * after a sentence, or the previous unit at the very end of the block. This is
 * deliberately based on raw offsets (not the clicked word) so rawEnd itself
 * advances even when the sentence does not end in punctuation.
 */
export function unitIndexAtOffset(plan, block, offset) {
  const units = Array.isArray(plan?.units) ? plan.units : [];
  const numeric = Number(offset);
  const at = Number.isFinite(numeric) ? Math.floor(numeric) : 0;
  let previous = -1;
  let next = -1;
  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index];
    if (!unit || unit.block !== block) continue;
    if (!Number.isFinite(unit.rawStart) || !Number.isFinite(unit.rawEnd)) continue;
    if (at >= unit.rawStart && at < unit.rawEnd) return index;
    if (at >= unit.rawEnd) previous = index;
    else if (next < 0) next = index;
  }
  if (next >= 0) return next;
  if (previous >= 0) return previous;
  return plan?.indexByBlock?.get(block) ?? 0;
}

/** Build a plan whose next unit starts at the clicked word. */
export function planAtOffset(plan, block, offset) {
  const info = plan?.rawByBlock?.get(block);
  const numeric = Number(offset);
  if (!info || typeof info.raw !== "string" || !Number.isFinite(numeric)) {
    return { plan, index: plan?.indexByBlock?.get(block) ?? 0 };
  }
  const at = Math.max(0, Math.min(Math.floor(numeric), info.raw.length));
  const unitIndex = unitIndexAtOffset(plan, block, at);
  const unit = plan?.units?.[unitIndex];
  if (!unit || unit.block !== block) return { plan, index: unitIndex };
  if (!Number.isFinite(unit.rawStart) || !Number.isFinite(unit.rawEnd)) {
    return { plan, index: unitIndex };
  }

  let start = wordStart(info, at);
  if (start == null) return { plan, index: unitIndex };
  // A sentence split must never borrow the tail of the previous unit, even if
  // the word looked up from the click happens to begin before this unit.
  start = Math.max(unit.rawStart, Math.min(start, unit.rawEnd));
  while (start < unit.rawEnd && isWhitespace(info.raw[start])) start += 1;
  if (start <= unit.rawStart || start >= unit.rawEnd) return { plan, index: unitIndex };

  const rawText = (info.flat ?? info.raw).slice(start, unit.rawEnd);
  const text = markdownToSpeech(rawText);
  if (!text) return { plan, index: unitIndex };
  const range = rangeFromOffsets(info, start, unit.rawEnd);
  const units = [...plan.units];
  const sentences = [...plan.sentences];
  units[unitIndex] = {
    ...unit,
    text,
    rawStart: start,
    range,
    wordRanges: wordRanges(info, start, unit.rawEnd),
  };
  sentences[unitIndex] = text;
  // Keep the secondary block index consistent with the replaced unit instead
  // of leaving a stale whole-unit object behind.
  let unitsByBlock = plan.unitsByBlock;
  const blockUnits = unitsByBlock?.get?.(block);
  if (Array.isArray(blockUnits)) {
    unitsByBlock = new Map(unitsByBlock);
    unitsByBlock.set(block, blockUnits.map((entry) =>
      entry && entry.index === unitIndex ? units[unitIndex] : entry));
  }
  return { plan: { ...plan, units, sentences, unitsByBlock }, index: unitIndex };
}
