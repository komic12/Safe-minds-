const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ChessRuleError,
  applyChessMove,
  boardFromGame,
  chessAutomaticRepetitionReason,
  createChessGame,
  positionKey,
  restoreChessGame
} = require("../src/services/chess-engine");

function play(game, from, to, promotion) {
  return applyChessMove(game, { from, to, ...(promotion ? { promotion } : {}) });
}

test("the initial position has all six piece types for both players", () => {
  const game = createChessGame();
  const board = boardFromGame(game);
  assert.equal(board.length, 64);
  assert.equal(board.filter(piece => piece === "P").length, 8);
  assert.equal(board.filter(piece => piece === "p").length, 8);
  assert.equal(game.moves().length, 20);
});

test("legal rules prevent wrong-side moves, illegal geometry and leaving the king in check", () => {
  const game = createChessGame();
  assert.throws(() => play(game, "a7", "a6"), ChessRuleError);
  assert.throws(() => play(game, "a2", "a5"), ChessRuleError);

  const pinned = createChessGame("4r1k1/8/8/8/8/8/4R3/4K3 w - - 0 1");
  assert.throws(() => play(pinned, "e2", "f2"), ChessRuleError);
});

test("check and checkmate are detected from server-applied moves", () => {
  const game = createChessGame();
  play(game, "f2", "f3");
  play(game, "e7", "e5");
  play(game, "g2", "g4");
  const mate = play(game, "d8", "h4");
  assert.deepEqual(mate.outcome, {
    status: "completed",
    winnerColor: "b",
    reason: "checkmate"
  });
  assert.equal(game.isCheckmate(), true);
});

test("castling is legal only when permitted by the full position", () => {
  const open = createChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  const castle = play(open, "e1", "g1");
  assert.equal(castle.flags.includes("k"), true);
  assert.equal(open.get("f1").type, "r");

  const blocked = createChessGame();
  assert.throws(() => play(blocked, "e1", "g1"), ChessRuleError);
});

test("en passant captures the passed pawn and records its square", () => {
  const game = createChessGame();
  for (const [from, to] of [
    ["e2", "e4"],
    ["a7", "a6"],
    ["e4", "e5"],
    ["d7", "d5"]
  ]) play(game, from, to);
  const capture = play(game, "e5", "d6");
  assert.deepEqual(capture.captured, { row: 3, col: 3 });
  assert.equal(capture.flags.includes("e"), true);
  assert.equal(boardFromGame(game)[3 * 8 + 3], "");
});

test("promotion requires an explicit valid piece and supports all four choices", () => {
  for (const promotion of ["q", "r", "b", "n"]) {
    const game = createChessGame("7k/P7/8/8/8/8/8/7K w - - 0 1");
    const result = play(game, "a7", "a8", promotion);
    assert.equal(result.promotion, promotion);
    assert.equal(game.get("a8").type, promotion);
  }

  const game = createChessGame("7k/P7/8/8/8/8/8/7K w - - 0 1");
  assert.throws(
    () => play(game, "a7", "a8"),
    error => error.code === "promotion_required"
  );
  assert.throws(
    () => play(createChessGame(), "e2", "e4", "q"),
    error => error.code === "invalid_promotion"
  );
});

test("stalemate and insufficient material are automatic, while FIDE move-count draws use the correct thresholds", () => {
  const stalemate = createChessGame("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
  assert.equal(stalemate.isStalemate(), true);
  const insufficient = createChessGame("7k/8/8/8/8/8/8/K7 w - - 0 1");
  assert.equal(insufficient.isInsufficientMaterial(), true);

  const fiftyMove = createChessGame("7k/8/8/8/8/8/8/KR6 w - - 99 50");
  const fiftyResult = play(fiftyMove, "b1", "b2");
  assert.equal(fiftyResult.outcome, null);

  const seventyFiveMove = createChessGame("7k/8/8/8/8/8/8/KR6 w - - 149 76");
  const automaticResult = play(seventyFiveMove, "b1", "b2");
  assert.deepEqual(automaticResult.outcome, {
    status: "draw",
    winnerColor: null,
    reason: "seventyfive_move_rule"
  });

  const checkmateAtThreshold = createChessGame("7k/8/5KQ1/8/8/8/8/8 w - - 149 76");
  const mateResult = play(checkmateAtThreshold, "g6", "g7");
  assert.equal(mateResult.outcome.reason, "checkmate");

  const repetition = createChessGame();
  const cycle = [["g1", "f3"], ["g8", "f6"], ["f3", "g1"], ["f6", "g8"]];
  for (let count = 0; count < 2; count++) {
    for (const [from, to] of cycle) play(repetition, from, to);
  }
  assert.equal(repetition.isThreefoldRepetition(), true);
  const restored = restoreChessGame(repetition.fen(), repetition.pgn());
  assert.equal(restored.isThreefoldRepetition(), true);
  assert.equal(chessAutomaticRepetitionReason(4), null);
  assert.equal(chessAutomaticRepetitionReason(5), "fivefold_repetition");
  assert.equal(positionKey(repetition.fen()).split(" ").length, 4);
});
