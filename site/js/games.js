function selectGame(root, gameType) {
  root.querySelectorAll("[data-games-panel]").forEach(panel => {
    panel.hidden = panel.dataset.gamesPanel !== gameType;
  });
  root.querySelectorAll("[data-games-tab]").forEach(tab => {
    const active = tab.dataset.gamesTab === gameType;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
}

document.querySelectorAll("#games").forEach(root => {
  root.querySelectorAll("[data-games-tab]").forEach(tab => {
    tab.addEventListener("click", () => selectGame(root, tab.dataset.gamesTab));
  });
  selectGame(root, "checkers");
});
