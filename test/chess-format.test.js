const test = require("node:test");
const assert = require("node:assert/strict");

test("Chess history uses persisted ply numbers and colors for partial pages", async () => {
  const { formatMoveHistory } = await import("../site/js/chess-format.mjs");
  assert.deepEqual(formatMoveHistory([
    { ply: 50, color: "black", san: "Nf6" },
    { ply: 51, color: "white", san: "Re1" },
    { ply: 52, color: "black", san: "b5" }
  ]), ["25... Nf6", "26. Re1 b5"]);
});

test("Chess history refresh merges new pages without dropping loaded older moves", async () => {
  const { mergeMoveHistory } = await import("../site/js/chess-format.mjs");
  const older = { id: "move-1", ply: 1, color: "white", san: "e4" };
  const recent = { id: "move-101", ply: 101, color: "white", san: "Nf3" };
  assert.deepEqual(
    mergeMoveHistory([older, recent], [recent, { id: "move-102", ply: 102, color: "black", san: "Nf6" }]),
    [older, recent, { id: "move-102", ply: 102, color: "black", san: "Nf6" }]
  );
});
