import test from "node:test";
import assert from "node:assert/strict";
import {
  rawOffsetAtPoint,
  rawOffsetFromMap,
  rawPieces,
  unitIndexAtOffset,
  wordSpans,
  wordStart,
  planAtOffset,
} from "../src/reading-plan.js";

function hasLoneSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
      index += 1;
    } else if (code >= 0xDC00 && code <= 0xDFFF) {
      return true;
    }
  }
  return false;
}

test("long rendered sentences are split into distinct source ranges", () => {
  const text = "word ".repeat(100);
  const pieces = rawPieces(text);
  assert.ok(pieces.length > 1);
  for (const piece of pieces) {
    assert.ok(piece.end > piece.start);
    assert.ok(piece.end - piece.start <= 260);
  }
  assert.equal(pieces[0].start, 0);
  assert.equal(pieces[pieces.length - 1].end, text.trimEnd().length);
  for (let index = 1; index < pieces.length; index += 1) {
    assert.ok(pieces[index].start >= pieces[index - 1].end);
  }
});

test("sentence punctuation keeps its own range", () => {
  const text = "First sentence. Second sentence. Third sentence.";
  const pieces = rawPieces(text);
  assert.deepEqual(pieces.map((piece) => text.slice(piece.start, piece.end)), [
    "First sentence.",
    "Second sentence.",
    "Third sentence.",
  ]);
});

test("repeated identical sentences keep distinct piece offsets", () => {
  const text = "Again. Again. Again.";
  const pieces = rawPieces(text);
  assert.deepEqual(pieces.map((piece) => text.slice(piece.start, piece.end)), [
    "Again.",
    "Again.",
    "Again.",
  ]);
  assert.equal(new Set(pieces.map((piece) => `${piece.start}:${piece.end}`)).size, pieces.length);
  for (let index = 1; index < pieces.length; index += 1) {
    assert.ok(pieces[index].start >= pieces[index - 1].end);
  }
});

test("newlines and list-style lines do not leak whitespace into ranges", () => {
  const text = "Line one\n\nLine two. Line three.";
  const pieces = rawPieces(text);
  assert.deepEqual(pieces.map((piece) => text.slice(piece.start, piece.end)), [
    "Line one",
    "Line two.",
    "Line three.",
  ]);
  for (const piece of pieces) {
    assert.doesNotMatch(text.slice(piece.start, piece.end), /^\s|\s$/u);
  }
});

test("long punctuation-heavy units never overlap or exceed the limit", () => {
  const text = "alpha, beta, gamma, delta, epsilon, zeta, eta, theta";
  const pieces = rawPieces(text, 18);
  assert.ok(pieces.length > 1);
  let previousEnd = -1;
  for (const piece of pieces) {
    const value = text.slice(piece.start, piece.end);
    assert.ok(piece.end > piece.start);
    assert.ok(piece.end - piece.start <= 18);
    assert.ok(piece.start >= previousEnd);
    assert.doesNotMatch(value, /^\s|\s$/u);
    previousEnd = piece.end;
  }
  assert.equal(pieces[pieces.length - 1].end, text.length);
});

test("an unbroken token is cut on a grapheme boundary", () => {
  const emoji = "📚".repeat(23);
  const text = `${emoji} done`;
  const pieces = rawPieces(text, 9);
  assert.ok(pieces.length > 1);
  for (const piece of pieces) {
    const value = text.slice(piece.start, piece.end);
    assert.ok(value.length > 0);
    assert.equal(hasLoneSurrogate(value), false, `lone surrogate in ${JSON.stringify(value)}`);
  }
  // A single surrogate pair is longer than a one-code-unit budget; it must
  // still be kept whole rather than split across pieces.
  for (const piece of rawPieces("😀".repeat(5), 1)) {
    assert.equal(piece.end - piece.start, 2);
  }
});

test("word spans and word-start lookup use absolute raw offsets", () => {
  const text = "Repeat repeat REPEAT.";
  assert.deepEqual(wordSpans(text), [
    { start: 0, end: 6 },
    { start: 7, end: 13 },
    { start: 14, end: 20 },
  ]);
  assert.deepEqual(wordSpans(text, 7, 19), [
    { start: 7, end: 13 },
    { start: 14, end: 19 },
  ]);
  assert.equal(wordStart({ raw: "Hello, world" }, 3), 0);
  assert.equal(wordStart({ raw: "Hello, world" }, 9), 7);
  assert.equal(wordStart({ raw: "don't stop" }, 4), 0);
  assert.equal(wordStart({ raw: "x-y" }, 3), 0);
  assert.equal(wordStart(null, 0), null);
});

function planFor(raw, texts = null, block = { id: "paragraph" }) {
  const values = texts ?? (raw.match(/[^.!?]+[.!?]+/gu) ?? [raw]).map((text) => text.trim());
  let cursor = 0;
  const units = values.map((text, index) => {
    const rawStart = raw.indexOf(text, cursor);
    const rawEnd = rawStart + text.length;
    cursor = rawEnd;
    return {
      block, text, index, start: 0,
      rawStart, rawEnd,
      range: null,
      wordRanges: [],
    };
  });
  return {
    title: "test",
    messages: [],
    sentences: [...values],
    units,
    unitsByBlock: new Map([[block, units]]),
    rawByBlock: new Map([[block, { raw, map: [] }]]),
    blocks: [block],
    indexByBlock: new Map([[block, 0]]),
  };
}

test("plan boundaries advance at rawEnd and never jump to block start", () => {
  const raw = "First sentence. Second sentence. Third sentence.";
  const plan = planFor(raw, ["First sentence.", "Second sentence.", "Third sentence."]);
  const [first, second, third] = plan.units;

  assert.equal(unitIndexAtOffset(plan, first.block, first.rawEnd - 1), 0);
  assert.equal(unitIndexAtOffset(plan, first.block, first.rawEnd), 1);
  assert.equal(unitIndexAtOffset(plan, first.block, first.rawEnd + 1), 1);
  assert.equal(unitIndexAtOffset(plan, first.block, second.rawEnd - 1), 1);
  assert.equal(unitIndexAtOffset(plan, first.block, second.rawEnd), 2);
  assert.equal(unitIndexAtOffset(plan, first.block, second.rawEnd + 1), 2);
  assert.equal(unitIndexAtOffset(plan, first.block, third.rawEnd), 2);
  assert.equal(unitIndexAtOffset(plan, first.block, raw.length + 10), 2);

  const atFirstEnd = planAtOffset(plan, first.block, first.rawEnd);
  assert.equal(atFirstEnd.index, 1);
  assert.equal(atFirstEnd.plan.units[1].rawStart, second.rawStart);
  const atLastEnd = planAtOffset(plan, first.block, third.rawEnd);
  assert.equal(atLastEnd.index, 2);
  assert.notEqual(atLastEnd.index, 0);
  const afterLast = planAtOffset(plan, first.block, raw.length + 50);
  assert.equal(afterLast.index, 2);
});

test("a unit ending in a word still advances at rawEnd", () => {
  const raw = "alphabetagammadelta";
  const block = { id: "word-run" };
  const plan = {
    ...planFor(raw, ["alpha", "beta", "gamma", "delta"], block),
    units: [
      { block, text: "alpha", index: 0, start: 0, rawStart: 0, rawEnd: 5, range: null, wordRanges: [] },
      { block, text: "beta", index: 1, start: 0, rawStart: 5, rawEnd: 9, range: null, wordRanges: [] },
    ],
    sentences: ["alpha", "beta"],
  };
  assert.equal(unitIndexAtOffset(plan, block, 4), 0);
  assert.equal(unitIndexAtOffset(plan, block, 5), 1);
  assert.equal(planAtOffset(plan, block, 5).index, 1);
});

test("word clicks slice the current unit and start at the clicked word", () => {
  const raw = "First sentence. Second sentence. Third sentence.";
  const plan = planFor(raw, ["First sentence.", "Second sentence.", "Third sentence."]);
  const block = plan.units[0].block;
  const second = plan.units[1];
  const at = raw.indexOf("sentence", second.rawStart);
  assert.ok(at > second.rawStart);

  const sliced = planAtOffset(plan, block, at + 2);
  assert.equal(sliced.index, 1);
  assert.notEqual(sliced.plan.units[1], second);
  assert.equal(sliced.plan.units[1].rawStart, at);
  assert.equal(sliced.plan.units[1].rawEnd, second.rawEnd);
  assert.equal(sliced.plan.units[1].text, "sentence.");
  assert.equal(sliced.plan.sentences[1], "sentence.");
  assert.equal(sliced.plan.units[0], plan.units[0]);
  assert.equal(sliced.plan.unitsByBlock.get(block)[1], sliced.plan.units[1]);
  assert.equal(sliced.plan.unitsByBlock.get(block)[0], plan.units[0]);

  const startOfUnit = planAtOffset(plan, block, second.rawStart);
  assert.equal(startOfUnit.index, 1);
  assert.equal(startOfUnit.plan.units[1], second);
});

test("caret offsets map through the accepted text map, not text-node sums", () => {
  const nodeA = { nodeValue: "Hello " };
  const nodeB = { nodeValue: "world" };
  const map = [
    ...Array.from(nodeA.nodeValue).map((_, offset) => ({ node: nodeA, offset })),
    ...Array.from(nodeB.nodeValue).map((_, offset) => ({ node: nodeB, offset })),
  ];
  const info = { raw: "Hello world", map };
  assert.equal(rawOffsetFromMap(info, nodeA, 3), 3);
  assert.equal(rawOffsetFromMap(info, nodeB, 2), 8);
  assert.equal(rawOffsetFromMap(info, nodeB, nodeB.nodeValue.length), 11);
  assert.equal(rawOffsetFromMap({ raw: "", map: [] }, nodeA, 0), null);

  const block = { contains: (node) => node === nodeA || node === nodeB };
  nodeA.nodeType = 3;
  nodeB.nodeType = 3;
  const plan = { rawByBlock: new Map([[block, info]]) };
  assert.equal(rawOffsetAtPoint(plan, block, nodeB, 2), 8);
  assert.equal(rawOffsetAtPoint(plan, block, { nodeType: 3, nodeValue: "x" }, 0), null);
});

test("end-of-line and <br> carets advance to the next mapped text", () => {
  const nodeA = { nodeValue: "Line one" };
  const nodeB = { nodeValue: "Line two." };
  const map = [
    ...Array.from(nodeA.nodeValue).map((_, offset) => ({ node: nodeA, offset })),
    { node: nodeA, offset: nodeA.nodeValue.length - 1 },
    ...Array.from(nodeB.nodeValue).map((_, offset) => ({ node: nodeB, offset })),
  ];
  const info = { raw: "Line one\nLine two.", map };
  assert.equal(rawOffsetFromMap(info, nodeA, 7), 7);
  assert.equal(rawOffsetFromMap(info, nodeA, 8), 9);
  assert.equal(rawOffsetFromMap(info, nodeB, 0), 9);

  const plan = planFor(info.raw, ["Line one", "Line two."]);
  const block = plan.units[0].block;
  plan.rawByBlock.set(block, info);
  assert.equal(unitIndexAtOffset(plan, block, 8), 1);
  assert.equal(unitIndexAtOffset(plan, block, 9), 1);
  assert.equal(planAtOffset(plan, block, 9).index, 1);
});
