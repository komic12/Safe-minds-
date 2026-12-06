import { apiRequest, getSafeErrorMessage } from "./api.js";
import { requireAuthRole } from "./auth-guard.js";
import { initializeDashboard, searchMembers, sendInvitation } from "./dashboard-common.js";

let memberSearchTimer;
let memberSearchRequest = 0;
let memberSearchPage = 1;
let memberSearchHasMore = false;

function setView(viewId) {
  document.querySelectorAll(".view").forEach(view => {
    view.classList.toggle("active", view.id === viewId);
  });
  document.querySelectorAll("[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === viewId);
  });
  const selected = document.querySelector(`[data-view="${viewId}"]`);
  document.getElementById("pageTitle").textContent =
    selected?.textContent.trim() || "Student Dashboard";
}

document.querySelectorAll("[data-view]").forEach(button => {
  button.addEventListener("click", () => setView(button.dataset.view));
});
document.querySelectorAll("[data-open]").forEach(button => {
  button.addEventListener("click", () => setView(button.dataset.open));
});

function renderMember(member, results) {
  const row = document.createElement("div");
  row.className = "member-row";
  const identity = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = member.displayName || "Safer Minds member";
  const status = document.createElement("span");
  status.className = "subtext";
  status.textContent = member.counsellorVerified
    ? "Verified counsellor"
    : "Safer Minds member";
  identity.append(name, status);

  const inviteButton = document.createElement("button");
  inviteButton.className = "action";
  inviteButton.type = "button";
  inviteButton.textContent = "Send invitation";
  inviteButton.addEventListener("click", async () => {
    inviteButton.disabled = true;
    try {
      await sendInvitation(member.id);
      inviteButton.textContent = "Invitation sent";
      window.alert(`Invitation sent to ${member.displayName || "this member"}.`);
    } catch (error) {
      inviteButton.disabled = false;
      window.alert(getSafeErrorMessage(error));
    }
  });
  row.append(identity, inviteButton);
  results.appendChild(row);
}

async function runMemberSearch({ append = false } = {}) {
  const search = document.getElementById("memberSearch").value.trim();
  const results = document.getElementById("memberResults");
  const loadMore = document.getElementById("memberLoadMore");
  if (search.length < 2) {
    memberSearchRequest++;
    memberSearchHasMore = false;
    loadMore.hidden = true;
    results.replaceChildren();
    showSearchMessage(results, "Enter at least two letters to search.");
    return;
  }

  const requestId = ++memberSearchRequest;
  const page = append ? memberSearchPage + 1 : 1;
  if (!append) {
    memberSearchPage = 1;
    results.replaceChildren();
    showSearchMessage(results, "Searching members...");
  } else {
    loadMore.disabled = true;
  }

  try {
    const result = await searchMembers(search, page);
    if (requestId !== memberSearchRequest || search !== document.getElementById("memberSearch").value.trim()) return;
    if (!append) results.replaceChildren();
    if (!result.members.length && !append) {
      showSearchMessage(results, "No matching members found.");
    } else {
      result.members.forEach(member => renderMember(member, results));
    }
    memberSearchPage = page;
    memberSearchHasMore = result.hasMore;
    loadMore.hidden = !memberSearchHasMore;
  } catch (error) {
    if (requestId !== memberSearchRequest) return;
    loadMore.hidden = true;
    results.replaceChildren();
    showSearchMessage(results, getSafeErrorMessage(error));
  } finally {
    if (requestId === memberSearchRequest) loadMore.disabled = false;
  }
}

function showSearchMessage(container, text) {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.textContent = text;
  container.appendChild(empty);
}

document.getElementById("memberSearchButton").addEventListener("click", runMemberSearch);
document.getElementById("memberSearch").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    clearTimeout(memberSearchTimer);
    runMemberSearch();
  }
});
document.getElementById("memberSearch").addEventListener("input", () => {
  clearTimeout(memberSearchTimer);
  memberSearchRequest++;
  memberSearchTimer = setTimeout(() => runMemberSearch(), 300);
});
document.getElementById("memberSearchClear").addEventListener("click", () => {
  clearTimeout(memberSearchTimer);
  document.getElementById("memberSearch").value = "";
  runMemberSearch();
  document.getElementById("memberSearch").focus();
});
document.getElementById("memberLoadMore").addEventListener("click", () => {
  runMemberSearch({ append: true });
});

let breathingInterval = null;
let breathingSeconds = 60;

function updateBreathingTimer() {
  const minutes = Math.floor(breathingSeconds / 60);
  const seconds = breathingSeconds % 60;
  document.getElementById("breathingTimer").textContent =
    `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

document.getElementById("breathingStart").addEventListener("click", () => {
  if (breathingInterval) return;
  breathingSeconds = 60;
  updateBreathingTimer();
  document.getElementById("breathingStart").disabled = true;
  document.getElementById("breathingStop").disabled = false;

  breathingInterval = setInterval(() => {
    breathingSeconds--;
    updateBreathingTimer();
    const elapsed = 60 - breathingSeconds;
    document.getElementById("breathingInstruction").textContent =
      elapsed % 8 < 4 ? "Inhale gently." : "Exhale slowly.";
    if (breathingSeconds <= 0) {
      clearInterval(breathingInterval);
      breathingInterval = null;
      document.getElementById("breathingInstruction").textContent =
        "Breathing minute complete.";
      document.getElementById("breathingStart").disabled = false;
      document.getElementById("breathingStop").disabled = true;
    }
  }, 1000);
});

document.getElementById("breathingStop").addEventListener("click", () => {
  if (breathingInterval) clearInterval(breathingInterval);
  breathingInterval = null;
  breathingSeconds = 60;
  updateBreathingTimer();
  document.getElementById("breathingInstruction").textContent =
    "Ready for a calm breathing minute.";
  document.getElementById("breathingStart").disabled = false;
  document.getElementById("breathingStop").disabled = true;
});

requireAuthRole("student")
  .then(initializeDashboard)
  .catch(error => {
    console.error("Could not initialize the student dashboard.", error);
    window.alert(getSafeErrorMessage(error));
  });
