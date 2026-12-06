export function formatMoveHistory(moves) {
  const turns = new Map();
  for (const move of moves) {
    const number = Math.ceil(move.ply / 2);
    const turn = turns.get(number) || { number, white: null, black: null };
    turn[move.color] = move;
    turns.set(number, turn);
  }

  return [...turns.values()]
    .sort((first, second) => first.number - second.number)
    .map(turn => turn.white
      ? `${turn.number}. ${turn.white.san || "—"}${turn.black ? ` ${turn.black.san || "—"}` : ""}`
      : `${turn.number}... ${turn.black?.san || "—"}`);
}

export function mergeMoveHistory(currentMoves, newMoves) {
  const moves = new Map();
  for (const move of [...currentMoves, ...newMoves]) {
    moves.set(move.id || `${move.ply}:${move.color}`, move);
  }
  return [...moves.values()].sort((first, second) => first.ply - second.ply);
}
