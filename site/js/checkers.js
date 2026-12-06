import { apiRequest, getSafeErrorMessage } from "./api.js";
import { dashboardReady, searchMembers } from "./dashboard-common.js";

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

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function initials(name) {
  return (name || "Member")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] || "")
    .join("")
    .toUpperCase();
}

function colorName(color) {
  return color === "red" ? "Red" : "Black";
}

function pieceColor(piece) {
  return piece ? piece.toLowerCase() : "";
}

function legalMoves(board, turn, forcedPiece) {
  const color = turn === "red" ? "r" : "b";
  const regular = [];
  const captures = [];
  const fromRows = forcedPiece ? [forcedPiece.row] : Array.from({ length: 8 }, (_, row) => row);
  const fromCols = forcedPiece ? [forcedPiece.col] : Array.from({ length: 8 }, (_, col) => col);
  for (const row of fromRows) {
    for (const col of fromCols) {
      const piece = board[row * 8 + col];
      if (!piece || pieceColor(piece) !== color) continue;
      const directions = piece === "R" || piece === "B"
        ? [-1, 1]
        : [color === "r" ? -1 : 1];
      for (const rowStep of directions) {
        for (const colStep of [-1, 1]) {
          const nextRow = row + rowStep;
          const nextCol = col + colStep;
          if (nextRow < 0 || nextRow > 7 || nextCol < 0 || nextCol > 7) continue;
          if (!board[nextRow * 8 + nextCol] && !forcedPiece) {
            regular.push({ from: { row, col }, to: { row: nextRow, col: nextCol } });
          }
          const landingRow = row + rowStep * 2;
          const landingCol = col + colStep * 2;
          if (
            landingRow >= 0 && landingRow < 8 &&
            landingCol >= 0 && landingCol < 8 &&
            board[nextRow * 8 + nextCol] &&
            pieceColor(board[nextRow * 8 + nextCol]) !== color &&
            !board[landingRow * 8 + landingCol]
          ) {
            captures.push({
              from: { row, col },
              to: { row: landingRow, col: landingCol }
            });
          }
        }
      }
    }
  }
  return captures.length ? captures : regular;
}

function initializeCheckers(root, { user, socket }) {
  const ui = {
    message: root.querySelector("[data-checkers-message]"),
    connection: root.querySelector("[data-checkers-connection]"),
    lobby: root.querySelector("[data-checkers-lobby]"),
    queue: root.querySelector("[data-checkers-queue]"),
    matchmake: root.querySelector("[data-checkers-matchmake]"),
    search: root.querySelector("[data-checkers-search]"),
    searchResults: root.querySelector("[data-checkers-search-results]"),
    incoming: root.querySelector("[data-checkers-incoming]"),
    outgoing: root.querySelector("[data-checkers-outgoing]"),
    active: root.querySelector("[data-checkers-active]"),
    history: root.querySelector("[data-checkers-history]"),
    match: root.querySelector("[data-checkers-match]"),
    back: root.querySelector("[data-checkers-back]"),
    turn: root.querySelector("[data-checkers-turn]"),
    timer: root.querySelector("[data-checkers-timer]"),
    players: root.querySelector("[data-checkers-players]"),
    board: root.querySelector("[data-checkers-board]"),
    moves: root.querySelector("[data-checkers-moves]"),
    resign: root.querySelector("[data-checkers-resign]"),
    rematch: root.querySelector("[data-checkers-rematch]")
  };
  const state = {
    user,
    socket,
    match: null,
    historyMoves: [],
    selected: null,
    legal: [],
    queueStatus: null,
    activeRequest: 0,
    searchTimer: null,
    timer: null,
    refreshTimer: null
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

  function setQueue(status, queuedAt) {
    state.queueStatus = status;
    ui.queue.hidden = !status;
    ui.matchmake.textContent = status === "waiting" ? "Leave matchmaking" : "Find an opponent";
    if (!status) {
      ui.queue.replaceChildren();
      return;
    }
    const content = node("span", "", status === "waiting"
      ? `Searching for an opponent${queuedAt ? ` since ${formatDate(queuedAt)}` : ""}.`
      : "Matchmaking is active.");
    const cancel = button("Cancel search");
    cancel.addEventListener("click", leaveQueue);
    ui.queue.replaceChildren(content, cancel);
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
      const row = node("article", "checkers-list-row");
      const person = incoming ? challenge.challenger : challenge.challenged;
      const details = node("div");
      details.append(
        node("strong", "", person?.displayName || "Unavailable member"),
        node("span", "checkers-meta", `Sent ${formatDate(challenge.createdAt)}`)
      );
      const actions = node("div", "checkers-row-actions");
      if (incoming) {
        const accept = button("Accept", "action");
        accept.addEventListener("click", () => respondToChallenge(challenge.id, "accept"));
        const decline = button("Decline");
        decline.addEventListener("click", () => respondToChallenge(challenge.id, "decline"));
        actions.append(accept, decline);
      } else {
        const cancel = button("Cancel challenge");
        cancel.addEventListener("click", () => respondToChallenge(challenge.id, "cancel"));
        actions.append(cancel);
      }
      row.append(details, actions);
      container.appendChild(row);
    }
  }

  function renderHistory(matches) {
    if (!matches.length) {
      empty(ui.history, "Your completed matches will appear here.");
      return;
    }
    ui.history.replaceChildren();
    for (const match of matches) {
      const row = node("article", "checkers-list-row");
      const opponent = match.players.find(player => player.id !== user.id);
      const details = node("div");
      const result = match.status === "draw"
        ? "Draw"
        : match.winnerUserId === user.id ? "Victory" : "Finished";
      details.append(
        node("strong", "", `${result} · ${opponent?.displayName || "Opponent"}`),
        node("span", "checkers-meta", `${match.moveCount} moves · ${formatDate(match.completedAt || match.startedAt)}`)
      );
      const view = button("View match");
      view.addEventListener("click", () => openMatch(match.id));
      row.append(details, view);
      ui.history.appendChild(row);
    }
  }

  function renderActive(matches) {
    if (!matches.length) {
      empty(ui.active, "You have no active Checkers matches.");
      return;
    }
    ui.active.replaceChildren();
    for (const match of matches) {
      const opponent = match.players.find(player => player.id !== user.id);
      const row = node("article", "checkers-list-row");
      const details = node("div");
      details.append(
        node("strong", "", `Against ${opponent?.displayName || "Opponent"}`),
        node("span", "checkers-meta", `${colorName(match.yourColor)} · ${colorName(match.currentTurn)} to move`)
      );
      const resume = button("Resume match", "action");
      resume.addEventListener("click", () => openMatch(match.id));
      row.append(details, resume);
      ui.active.appendChild(row);
    }
  }

  async function loadLobby() {
    const result = await apiRequest("/games");
    renderActive(result.activeMatches || []);
    renderChallenges(ui.incoming, result.incomingChallenges || [], true);
    renderChallenges(ui.outgoing, result.outgoingChallenges || [], false);
    renderHistory(result.history || []);
    setQueue(result.queue?.status || null, result.queue?.createdAt);
  }

  async function respondToChallenge(challengeId, action) {
    announce("");
    try {
      const result = await apiRequest(`/games/challenges/${encodeURIComponent(challengeId)}`, {
        method: "PATCH",
        body: { action }
      });
      if (result.match) await openMatch(result.match.id);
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
    const requestId = ++state.activeRequest;
    empty(ui.searchResults, "Searching members...");
    try {
      const result = await searchMembers(name, 1);
      if (requestId !== state.activeRequest) return;
      const members = (result.members || []).filter(member => member.id !== user.id);
      if (!members.length) {
        empty(ui.searchResults, "No eligible members found.");
        return;
      }
      ui.searchResults.replaceChildren();
      for (const member of members) {
        const row = node("div", "checkers-search-result");
        const identity = node("div");
        identity.append(
          node("strong", "", member.displayName || "Member"),
          node("span", "checkers-meta", member.counsellorVerified ? "Verified counsellor" : "Member")
        );
        const challenge = button("Challenge");
        challenge.addEventListener("click", async () => {
          challenge.disabled = true;
          try {
            await apiRequest("/games/challenges", {
              method: "POST",
              body: { opponentUserId: member.id }
            });
            challenge.textContent = "Challenge sent";
            challenge.disabled = true;
            announce(`Challenge sent to ${member.displayName || "the member"}.`);
            await loadLobby();
          } catch (error) {
            announce(getSafeErrorMessage(error), true);
          } finally {
            challenge.disabled = false;
          }
        });
        row.append(identity, challenge);
        ui.searchResults.appendChild(row);
      }
    } catch (error) {
      if (requestId === state.activeRequest) empty(ui.searchResults, getSafeErrorMessage(error));
    }
  }

  async function joinQueue() {
    announce("");
    ui.matchmake.disabled = true;
    try {
      if (state.queueStatus === "waiting") {
        await leaveQueue();
        return;
      }
      const result = await apiRequest("/games/matchmaking", { method: "POST", body: {} });
      if (result.status === "matched" && result.match) {
        setQueue(null);
        await openMatch(result.match.id);
      } else if (result.status === "waiting") {
        setQueue("waiting", result.queuedAt);
        announce("You are in the matchmaking queue.");
      } else {
        setQueue(null);
        announce("Matchmaking ended. Please try again.", true);
      }
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    } finally {
      ui.matchmake.disabled = false;
    }
  }

  async function leaveQueue() {
    try {
      await apiRequest("/games/matchmaking", { method: "DELETE" });
      setQueue(null);
      announce("You left the matchmaking queue.");
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    }
  }

  function renderPlayers(match) {
    ui.players.replaceChildren();
    for (const player of match.players) {
      const card = node("div", `checkers-player-card${player.id === user.id ? " is-you" : ""}`);
      const avatar = node("span", `checkers-avatar ${player.color}`, initials(player.displayName));
      const info = node("div");
      info.append(
        node("strong", "", player.displayName || "Member"),
        node("span", "checkers-meta", `${colorName(player.color)}${player.id === user.id ? " · You" : ""}`)
      );
      card.append(avatar, info);
      if (match.currentTurnUserId === player.id && match.status === "active") {
        card.appendChild(node("span", "checkers-turn-indicator", "Turn"));
      }
      ui.players.appendChild(card);
    }
  }

  function renderMoveHistory(moves) {
    if (!moves.length) {
      ui.moves.replaceChildren(node("li", "empty-state", "No moves yet."));
      return;
    }
    ui.moves.replaceChildren();
    for (const move of moves) {
      const notation = `${move.from.row + 1},${move.from.col + 1} ${move.captured ? "×" : "→"} ${move.to.row + 1},${move.to.col + 1}${move.promoted ? " · King" : ""}`;
      const color = move.color === "r" || move.color === "red" ? "red" : "black";
      const player = playerForColor(state.match, color);
      ui.moves.appendChild(node("li", "", `${move.ply}. ${player?.displayName || colorName(color)}: ${notation}`));
    }
  }

  function renderBoard() {
    const match = state.match;
    if (!match) return;
    const ownColor = match.players.find(player => player.id === user.id)?.color;
    const isYourTurn = match.status === "active" && match.currentTurn === ownColor;
    state.legal = legalMoves(match.board, match.currentTurn, match.forcedPiece);
    ui.board.replaceChildren();
    for (let visualRow = 0; visualRow < 8; visualRow++) {
      for (let visualCol = 0; visualCol < 8; visualCol++) {
        const row = ownColor === "black" ? 7 - visualRow : visualRow;
        const col = ownColor === "black" ? 7 - visualCol : visualCol;
        const index = row * 8 + col;
        const piece = match.board[index];
        const square = button("", `checkers-square ${(row + col) % 2 ? "dark" : "light-square"}`);
        square.setAttribute("role", "gridcell");
        square.setAttribute("aria-label", `Row ${row + 1}, column ${col + 1}${piece ? `, ${piece === piece.toUpperCase() ? "king " : ""}${pieceColor(piece) === "r" ? "red" : "black"} piece` : ""}`);
        square.dataset.row = String(row);
        square.dataset.col = String(col);
        if (piece) square.appendChild(node("span", `checkers-piece ${pieceColor(piece)}`, piece === piece.toUpperCase() ? "K" : ""));
        if (state.selected?.row === row && state.selected?.col === col) square.classList.add("selected");
        const target = state.legal.some(move => move.from.row === state.selected?.row &&
          move.from.col === state.selected?.col && move.to.row === row && move.to.col === col);
        if (target) square.classList.add("legal-target");
        square.disabled = !isYourTurn;
        square.addEventListener("click", () => selectSquare(row, col));
        ui.board.appendChild(square);
      }
    }
  }

  async function selectSquare(row, col) {
    const match = state.match;
    if (!match || match.status !== "active") return;
    const ownColor = match.players.find(player => player.id === user.id)?.color;
    if (match.currentTurn !== ownColor) return;
    const piece = match.board[row * 8 + col];
    if (state.selected) {
      const move = state.legal.find(candidate =>
        candidate.from.row === state.selected.row &&
        candidate.from.col === state.selected.col &&
        candidate.to.row === row &&
        candidate.to.col === col
      );
      if (move) {
        await playMove(move);
        return;
      }
    }
    if (
      piece &&
      pieceColor(piece) === (ownColor === "red" ? "r" : "b") &&
      (!match.forcedPiece ||
        (match.forcedPiece.row === row && match.forcedPiece.col === col))
    ) {
      state.selected = { row, col };
    } else {
      state.selected = null;
    }
    renderBoard();
  }

  async function playMove(move) {
    const matchId = state.match.id;
    state.selected = null;
    renderBoard();
    try {
      const result = await apiRequest(`/games/matches/${encodeURIComponent(matchId)}/moves`, {
        method: "POST",
        body: { from: move.from, to: move.to }
      });
      updateMatch(result.match, result.move ? [...state.historyMoves, result.move] : state.historyMoves);
      if (result.match.status !== "active") announce(matchResultMessage(result.match));
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
      await openMatch(matchId);
    }
  }

  function matchResultMessage(match) {
    if (match.status === "draw") return `Match drawn${match.resultReason ? ` · ${match.resultReason.replaceAll("_", " ")}` : ""}.`;
    if (match.status === "resigned") return match.winnerUserId === user.id ? "Your opponent resigned. You win!" : "You resigned.";
    return match.winnerUserId === user.id ? "You won the match!" : "Match complete.";
  }

  function updateMatch(match, moves = state.historyMoves) {
    state.match = match;
    state.historyMoves = moves;
    state.selected = null;
    ui.lobby.hidden = true;
    ui.match.hidden = false;
    renderPlayers(match);
    renderBoard();
    renderMoveHistory(moves);
    const ownColor = match.players.find(player => player.id === user.id)?.color;
    if (match.status === "active") {
      ui.turn.textContent = match.currentTurn === ownColor ? "Your turn" : `${colorName(match.currentTurn)} to move`;
    } else {
      ui.turn.textContent = matchResultMessage(match);
    }
    ui.resign.hidden = match.status !== "active";
    ui.rematch.hidden = match.status === "active";
    if (!match.startedAt) ui.timer.textContent = "00:00";
    if (match.status !== "active") clearInterval(state.timer);
    else startTimer(match.startedAt);
  }

  function startTimer(startedAt) {
    clearInterval(state.timer);
    const started = new Date(startedAt).getTime();
    const update = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
      const minutes = Math.floor(elapsed / 60);
      const seconds = elapsed % 60;
      ui.timer.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    };
    update();
    state.timer = window.setInterval(update, 1000);
  }

  async function openMatch(matchId) {
    try {
      const result = await apiRequest(`/games/matches/${encodeURIComponent(matchId)}`);
      updateMatch(result.match, result.moves || []);
      if (socket?.connected) {
        socket.emit("checkers:match:join", { matchId }, response => {
          if (!response?.ok) {
            announce(response?.message || "Could not join the live match. Refresh to retry.", true);
            return;
          }
          if (response.match) updateMatch(response.match, response.moves || state.historyMoves);
        });
      }
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    }
  }

  async function refreshMatch() {
    if (!state.match?.id) return;
    const result = await apiRequest(`/games/matches/${encodeURIComponent(state.match.id)}`);
    updateMatch(result.match, result.moves || []);
  }

  async function returnToLobby() {
    const previousMatchId = state.match?.id;
    if (previousMatchId && socket?.connected) {
      socket.emit("checkers:match:leave", { matchId: previousMatchId }, () => {});
    }
    state.match = null;
    state.historyMoves = [];
    state.selected = null;
    clearInterval(state.timer);
    ui.match.hidden = true;
    ui.lobby.hidden = false;
    await loadLobby().catch(error => announce(getSafeErrorMessage(error), true));
  }

  async function resign() {
    if (!state.match || !window.confirm("Resign this Checkers match?")) return;
    ui.resign.disabled = true;
    try {
      const result = await apiRequest(`/games/matches/${encodeURIComponent(state.match.id)}/resign`, {
        method: "POST",
        body: {}
      });
      updateMatch(result.match, state.historyMoves);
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
      await apiRequest(`/games/matches/${encodeURIComponent(state.match.id)}/rematch`, {
        method: "POST",
        body: {}
      });
      announce("Rematch request sent.");
      await loadLobby();
    } catch (error) {
      announce(getSafeErrorMessage(error), true);
    } finally {
      ui.rematch.disabled = false;
    }
  }

  function handleRealtimeMatch(payload) {
    const match = payload?.match;
    if (!match || !state.match || match.id !== state.match.id) return;
    const moves = payload.moves || state.historyMoves;
    if (payload.move && !moves.some(item => item.id === payload.move.id)) {
      moves.push(payload.move);
    }
    updateMatch(match, moves);
    if (match.status !== "active") announce(matchResultMessage(match));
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
  ui.resign.addEventListener("click", resign);
  ui.rematch.addEventListener("click", requestRematch);

  socket?.on("connect", () => {
    setConnection();
    loadLobby().catch(error => announce(getSafeErrorMessage(error), true));
  });
  socket?.on("disconnect", setConnection);
  socket?.on("checkers:challenge:received", () => loadLobby().catch(() => {}));
  socket?.on("checkers:challenge:updated", () => loadLobby().catch(() => {}));
  socket?.on("checkers:match:created", () => loadLobby().catch(() => {}));
  socket?.on("checkers:matchmaking:matched", event => {
    if (event?.match?.id) openMatch(event.match.id);
  });
  socket?.on("checkers:match:state", handleRealtimeMatch);
  socket?.on("checkers:move", handleRealtimeMatch);
  socket?.on("checkers:turn:update", handleRealtimeMatch);
  socket?.on("checkers:match:complete", event => {
    handleRealtimeMatch(event);
    loadLobby().catch(() => {});
  });

  setConnection();
  loadLobby().catch(error => {
    empty(ui.incoming, getSafeErrorMessage(error));
    empty(ui.outgoing, "Challenges could not be loaded.");
    empty(ui.history, "Match history could not be loaded.");
    announce(getSafeErrorMessage(error), true);
  });
  state.refreshTimer = window.setInterval(() => {
    if (state.match?.status === "active") refreshMatch().catch(() => {});
    else loadLobby().catch(() => {});
  }, 20000);
}

dashboardReady
  .then(context => {
    document.querySelectorAll("[data-checkers]").forEach(root => {
      initializeCheckers(root, context);
    });
  })
  .catch(error => {
    console.error("Could not initialize Checkers.", error);
  });
