import test from "node:test";
import assert from "node:assert/strict";
import { rawPieces } from "../src/reading-plan.js";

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
