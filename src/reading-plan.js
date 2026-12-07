/**
 * Build a reading plan directly from the rendered lesson DOM.
 *
 * Each leaf block (paragraph, list item, heading, table cell, question
 * prompt) owns its own sentences. The narrator reads that exact list and the
 * highlighter maps each sentence back by block identity, so repeated lines,
 * list bullets and paragraph boundaries cannot shift the highlight.
 */
import { markdownToSpeech, splitSentences } from "./reader/extract.js";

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
    // A prompt root can itself be the leaf (no p/li inside).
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

/**
 * @param {{scope?: Document|Element, promptFirst?: boolean, includePrompts?: boolean}} options
 */
export function buildReadingPlan({ scope = document, promptFirst = false, includePrompts = true } = {}) {
  const prompts = includePrompts ? promptBlocks(scope) : [];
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
  for (const block of ordered) {
    const spoken = markdownToSpeech(block.innerText.trim());
    const parts = splitSentences(spoken);
    if (!parts.length) continue;
    const start = sentences.length;
    const blockUnits = [];
    for (const text of parts) {
      const unit = { block, text, index: sentences.length, start };
      units.push(unit);
      blockUnits.push(unit);
      sentences.push(text);
    }
    unitsByBlock.set(block, blockUnits);
    // Clicking the block starts at its first sentence. Ancestors receive the
    // same index so a click on a nested span still resolves.
    for (let element = block; element && element !== document.body; element = element.parentElement) {
      if (!indexByBlock.has(element)) indexByBlock.set(element, start);
    }
  }
  return {
    title: "Rendered lesson",
    messages: [],
    sentences,
    units,
    unitsByBlock,
    blocks: ordered,
    indexByBlock,
  };
}

export function planForLatestAssistant({ promptFirst = true } = {}) {
  const assistants = [...document.querySelectorAll('.lh-transcript-column [class*="is-assistant"]')]
    .filter((element) => visible(element));
  const wrapper = assistants[assistants.length - 1] ?? document;
  return buildReadingPlan({ scope: wrapper, promptFirst, includePrompts: true });
}
