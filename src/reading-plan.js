/**
 * Build a reading plan directly from the rendered lesson DOM.
 *
 * The plan stores, for every sentence, the exact DOM Range that produced it.
 * Highlighting is then a Range lookup, not a text search, so repeated words,
 * bullets, math symbols and line breaks cannot point at an older occurrence.
 */
import { markdownToSpeech } from "./reader/extract.js";

export const BLOCK_SELECTOR = "p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,figcaption";
const SOURCE_SELECTOR = ".lh-source-passage";
const PROMPT_SELECTOR = ".mb-3.font-medium";

function visible(element) {
  return Boolean(element?.isConnected && element.getClientRects().length && element.innerText.trim());
}

function skipped(element) {
  return Boolean(element.closest("pre, code, .teto-reader, .teto-dialog, .teto-chibi"));
}

function leafBlocks(root) {
  const all = [...root.querySelectorAll(BLOCK_SELECTOR)]
    .filter((element) => visible(element) && !skipped(element));
  const leaves = all.filter((element) => ![...element.children].some((child) =>
    child.matches(BLOCK_SELECTOR) || child.matches("ul, ol, table")));
  return leaves.length ? leaves : all;
}

function promptBlocks(scope) {
  const all = [...document.querySelectorAll(PROMPT_SELECTOR)].filter(visible);
  const scoped = scope === document
    ? all
    : all.filter((element) => scope.contains(element) || element.closest('[role="dialog"], [aria-modal="true"]'));
  const blocks = [];
  for (const root of scoped) {
    const leaves = leafBlocks(root);
    blocks.push(...(leaves.length ? leaves : [root]));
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
  return blocks.sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}

/** Plain text plus a character-to-DOM map for one block. */
function rawInfo(block) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      if (node.parentElement?.closest("script, style, noscript, pre, code")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let raw = "";
  const map = [];
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue || "";
    for (let index = 0; index < value.length; index += 1) {
      raw += value[index];
      map.push({ node, offset: index });
    }
    node = walker.nextNode();
  }
  return { raw, map };
}

function rangeFromOffsets(info, start, end) {
  if (!info.map.length || start >= end) return null;
  const first = info.map[start];
  const last = info.map[end - 1];
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
}

function wordRanges(info, start, end) {
  const text = info.raw.slice(start, end);
  const ranges = [];
  const pattern = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;
  let match;
  while ((match = pattern.exec(text))) {
    const range = rangeFromOffsets(info, start + match.index, start + match.index + match[0].length);
    if (range) ranges.push(range);
  }
  return ranges;
}

function segments(raw) {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    return [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(raw)]
      .map((part) => ({ start: part.index, end: part.index + part.segment.length }))
      .filter((part) => part.end > part.start);
  }
  const result = [];
  const regex = /[^.!?]+[.!?]*/gu;
  let match;
  while ((match = regex.exec(raw))) result.push({ start: match.index, end: match.index + match[0].length });
  return result;
}

export function rawPieces(raw, maxLength = 260) {
  const result = [];
  for (const part of segments(raw)) {
    let start = part.start;
    let end = part.end;
    while (start < end && /\s/u.test(raw[start])) start += 1;
    while (end > start && /\s/u.test(raw[end - 1])) end -= 1;
    while (end - start > maxLength) {
      const limit = start + maxLength;
      let cut = -1;
      for (const mark of ["; ", ": ", ", ", " "]) {
        const at = raw.lastIndexOf(mark, limit);
        if (at > start + maxLength * 0.45) { cut = at + mark.length; break; }
      }
      if (cut <= start) cut = limit;
      while (cut > start && /\s/u.test(raw[cut - 1])) cut -= 1;
      if (cut <= start) cut = limit;
      result.push({ start, end: cut });
      start = cut;
      while (start < end && /\s/u.test(raw[start])) start += 1;
    }
    if (end > start) result.push({ start, end });
  }
  return result;
}

/**
 * @param {{scope?: Document|Element, promptFirst?: boolean, includePrompts?: boolean, promptLimit?: number}} options
 */
export function buildReadingPlan({ scope = document, promptFirst = false, includePrompts = true, promptLimit = 0 } = {}) {
  let prompts = includePrompts ? promptBlocks(scope) : [];
  if (promptLimit > 0) prompts = prompts.slice(-promptLimit);
  const lessons = lessonBlocks(scope);
  const promptSet = new Set(prompts);
  const ordered = promptFirst
    ? [...prompts, ...lessons.filter((block) => !promptSet.has(block))]
    : [...new Set([...prompts, ...lessons])].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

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
    for (const part of rawPieces(info.raw)) {
      const rawStart = part.start;
      const rawEnd = part.end;
      if (rawStart >= rawEnd) continue;
      const text = markdownToSpeech(info.raw.slice(rawStart, rawEnd));
      if (!text) continue;
      const unit = {
        block, text, index: sentences.length, start,
        rawStart, rawEnd,
        range: rangeFromOffsets(info, rawStart, rawEnd),
        wordRanges: wordRanges(info, rawStart, rawEnd),
      };
      units.push(unit);
      blockUnits.push(unit);
      sentences.push(text);
    }
    if (blockUnits.length) {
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

/** Caret point -> block raw offset. */
export function rawOffsetAtPoint(plan, block, node, offset) {
  const info = plan.rawByBlock.get(block);
  if (!info || !node || !block.contains(node) || node.nodeType !== Node.TEXT_NODE) return null;
  let total = 0;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    if (current === node) return total + Math.max(0, Math.min(offset, current.nodeValue.length));
    total += current.nodeValue.length;
    current = walker.nextNode();
  }
  return null;
}

export function wordStart(info, offset) {
  if (!info || offset == null) return null;
  let start = Math.max(0, Math.min(offset, info.raw.length));
  while (start > 0 && /[\p{L}\p{N}'’_-]/u.test(info.raw[start - 1])) start -= 1;
  return start;
}

/** Build a plan whose next unit starts at the clicked word. */
export function planAtOffset(plan, block, offset) {
  const info = plan.rawByBlock.get(block);
  const start = wordStart(info, offset);
  if (start == null) return { plan, index: plan.indexByBlock.get(block) ?? 0 };
  let unitIndex = plan.units.findIndex((unit) =>
    unit.block === block && start >= unit.rawStart && start < unit.rawEnd);
  if (unitIndex < 0) {
    // Clicking the space after a sentence, or the end of the block, must
    // advance to the next unit (or stay on the last one), never jump back to
    // the block's first sentence.
    const blockUnits = plan.units.filter((unit) => unit.block === block);
    const next = blockUnits.find((unit) => unit.rawStart >= start);
    const previous = blockUnits.filter((unit) => unit.rawEnd <= start).at(-1);
    const chosen = next ?? previous ?? blockUnits[0];
    if (!chosen) return { plan, index: plan.indexByBlock.get(block) ?? 0 };
    unitIndex = chosen.index;
  }
  const unit = plan.units[unitIndex];
  if (start <= unit.rawStart) return { plan, index: unitIndex };
  const rawText = info.raw.slice(start, unit.rawEnd);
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
  return { plan: { ...plan, units, sentences }, index: unitIndex };
}
