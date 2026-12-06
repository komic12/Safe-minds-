const { Chess } = require("chess.js");

const STARTING_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const PROMOTIONS = ["q", "r", "b", "n"];

class ChessRuleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ChessRuleError";
    this.code = code;
  }
}

function createChessGame(fen = STARTING_FEN) {
  try {
    return new Chess(fen);
  } catch {
    throw new TypeError("The Chess position is invalid.");
  }
}

function restoreChessGame(fen, pgn) {
  if (!pgn) return createChessGame(fen || STARTING_FEN);
  try {
    const game = new Chess();
    game.loadPgn(pgn);
    if (game.fen() !== fen) {
      throw new TypeError("The saved Chess history does not match the current position.");
    }
    return game;
  } catch (error) {
    if (error instanceof TypeError && error.message.includes("saved Chess history")) {
      throw error;
    }
    throw new TypeError("The saved Chess history is invalid.");
  }
}

function positionKey(fen) {
  if (typeof fen !== "string") throw new TypeError("The Chess position is invalid.");
  const fields = fen.trim().split(/\s+/);
  if (fields.length !== 6) throw new TypeError("The Chess position is invalid.");
  return fields.slice(0, 4).join(" ");
}

function boardFromGame(game) {
  return game.board().flat().map(piece => {
    if (!piece) return "";
    return piece.color === "w" ? piece.type.toUpperCase() : piece.type;
  });
}

function squareCoordinates(square) {
  if (!/^[a-h][1-8]$/.test(square)) {
    throw new TypeError("The Chess square is invalid.");
  }
  return {
    row: 8 - Number(square[1]),
    col: square.charCodeAt(0) - 97
  };
}

function applyChessMove(game, input) {
  if (
    !input ||
    typeof input.from !== "string" ||
    typeof input.to !== "string" ||
    !/^[a-h][1-8]$/.test(input.from) ||
    !/^[a-h][1-8]$/.test(input.to) ||
    (input.promotion !== undefined && !PROMOTIONS.includes(input.promotion))
  ) {
    throw new ChessRuleError("invalid_move", "The Chess move is invalid.");
  }

  const piece = game.get(input.from);
  const reachesLastRank = piece?.type === "p" &&
    ((piece.color === "w" && input.to[1] === "8") ||
      (piece.color === "b" && input.to[1] === "1"));
  if (reachesLastRank && !input.promotion) {
    throw new ChessRuleError("promotion_required", "Choose a piece for pawn promotion.");
  }
  if (!reachesLastRank && input.promotion) {
    throw new ChessRuleError("invalid_promotion", "Promotion is only valid on the last rank.");
  }

  let move;
  try {
    move = game.move({
      from: input.from,
      to: input.to,
      ...(input.promotion ? { promotion: input.promotion } : {})
    });
  } catch {
    throw new ChessRuleError("illegal_move", "That Chess move is not legal.");
  }

  const fen = game.fen();
  let outcome = null;
  if (game.isCheckmate()) {
    outcome = {
      status: "completed",
      winnerColor: game.turn() === "w" ? "b" : "w",
      reason: "checkmate"
    };
  } else if (game.isStalemate()) {
    outcome = { status: "draw", winnerColor: null, reason: "stalemate" };
  } else if (game.isInsufficientMaterial()) {
    outcome = { status: "draw", winnerColor: null, reason: "insufficient_material" };
  } else if (Number(fen.split(" ")[4]) >= 150) {
    outcome = { status: "draw", winnerColor: null, reason: "seventyfive_move_rule" };
  }

  let captured = null;
  if (move.captured) {
    const destination = squareCoordinates(move.to);
    captured = move.flags.includes("e")
      ? { row: destination.row + (move.color === "w" ? 1 : -1), col: destination.col }
      : destination;
  }

  return {
    fen,
    pgn: game.pgn(),
    board: boardFromGame(game),
    turn: game.turn() === "w" ? "r" : "b",
    currentTurn: game.turn(),
    positionKey: positionKey(fen),
    san: move.san,
    uci: `${move.from}${move.to}${move.promotion || ""}`,
    from: squareCoordinates(move.from),
    to: squareCoordinates(move.to),
    captured,
    promotion: move.promotion || null,
    promoted: Boolean(move.promotion),
    flags: move.flags,
    check: game.isCheck(),
    outcome
  };
}

function chessAutomaticRepetitionReason(repetitionCount) {
  return repetitionCount >= 5 ? "fivefold_repetition" : null;
}

module.exports = {
  ChessRuleError,
  STARTING_FEN,
  applyChessMove,
  boardFromGame,
  chessAutomaticRepetitionReason,
  createChessGame,
  positionKey,
  restoreChessGame,
  squareCoordinates
};
