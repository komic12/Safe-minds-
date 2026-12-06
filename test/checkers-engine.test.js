const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CheckersRuleError,
  applyMove,
  createInitialBoard,
  drawReason,
  getLegalMoves,
  positionKey
} = require("../src/services/checkers-engine");

function boardWith(pieces) {
  const board = Array(64).fill("");
  for (const [row, col, piece] of pieces) board[row * 8 + col] = piece;
  return board;
}

function move(fromRow, fromCol, toRow, toCol) {
  return {
    from: { row: fromRow, col: fromCol },
    to: { row: toRow, col: toCol }
  };
}

test("initial board contains twelve pieces per side on playable squares", () => {
  const board = createInitialBoard();
  assert.equal(board.length, 64);
  assert.equal(board.filter(piece => piece === "r").length, 12);
  assert.equal(board.filter(piece => piece === "b").length, 12);
  assert.equal(getLegalMoves(board, "r").length, 7);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      if ((row + col) % 2 === 0) assert.equal(board[row * 8 + col], "");
    }
  }
});

test("men move forward, captures are mandatory, and turns are enforced", () => {
  const board = boardWith([
    [5, 0, "r"],
    [5, 4, "r"],
    [4, 1, "b"]
  ]);
  const legal = getLegalMoves(board, "r");
  assert.deepEqual(legal, [{
    from: { row: 5, col: 0 },
    to: { row: 3, col: 2 },
    captured: { row: 4, col: 1 }
  }]);

  assert.throws(
    () => applyMove({ board, turn: "b" }, move(5, 0, 4, 1)),
    CheckersRuleError
  );
  assert.throws(
    () => applyMove({ board, turn: "r" }, move(5, 4, 4, 3)),
    CheckersRuleError
  );
});

test("men cannot capture backward", () => {
  const board = boardWith([
    [3, 2, "r"],
    [4, 3, "b"]
  ]);
  assert.deepEqual(getLegalMoves(board, "r"), [
    {
      from: { row: 3, col: 2 },
      to: { row: 2, col: 1 },
      captured: null
    },
    {
      from: { row: 3, col: 2 },
      to: { row: 2, col: 3 },
      captured: null
    }
  ]);
  assert.throws(
    () => applyMove({ board, turn: "r" }, move(3, 2, 5, 4)),
    CheckersRuleError
  );
});

test("a capturing piece must continue a multiple jump before the turn changes", () => {
  const board = boardWith([
    [5, 0, "r"],
    [4, 1, "b"],
    [2, 3, "b"]
  ]);
  const first = applyMove({ board, turn: "r" }, move(5, 0, 3, 2));
  assert.equal(first.turn, "r");
  assert.equal(first.turnCompleted, false);
  assert.deepEqual(first.forcedPiece, { row: 3, col: 2 });
  assert.equal(first.board[4 * 8 + 1], "");

  const continuationMoves = getLegalMoves(first.board, first.turn, first.forcedPiece);
  assert.deepEqual(continuationMoves.map(item => item.to), [{ row: 1, col: 4 }]);
  const second = applyMove(first, move(3, 2, 1, 4));
  assert.equal(second.turn, "b");
  assert.equal(second.turnCompleted, true);
  assert.equal(second.board[2 * 8 + 3], "");
  assert.deepEqual(second.outcome, {
    status: "completed",
    winnerColor: "r",
    reason: "no_pieces"
  });
});

test("men promote to kings and kings can move in both diagonal directions", () => {
  const board = boardWith([[1, 2, "r"], [3, 4, "b"]]);
  const promoted = applyMove({ board, turn: "r" }, move(1, 2, 0, 1));
  assert.equal(promoted.board[1], "R");
  assert.equal(promoted.promoted, true);
  assert.equal(promoted.turn, "b");

  const kingMoves = getLegalMoves(promoted.board, "r");
  assert.deepEqual(
    kingMoves.map(item => item.to).sort((a, b) => a.row - b.row || a.col - b.col),
    [{ row: 1, col: 0 }, { row: 1, col: 2 }]
  );
  assert.equal(positionKey(promoted.board, "b").startsWith("b:"), true);
});

test("a player with no remaining legal moves loses", () => {
  const board = boardWith([
    [0, 1, "b"],
    [1, 0, "r"],
    [1, 2, "r"],
    [2, 3, "r"],
    [2, 5, "r"]
  ]);
  assert.equal(getLegalMoves(board, "b").length, 0);
  const result = applyMove({ board, turn: "r" }, move(2, 5, 1, 6));
  assert.deepEqual(result.outcome, {
    status: "completed",
    winnerColor: "r",
    reason: "no_legal_moves"
  });
});

test("threefold repetition and 40 king-moves-per-player no-progress draws use exact thresholds", () => {
  assert.equal(drawReason(2, 79, true), null);
  assert.equal(drawReason(3, 0, false), "threefold_repetition");
  assert.equal(drawReason(1, 79, true), null);
  assert.equal(drawReason(2, 80, true), "no_progress");
  assert.equal(drawReason(1, 80, false), null);
  assert.equal(drawReason(1, 80, true), "no_progress");
});
