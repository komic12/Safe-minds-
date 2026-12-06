import { apiRequest, getSafeErrorMessage } from "./api.js";
import { dashboardReady, searchMembers } from "./dashboard-common.js";
import { formatMoveHistory, mergeMoveHistory } from "./chess-format.mjs";

const PIECES = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟"
};
const PROMOTIONS = ["q", "r", "b", "n"];
const PROMOTION_LABELS = { q: "Queen", r: "Rook", b: "Bishop", n: "Knight" };

function node(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(text, className = "action light") {
  const element = node("button", className, text);
  element.type = "button";
  return element;
}

function empty(container, message) {
  container.replaceChildren(node("div", "empty-state", message));
}

function initials(name) {
  return (name || "Member").trim().split(/\s+/).slice(0, 2)
    .map(part => part[0] || "").join("").toUpperCase();
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function displayReason(reason) {
  const labels = {
    checkmate: "Checkmate",
    stalemate: "Stalemate",
    insufficient_material: "Draw by insufficient material",
    threefold_repetition: "Draw by threefold repetition",
    fifty_move_rule: "Draw by the fifty-move rule",
    fivefold_repetition: "Draw by fivefold repetition",
    seventyfive_move_rule: "Draw by the 75-move rule",
    agreement: "Draw by agreement",
    resignation: "Resignation"
  };
  return labels[reason] || (reason ? reason.replaceAll("_", " ") : "Match complete");
}

function squareCoordinates(square) {
  return { row: 8 - Number(square[1]), col: square.charCodeAt(0) - 97 };
}

function coordinatesToSquare(row, col) {
  return `${String.fromCharCode(97 + col)}${8 - row}`;
}

function initializeChess(root, { user, socket }) {
  const ui = {
    message: root.querySelector("[data-chess-message]"),
    connection: root.querySelector("[data-chess-connection]"),
    lobby: root.querySelector("[data-chess-lobby]"),
    queue: root.querySelector("[data-chess-queue]"),
    matchmake: root.querySelector("[data-chess-matchmake]"),
    search: root.querySelector("[data-chess-search]"),
    searchResults: root.querySelector("[data-chess-search-results]"),
    incoming: root.querySelector("[data-chess-incoming]"),
    outgoing: root.querySelector("[data-chess-outgoing]"),
    active: root.querySelector("[data-chess-active]"),
    history: root.querySelector("[data-chess-history]"),
    leaderboard: root.querySelector("[data-chess-leaderboard]"),
    match: root.querySelector("[data-chess-match]"),
    back: root.querySelector("[data-chess-back]"),
    turn: root.querySelector("[data-chess-turn]"),
    timer: root.querySelector("[data-chess-timer]"),
    players: root.querySelector("[data-chess-players]"),
    board: root.querySelector("[data-chess-board]"),
    moves: root.querySelector("[data-chess-moves]"),
    movesMore: root.querySelector("[data-chess-moves-more]"),
    claimDraw: root.querySelector("[data-chess-draw-claim]"),
    offerDraw: root.querySelector("[data-chess-draw-offer]"),
    acceptDraw: root.querySelector("[data-chess-draw-accept]"),
    declineDraw: root.querySelector("[data-chess-draw-decline]"),
    cancelDraw: root.querySelector("[data-chess-draw-cancel]"),
    resign: root.querySelector("[data-chess-resign]"),
    rematch: root.querySelector("[data-chess-rematch]"),
    promotion: root.querySelector("[data-chess-promotion]"),
    promotionOptions: root.querySelector("[data-chess-promotion-options]"),
    promotionCancel: root.querySelector("[data-chess-promotion-cancel]")
  };
  const state = {
    user,
    socket,
    match: null,
    moves: [],
    movesHasMore: false,
    movesCursor: null,
    movesFullyLoaded: false,
    loadingOlderMoves: false,
    selected: null,
    pendingPromotion: null,
    queue: null,
    timer: null,
    refreshTimer: null,
    searchTimer: null,
    searchVersion: 0,
    activeSocketMatch: null
  };

  function announce(message, isError = false) {
    ui.message.textContent = message;
    ui.message.classList.toggle("is-error", isError);
    ui.message.hidden = !message;
  }

  function setConnection() {
    const connected = socket?.connected === true;
    ui.connection.textContent = connected ? "Connected" : "Reconnecting...";
    ui.connection.classList.toggle("is-online", connected);
    ui.connection.classList.toggle("is-offline", !connected);
  }

  function socketCommand(eventName, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!socket?.connected) {
        reject(new Error("Live connection unavailable. Reconnect before taking this action."));
        return;
      }
      const timeout = window.setTimeout(() => {
        reject(new Error("The server did not respond. Please try again."));
      }, 12000);
      socket.emit(eventName, payload, response => {
        window.clearTimeout(timeout);
        if (response?.ok) resolve(response);
        else reject(new Error(response?.message || "The game action could not be completed."));
      });
    });
  }

  function setQueue(queue) {
    state.queue = queue;
    const waiting = queue?.status === "waiting";
    ui.queue.hidden = !waiting;
    ui.matchmake.textContent = waiting ? "Leave matchmaking" : "Find an opponent";
    ui.queue.replaceChildren();
    if (waiting) {
      ui.queue.append(
        node("span", "", `Searching for an opponent${queue.queuedAt ? ` since ${formatDate(queue.queuedAt)}` : ""}.`),
        button("Cancel search")
      );
      ui.queue.querySelector("button").addEventListener("click", leaveQueue);
    }
  }

  function playerForColor(match, color) {
    return match.players.find(player => player.color === color);
  }

  function renderChallenges(container, challenges, incoming) {
    if (!challenges.length) {
      empty(container, incoming ? "No incoming challenges." : "No sent challenges.");
      return;
    }
    container.replaceChildren();
    for (const challenge of challenges) {
      const person = incoming ? challenge.challenger : challenge.challenged;
      const row = node("article", "chess-list-row");
      const details = node("div");
      details.append(
        node("strong", "", person?.displayName || "Unavailable member"),
        node("span", "chess-meta", `Sent ${formatDate(challenge.createdAt)}${challenge.rematchOf ? " · Rematch" : ""}`)
      );
      const actions = node("div", "chess-row-actions");
      if (incoming) {
        const accept = button("Accept", "action");
        accept.addEventListener("click", () => respondToChallenge(challenge.id, "accept"));
        const decline = button("Decline");
        decline.addEventListener("click", () => respondToChallenge(challenge.id, "decline"));
        actions.append(accept, decline);
      } else {
        const cancel = button("Cancel challenge");
        cancel.addEventListener("click", () => respondToChallenge(challenge.id, "cancel"));
        actions.appendChild(cancel);
      }
      row.append(details, actions);
      container.appendChild(row);
    }
  }

  function renderActive(matches) {
    if (!matches.length) {
      empty(ui.active, "You have no active Chess matches.");
      return;
    }
    ui.active.replaceChildren();
    for (const match of matches) {
      const opponent = match.players.find(player => player.id !== user.id);
      const row = node("article", "chess-list-row");
      const details = node("div");
      details.append(
        node("strong", "", `Against ${opponent?.displayName || "Opponent"}`),
        node("span", "chess-meta", `${match.currentTurnUserId === user.id ? "Your turn" : "Opponent's turn"} · Started ${formatDate(match.startedAt)}`)
      );
      const resume = button("Resume match", "action");
      resume.addEventListener("click", () => openMatch(match.id));
      row.append(details, resume);
      ui.active.appendChild(row);
    }
  }

  function renderHistory(matches) {
    if (!matches.length) {
      empty(ui.history, "Your completed matches will appear here.");
      return;
    }
    ui.history.replaceChildren();
    for (const match of matches) {
      const opponent = match.players.find(player => player.id !== user.id);
      const result = match.status === "draw"
        ? "Draw"
        : match.winnerUserId === user.id ? "Victory" : "Defeat";
      const row = node("article", "chess-list-row");
      const details = node("div");
      details.append(
        node("strong", "", `${result} · ${opponent?.displayName || "Opponent"}`),
        node("span", "chess-meta", `${displayReason(match.resultReason)} · ${match.moveCount} plies · ${formatDate(match.completedAt || match.startedAt)}`)
      );
      const view = button("View match");
      view.addEventListener("click", () => openMatch(match.id));
      row.append(details, view);
      ui.history.appendChild(row);
    }
  }

  function renderLeaderboard(players) {
    if (!players.length) {
      empty(ui.leaderboard, "The leaderboard will appear after Chess matches are completed.");
      return;
    }
    const table = document.createElement("table");
    table.className = "chess-leaderboard";
    const head = document.createElement("thead");
    const headingRow = document.createElement("tr");
    for (const title of ["Rank", "Player", "Wins", "Played"]) {
      const cell = node("th", "", title);
      cell.scope = "col";
      headingRow.appendChild(cell);
    }
    head.appendChild(headingRow);
    const body = document.createElement("tbody");
    for (const player of players) {
      const row = document.createElement("tr");
      for (const value of [`#${player.rank}`, player.displayName, player.wins, player.gamesPlayed]) {
        row.appendChild(node("td", "", String(value)));
      }
      body.appendChild(row);
    }
    table.append(head, body);
    ui.leaderboard.replaceChildren(table);
  }

  async function loadLobby() {
    const [lobby, leaderboard] = await Promise.all([
      apiRequest("/games/chess"),
      apiRequest("/games/chess/leaderboard")
    ]);
    renderActive(lobby.activeMatches || []);
    renderChallenges(ui.incoming, lobby.incomingChallenges || [], true);
    renderChallenges(ui.outgoing, lobby.outgoingChallenges || [], false);
    renderHistory(lobby.history || []);
    renderLeaderboard(leaderboard.players || []);
    setQueue(lobby.queue?.status === "waiting" ? lobby.queue : null);
  }

  async function respondToChallenge(challengeId, action) {
    announce("");
    try {
      const result = await socketCommand(`chess:challenge:${action}`, { challengeId });
      if (result.match) await openMatch(result.match.id, result.match);
      else announce(action === "decline" ? "Challenge declined." : "Challenge updated.");
      await loadLobby();
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
      await loadLobby().catch(() => {});
    }
  }

  async function findOpponent(event) {
    event.preventDefault();
    const name = ui.search.elements.name.value.trim();
    if (name.length < 2) {
      empty(ui.searchResults, "Enter at least two characters to search.");
      return;
    }
    const requestId = ++state.searchVersion;
    empty(ui.searchResults, "Searching members...");
    try {
      const result = await searchMembers(name, 1);
      if (requestId !== state.searchVersion) return;
      const members = (result.members || []).filter(member => member.id !== user.id);
      if (!members.length) {
        empty(ui.searchResults, "No eligible members found.");
        return;
      }
      ui.searchResults.replaceChildren();
      for (const member of members) {
        const row = node("div", "chess-search-result");
        const details = node("div");
        details.append(
          node("strong", "", member.displayName || "Member"),
          node("span", "chess-meta", member.counsellorVerified ? "Verified counsellor" : "Member")
        );
        const challenge = button("Challenge");
        challenge.addEventListener("click", async () => {
          challenge.disabled = true;
          try {
            await socketCommand("chess:challenge:create", { opponentUserId: member.id });
            announce(`Challenge sent to ${member.displayName || "the member"}.`);
            await loadLobby();
          } catch (error) {
            announce(getSafeErrorMessage(error), true);
          } finally {
            challenge.disabled = false;
          }
        });
        row.append(details, challenge);
        ui.searchResults.appendChild(row);
      }
    } catch (error) {
      if (requestId === state.searchVersion) empty(ui.searchResults, getSafeErrorMessage(error));
    }
  }

  async function joinQueue() {
    announce("");
    ui.matchmake.disabled = true;
    try {
      if (state.queue?.status === "waiting") {
        await leaveQueue();
        return;
      }
      const result = await socketCommand("chess:matchmaking:join");
      if (result.status === "matched" && result.match) {
        setQueue(null);
        await openMatch(result.match.id, result.match);
      } else if (result.status === "waiting") {
        setQueue({ status: "waiting", queuedAt: result.queuedAt });
        announce("You are in the Chess matchmaking queue.");
      } else {
        setQueue(null);
        announce("Matchmaking ended. Please try again.", true);
      }
      await loadLobby();
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    } finally {
      ui.matchmake.disabled = false;
    }
  }

  async function leaveQueue() {
    try {
      await socketCommand("chess:matchmaking:leave");
      setQueue(null);
      announce("You left the Chess matchmaking queue.");
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    }
  }

  function renderPlayers(match) {
    ui.players.replaceChildren();
    for (const player of match.players) {
      const card = node("div", `chess-player-card${player.id === user.id ? " is-you" : ""}`);
      const avatar = node("span", `chess-avatar ${player.color}`, initials(player.displayName));
      const info = node("div");
      info.append(
        node("strong", "", player.displayName || "Member"),
        node("span", "chess-meta", `${player.color === "white" ? "White" : "Black"}${player.id === user.id ? " · You" : ""}`)
      );
      card.append(avatar, info);
      if (match.currentTurnUserId === player.id && match.status === "active") {
        card.appendChild(node("span", "chess-turn-indicator", "Turn"));
      }
      ui.players.appendChild(card);
    }
  }

  function renderMoveHistory(moves) {
    ui.movesMore.hidden = !state.movesHasMore;
    ui.movesMore.disabled = state.loadingOlderMoves;
    ui.movesMore.textContent = state.loadingOlderMoves ? "Loading..." : "Load earlier moves";
    if (!moves.length) {
      ui.moves.replaceChildren(node("li", "empty-state", "No moves yet."));
      return;
    }
    ui.moves.replaceChildren(...formatMoveHistory(moves).map(label => node("li", "", label)));
    ui.moves.scrollTop = ui.moves.scrollHeight;
  }

  function renderBoard() {
    const match = state.match;
    if (!match) return;
    const ownColor = match.players.find(player => player.id === user.id)?.color;
    const isYourTurn = match.status === "active" && match.currentTurn === ownColor;
    const flipped = ownColor === "black";
    ui.board.replaceChildren();
    for (let visualRow = 0; visualRow < 8; visualRow++) {
      for (let visualCol = 0; visualCol < 8; visualCol++) {
        const row = flipped ? 7 - visualRow : visualRow;
        const col = flipped ? 7 - visualCol : visualCol;
        const index = row * 8 + col;
        const piece = match.board[index] || "";
        const squareName = coordinatesToSquare(row, col);
        const square = button("", `chess-square ${(row + col) % 2 ? "dark" : "light-square"}`);
        square.setAttribute("role", "gridcell");
        square.setAttribute("aria-label", `${squareName}${piece ? `, ${piece === piece.toUpperCase() ? "White" : "Black"} ${pieceName(piece)}` : ""}`);
        square.dataset.square = squareName;
        square.disabled = !isYourTurn;
        if (state.selected === squareName) square.classList.add("selected");
        if (match.lastMove?.from && match.lastMove?.to &&
          ((match.lastMove.from.row === row && match.lastMove.from.col === col) ||
            (match.lastMove.to.row === row && match.lastMove.to.col === col))) {
          square.classList.add("last-move");
        }
        const checkedKing = match.currentTurn === "white" ? "K" : "k";
        if (match.isCheck && piece === checkedKing) {
          square.classList.add("in-check");
        }
        if (state.selected && match.legalMoves.some(move => move.from === state.selected && move.to === squareName)) {
          square.classList.add("legal-target");
        }
        if (piece) square.appendChild(node("span", `chess-piece ${piece === piece.toUpperCase() ? "white-piece" : "black-piece"}`, PIECES[piece]));
        square.addEventListener("click", () => selectSquare(squareName));
        ui.board.appendChild(square);
      }
    }
  }

  function pieceName(piece) {
    const names = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
    return names[piece.toLowerCase()] || "piece";
  }

  function selectSquare(squareName) {
    const match = state.match;
    if (!match || match.status !== "active" || match.currentTurn !== match.yourColor) return;
    const candidate = state.selected && match.legalMoves.find(move =>
      move.from === state.selected && move.to === squareName
    );
    if (candidate) {
      if (candidate.promotion) {
        showPromotion(candidate);
      } else {
        playOrClaim(candidate);
      }
      return;
    }
    const { row, col } = squareCoordinates(squareName);
    const piece = match.board[row * 8 + col] || "";
    const isOwnPiece = piece && (match.yourColor === "white"
      ? piece === piece.toUpperCase()
      : piece === piece.toLowerCase());
    state.selected = isOwnPiece ? squareName : null;
    renderBoard();
  }

  function showPromotion(move) {
    state.pendingPromotion = move;
    ui.promotionOptions.replaceChildren();
    for (const promotion of PROMOTIONS) {
      const choice = button(PIECES[matchPieceForPromotion(move, promotion)], "chess-promotion-choice");
      choice.setAttribute("aria-label", PROMOTION_LABELS[promotion]);
      choice.title = PROMOTION_LABELS[promotion];
      choice.addEventListener("click", () => {
        const pending = state.pendingPromotion;
        state.pendingPromotion = null;
        ui.promotion.close();
        if (pending) playOrClaim({ ...pending, promotion });
      });
      ui.promotionOptions.appendChild(choice);
    }
    ui.promotion.showModal();
  }

  function matchPieceForPromotion(move, promotion) {
    const ownColor = state.match?.yourColor;
    return ownColor === "white" ? promotion.toUpperCase() : promotion;
  }

  function playOrClaim(move) {
    const claim = state.match?.claimableDraws?.find(item =>
      item.intendedMove &&
      item.intendedMove.from === move.from &&
      item.intendedMove.to === move.to &&
      (item.intendedMove.promotion || null) === (move.promotion || null)
    );
    if (claim && window.confirm(
      `Claim ${displayReason(claim.claimType).toLowerCase()} by announcing ${claim.notation}? Choose Cancel to play the move.`
    )) {
      claimDraw(claim);
      return;
    }
    playMove(move);
  }

  async function playMove(move) {
    if (!state.match) return;
    const matchId = state.match.id;
    state.selected = null;
    renderBoard();
    try {
      const result = await socketCommand("chess:move", {
        matchId,
        from: move.from,
        to: move.to,
        ...(move.promotion ? { promotion: move.promotion } : {})
      });
      const moves = [...state.moves];
      if (result.move && !moves.some(item => item.id === result.move.id)) moves.push(result.move);
      updateMatch(result.match, moves);
      if (result.match.status !== "active") {
        announce(`${displayReason(result.match.resultReason)} · ${matchResultMessage(result.match)}`);
        await loadLobby();
      }
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
      await openMatch(matchId);
    }
  }

  function matchResultMessage(match) {
    if (match.status === "draw") return "The match is a draw.";
    if (match.status === "resigned") return match.winnerUserId === user.id
      ? "Your opponent resigned. You win!"
      : "You resigned.";
    return match.winnerUserId === user.id ? "You won the match!" : "You lost the match.";
  }

  function updateMatch(match, moves = state.moves, pageInfo = null) {
    state.match = match;
    state.moves = [...moves].sort((a, b) => a.ply - b.ply);
    if (pageInfo) {
      state.movesHasMore = Boolean(pageInfo.hasMore);
      state.movesCursor = pageInfo.nextCursor || null;
      state.movesFullyLoaded = !state.movesHasMore;
    }
    state.selected = null;
    ui.lobby.hidden = true;
    ui.match.hidden = false;
    renderPlayers(match);
    renderBoard();
    renderMoveHistory(state.moves);
    if (match.status === "active") {
      ui.turn.textContent = match.currentTurnUserId === user.id
        ? (match.isCheck ? "Your turn · Check" : "Your turn")
        : `${match.currentTurn === "white" ? "White" : "Black"} to move${match.isCheck ? " · Check" : ""}`;
    } else {
      ui.turn.textContent = `${displayReason(match.resultReason)} · ${matchResultMessage(match)}`;
    }
    const active = match.status === "active";
    const currentClaim = match.claimableDraws?.find(claim => !claim.intendedMove);
    ui.claimDraw.hidden = !active || !currentClaim;
    ui.claimDraw.textContent = currentClaim
      ? `Claim draw · ${displayReason(currentClaim.claimType).replace(/^Draw by /, "")}`
      : "Claim draw";
    const offerer = match.drawOffer?.offeredByUserId;
    ui.offerDraw.hidden = !active || Boolean(offerer);
    ui.acceptDraw.hidden = !active || !offerer || offerer === user.id;
    ui.declineDraw.hidden = !active || !offerer || offerer === user.id;
    ui.cancelDraw.hidden = !active || offerer !== user.id;
    ui.resign.hidden = !active;
    ui.rematch.hidden = active;
    if (match.startedAt) startTimer(match.startedAt);
    else ui.timer.textContent = "00:00";
    if (!active) window.clearInterval(state.timer);
  }

  function startTimer(startedAt) {
    window.clearInterval(state.timer);
    const started = new Date(startedAt).getTime();
    const update = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
      ui.timer.textContent = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
    };
    update();
    state.timer = window.setInterval(update, 1000);
  }

  async function openMatch(matchId) {
    try {
      const result = await apiRequest(`/games/chess/matches/${encodeURIComponent(matchId)}`);
      updateMatch(result.match, result.moves || [], result);
      if (socket?.connected && state.activeSocketMatch !== matchId) {
        const joined = await socketCommand("chess:match:join", { matchId });
        state.activeSocketMatch = matchId;
        updateMatch(joined.match || result.match, joined.moves || result.moves || [], joined);
      }
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
      if (!state.match) ui.lobby.hidden = false;
    }
  }

  async function refreshMatch() {
    if (!state.match?.id) return;
    const result = await apiRequest(`/games/chess/matches/${encodeURIComponent(state.match.id)}`);
    const pageInfo = state.movesFullyLoaded
      ? { hasMore: false, nextCursor: null }
      : state.movesCursor
        ? { hasMore: state.movesHasMore, nextCursor: state.movesCursor }
        : result;
    updateMatch(
      result.match,
      mergeMoveHistory(state.moves, result.moves || []),
      pageInfo
    );
  }

  async function loadOlderMoves() {
    if (!state.match?.id || !state.movesHasMore || !state.movesCursor || state.loadingOlderMoves) return;
    const matchId = state.match.id;
    state.loadingOlderMoves = true;
    renderMoveHistory(state.moves);
    try {
      const page = await apiRequest(
        `/games/chess/matches/${encodeURIComponent(matchId)}/moves?before=${encodeURIComponent(state.movesCursor)}&limit=100`
      );
      if (state.match?.id !== matchId) return;
      state.moves = mergeMoveHistory(state.moves, page.moves || []);
      state.movesHasMore = Boolean(page.hasMore);
      state.movesCursor = page.nextCursor || null;
      state.movesFullyLoaded = !state.movesHasMore;
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    } finally {
      state.loadingOlderMoves = false;
      renderMoveHistory(state.moves);
    }
  }

  async function returnToLobby() {
    const previousMatchId = state.match?.id;
    if (previousMatchId && socket?.connected) {
      socket.emit("chess:match:leave", { matchId: previousMatchId }, () => {});
    }
    state.activeSocketMatch = null;
    state.match = null;
    state.moves = [];
    state.selected = null;
    window.clearInterval(state.timer);
    ui.match.hidden = true;
    ui.lobby.hidden = false;
    await loadLobby().catch(error => announce(getSafeErrorMessage(error), true));
  }

  async function drawAction(action, eventName = "chess:draw-offer:response") {
    if (!state.match) return;
    try {
      const payload = eventName === "chess:draw-offer:create"
        ? { matchId: state.match.id }
        : { matchId: state.match.id, action };
      const result = await socketCommand(eventName, payload);
      updateMatch(result.match, state.moves);
      if (result.match.status !== "active") {
        announce(matchResultMessage(result.match));
        await loadLobby();
      }
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    }
  }

  async function claimDraw(claim) {
    if (!state.match || !claim) return;
    try {
      const result = await socketCommand("chess:draw-claim", {
        matchId: state.match.id,
        claimType: claim.claimType,
        ...(claim.intendedMove ? { intendedMove: claim.intendedMove } : {})
      });
      updateMatch(result.match, state.moves);
      announce(matchResultMessage(result.match));
      await loadLobby();
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    }
  }

  async function resign() {
    if (!state.match || !window.confirm("Resign this Chess match?")) return;
    ui.resign.disabled = true;
    try {
      const result = await socketCommand("chess:resign", { matchId: state.match.id });
      updateMatch(result.match, state.moves);
      announce(matchResultMessage(result.match));
      await loadLobby();
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    } finally {
      ui.resign.disabled = false;
    }
  }

  async function requestRematch() {
    if (!state.match) return;
    ui.rematch.disabled = true;
    try {
      await socketCommand("chess:rematch", { matchId: state.match.id });
      announce("Rematch challenge sent.");
      await loadLobby();
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    } finally {
      ui.rematch.disabled = false;
    }
  }

  function handleRealtimeMatch(payload) {
    const match = payload?.match;
    if (!match) return;
    if (!state.match || match.id !== state.match.id) {
      if (match.status === "active") loadLobby().catch(() => {});
      return;
    }
    const moves = payload.moves || [...state.moves];
    if (payload.move && !moves.some(item => item.id === payload.move.id)) moves.push(payload.move);
    updateMatch(match, moves);
    if (match.status !== "active") {
      announce(matchResultMessage(match));
      loadLobby().catch(() => {});
    }
  }

  ui.search.addEventListener("submit", findOpponent);
  ui.search.elements.name.addEventListener("input", () => {
    window.clearTimeout(state.searchTimer);
    state.searchTimer = window.setTimeout(() => {
      if (ui.search.elements.name.value.trim().length >= 2) {
        findOpponent(new Event("submit", { cancelable: true }));
      }
    }, 350);
  });
  ui.matchmake.addEventListener("click", joinQueue);
  ui.back.addEventListener("click", returnToLobby);
  ui.movesMore.addEventListener("click", loadOlderMoves);
  ui.claimDraw.addEventListener("click", () => {
    const claim = state.match?.claimableDraws?.find(item => !item.intendedMove);
    if (claim) claimDraw(claim);
  });
  ui.offerDraw.addEventListener("click", () => drawAction("offer", "chess:draw-offer:create"));
  ui.acceptDraw.addEventListener("click", () => drawAction("accept"));
  ui.declineDraw.addEventListener("click", () => drawAction("decline"));
  ui.cancelDraw.addEventListener("click", () => drawAction("cancel"));
  ui.resign.addEventListener("click", resign);
  ui.rematch.addEventListener("click", requestRematch);
  ui.promotionCancel.addEventListener("click", () => {
    state.pendingPromotion = null;
    ui.promotion.close();
  });
  ui.promotion.addEventListener("cancel", () => {
    state.pendingPromotion = null;
  });

  socket?.on("connect", () => {
    setConnection();
    loadLobby().catch(error => announce(getSafeErrorMessage(error), true));
  });
  socket?.on("disconnect", () => {
    state.activeSocketMatch = null;
    setConnection();
  });
  socket?.on("chess:challenge:received", () => loadLobby().catch(() => {}));
  socket?.on("chess:challenge:updated", () => loadLobby().catch(() => {}));
  socket?.on("chess:challenge:sent", () => loadLobby().catch(() => {}));
  socket?.on("chess:match:created", event => {
    if (event?.match?.id) openMatch(event.match.id);
    loadLobby().catch(() => {});
  });
  socket?.on("chess:matchmaking:matched", event => {
    if (event?.match?.id) openMatch(event.match.id);
  });
  socket?.on("chess:match:state", event => {
    state.activeSocketMatch = event?.match?.id || state.activeSocketMatch;
    handleRealtimeMatch(event);
  });
  socket?.on("chess:move", handleRealtimeMatch);
  socket?.on("chess:turn:update", handleRealtimeMatch);
  socket?.on("chess:draw-offer:updated", handleRealtimeMatch);
  socket?.on("chess:match:complete", event => {
    handleRealtimeMatch(event);
    loadLobby().catch(() => {});
  });

  setConnection();
  loadLobby().catch(error => {
    empty(ui.active, "Active matches could not be loaded.");
    empty(ui.incoming, "Challenges could not be loaded.");
    empty(ui.outgoing, "Challenges could not be loaded.");
    empty(ui.history, "Match history could not be loaded.");
    empty(ui.leaderboard, "Leaderboard could not be loaded.");
    announce(getSafeErrorMessage(error), true);
  });
  state.refreshTimer = window.setInterval(() => {
    if (state.match?.status === "active") refreshMatch().catch(() => {});
    else loadLobby().catch(() => {});
  }, 20000);
}

dashboardReady
  .then(context => {
    document.querySelectorAll("[data-chess]").forEach(root => initializeChess(root, context));
  })
  .catch(error => {
    console.error("Could not initialize Chess.", error);
  });
