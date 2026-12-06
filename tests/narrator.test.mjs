import test from "node:test";
import assert from "node:assert/strict";
import { Narrator } from "../src/reader/narrator.js";

function makeNarrator() {
  const engine = { duration: 10, currentOffset: () => 8, pause: () => 8 };
  const narrator = new Narrator({
    ctx: {},
    engine,
    getSettings: () => ({ characterId: "kasane-teto" }),
    getVoiceState: () => ({}),
    onEvent: () => {},
  });
  narrator.sentences = ["one two three four five"];
  narrator.index = 0;
  narrator.state = "playing";
  return narrator;
}

test("word seek moves backward by an estimated word duration", async () => {
  const narrator = makeNarrator();
  const played = [];
  narrator.play = async (index, offset) => { played.push([index, offset]); };
  narrator.seekWords(-2);
  assert.deepEqual(played, [[0, 4]]);
});

test("word seek past the start moves to the previous sentence", async () => {
  const narrator = makeNarrator();
  narrator.index = 1;
  narrator.sentences = ["first sentence", "one two three four five"];
  narrator.engine.currentOffset = () => 1;
  const played = [];
  narrator.play = async (index, offset) => { played.push([index, offset]); };
  narrator.seekWords(-3);
  assert.deepEqual(played, [[0, 0]]);
});

test("concurrent requests for one sentence share a single TTS call", async () => {
  let calls = 0;
  const narrator = new Narrator({
    ctx: { call: async () => { calls += 1; await new Promise((r) => setTimeout(r, 20)); return { audioBase64: "YQ==", mime: "audio/mpeg" }; } },
    engine: { decodeBase64: async () => ({ duration: 1 }) },
    getSettings: () => ({ characterId: "kasane-teto", edgeVoice: "en-US-AvaNeural" }),
    getVoiceState: () => ({}),
    onEvent: () => {},
  });
  narrator.sentences = ["one sentence"];
  await Promise.all([narrator.bufferFor(0), narrator.bufferFor(0)]);
  assert.equal(calls, 1);
});

test("fallback audio is not cached under the requested voice key", async () => {
  let calls = 0;
  const narrator = new Narrator({
    ctx: { call: async () => { calls += 1; return { audioBase64: "YQ==", mime: "audio/mpeg", fallbackReason: "Fish failed" }; } },
    engine: { decodeBase64: async () => ({ duration: 1 }) },
    getSettings: () => ({ characterId: "kasane-teto", edgeVoice: "en-US-AvaNeural", engine: "fish" }),
    getVoiceState: () => ({}),
    onEvent: () => {},
  });
  narrator.sentences = ["one sentence"];
  await narrator.bufferFor(0);
  await narrator.bufferFor(0);
  assert.equal(calls, 2);
});
