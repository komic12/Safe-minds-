import { apiRequest, getSafeErrorMessage } from "./api.js";
import { requireAuthRole } from "./auth-guard.js";
import { initializeDashboard, searchMembers, sendInvitation } from "./dashboard-common.js";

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

async function runMemberSearch() {
  const search = document.getElementById("memberSearch").value.trim();
  const results = document.getElementById("memberResults");
  results.replaceChildren();
  if (search.length < 2) {
    showSearchMessage(results, "Enter at least two letters to search.");
    return;
  }

  try {
    const members = await searchMembers(search);
    if (!members.length) {
      showSearchMessage(results, "No matching members found.");
      return;
    }

    members.forEach(member => {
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
    });
  } catch (error) {
    showSearchMessage(results, getSafeErrorMessage(error));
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
  if (event.key === "Enter") runMemberSearch();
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
