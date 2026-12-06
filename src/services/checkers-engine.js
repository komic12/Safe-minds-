const SIZE = 8;
const EMPTY = "";

class CheckersRuleError extends Error {
  constructor(message) {
    super(message);
    this.name = "CheckersRuleError";
    this.code = "illegal_move";
  }
}

function assertBoard(board) {
  if (
    !Array.isArray(board) ||
    board.length !== SIZE * SIZE ||
    board.some(piece => !["", "r", "R", "b", "B"].includes(piece))
  ) {
    throw new TypeError("The Checkers board state is invalid.");
  }
}

function squareIndex(row, col) {
  return row * SIZE + col;
}

function isInside(row, col) {
  return row >= 0 && row < SIZE && col >= 0 && col < SIZE;
}

function colorOf(piece) {
  return piece.toLowerCase();
}

function directionsForMove(piece) {
  if (piece === "R" || piece === "B") return [-1, 1];
  return [colorOf(piece) === "r" ? -1 : 1];
}

function createInitialBoard() {
  const board = Array(SIZE * SIZE).fill(EMPTY);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < SIZE; col++) {
      if ((row + col) % 2 === 1) board[squareIndex(row, col)] = "b";
    }
  }
  for (let row = 5; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      if ((row + col) % 2 === 1) board[squareIndex(row, col)] = "r";
    }
  }
  return board;
}

function captureMovesForPiece(board, row, col, piece) {
  const color = colorOf(piece);
  const moves = [];
  for (const rowDelta of directionsForMove(piece)) {
    for (const colDelta of [-1, 1]) {
      const jumpedRow = row + rowDelta;
      const jumpedCol = col + colDelta;
      const targetRow = row + rowDelta * 2;
      const targetCol = col + colDelta * 2;
      if (!isInside(targetRow, targetCol) || !isInside(jumpedRow, jumpedCol)) continue;
      const jumpedPiece = board[squareIndex(jumpedRow, jumpedCol)];
      if (
        jumpedPiece &&
        colorOf(jumpedPiece) !== color &&
        board[squareIndex(targetRow, targetCol)] === EMPTY
      ) {
        moves.push({
          from: { row, col },
          to: { row: targetRow, col: targetCol },
          captured: { row: jumpedRow, col: jumpedCol }
        });
      }
    }
  }
  return moves;
}

function getLegalMoves(board, turn, forcedPiece = null) {
  assertBoard(board);
  if (!["r", "b"].includes(turn)) {
    throw new TypeError("The Checkers turn is invalid.");
  }

  const captures = [];
  const regularMoves = [];
  const startRow = forcedPiece ? forcedPiece.row : 0;
  const endRow = forcedPiece ? forcedPiece.row + 1 : SIZE;
  const startCol = forcedPiece ? forcedPiece.col : 0;
  const endCol = forcedPiece ? forcedPiece.col + 1 : SIZE;

  for (let row = startRow; row < endRow; row++) {
    for (let col = startCol; col < endCol; col++) {
      const piece = board[squareIndex(row, col)];
      if (!piece || colorOf(piece) !== turn) continue;

      const pieceCaptures = captureMovesForPiece(board, row, col, piece);
      captures.push(...pieceCaptures);
      if (forcedPiece) continue;

      for (const rowDelta of directionsForMove(piece)) {
        for (const colDelta of [-1, 1]) {
          const targetRow = row + rowDelta;
          const targetCol = col + colDelta;
          if (
            isInside(targetRow, targetCol) &&
            board[squareIndex(targetRow, targetCol)] === EMPTY
          ) {
            regularMoves.push({
              from: { row, col },
              to: { row: targetRow, col: targetCol },
              captured: null
            });
          }
        }
      }
    }
  }

  if (captures.length) return captures;
  return forcedPiece ? [] : regularMoves;
}

function applyMove(state, move) {
  const { board, turn, forcedPiece = null } = state;
  const legalMoves = getLegalMoves(board, turn, forcedPiece);
  const selected = legalMoves.find(candidate =>
    candidate.from.row === move?.from?.row &&
    candidate.from.col === move?.from?.col &&
    candidate.to.row === move?.to?.row &&
    candidate.to.col === move?.to?.col
  );
  if (!selected) {
    throw new CheckersRuleError("That move is not legal.");
  }

  const nextBoard = board.slice();
  const sourceIndex = squareIndex(selected.from.row, selected.from.col);
  const destinationIndex = squareIndex(selected.to.row, selected.to.col);
  const originalPiece = nextBoard[sourceIndex];
  let movedPiece = originalPiece;
  nextBoard[sourceIndex] = EMPTY;
  if (selected.captured) {
    nextBoard[squareIndex(selected.captured.row, selected.captured.col)] = EMPTY;
  }

  let promoted = false;
  if (originalPiece === "r" && selected.to.row === 0) {
    movedPiece = "R";
    promoted = true;
  } else if (originalPiece === "b" && selected.to.row === SIZE - 1) {
    movedPiece = "B";
    promoted = true;
  }
  nextBoard[destinationIndex] = movedPiece;

  const opponent = turn === "r" ? "b" : "r";
  let nextTurn = opponent;
  let nextForcedPiece = null;
  let turnCompleted = true;
  if (selected.captured && !promoted) {
    const nextCaptures = captureMovesForPiece(
      nextBoard,
      selected.to.row,
      selected.to.col,
      movedPiece
    );
    if (nextCaptures.length) {
      nextTurn = turn;
      nextForcedPiece = selected.to;
      turnCompleted = false;
    }
  }

  const opponentPiecesRemain = nextBoard.some(piece => piece && colorOf(piece) === opponent);
  let outcome = null;
  if (!opponentPiecesRemain) {
    outcome = { status: "completed", winnerColor: turn, reason: "no_pieces" };
  } else if (turnCompleted && getLegalMoves(nextBoard, opponent).length === 0) {
    outcome = { status: "completed", winnerColor: turn, reason: "no_legal_moves" };
  }

  return {
    board: nextBoard,
    turn: nextTurn,
    forcedPiece: nextForcedPiece,
    turnCompleted,
    captured: selected.captured,
    promoted,
    movedPiece: originalPiece,
    outcome
  };
}

function positionKey(board, turn) {
  assertBoard(board);
  if (!["r", "b"].includes(turn)) throw new TypeError("The Checkers turn is invalid.");
  return `${turn}:${board.join(".")}`;
}

function drawReason(repetitionCount, noProgressPlyCount, kingOnlyPosition) {
  if (repetitionCount >= 3) return "threefold_repetition";
  if (kingOnlyPosition && noProgressPlyCount >= 80) return "no_progress";
  return null;
}

module.exports = {
  CheckersRuleError,
  applyMove,
  createInitialBoard,
  drawReason,
  getLegalMoves,
  positionKey
};
