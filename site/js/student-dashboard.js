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
  if (window.location.hash !== `#${viewId}`) {
    window.history.replaceState(null, "", `#${viewId}`);
  }
}

document.querySelectorAll("[data-view]").forEach(button => {
  button.addEventListener("click", () => setView(button.dataset.view));
});
document.querySelectorAll("[data-open]").forEach(button => {
  button.addEventListener("click", () => setView(button.dataset.open));
});

const hashView = window.location.hash.replace("#", "");
if (document.getElementById(hashView)) setView(hashView);

const peerPalMessages = document.getElementById("peerPalMessages");
const peerPalForm = document.getElementById("peerPalForm");
const peerPalInput = document.getElementById("peerPalInput");
const peerPalSend = document.getElementById("peerPalSend");

function appendPeerPalMessage(text, kind) {
  peerPalMessages.querySelector(".starter-grid")?.remove();
  const bubble = document.createElement("div");
  bubble.className = `peerpal-message ${kind}`;
  bubble.textContent = text;
  peerPalMessages.appendChild(bubble);
  peerPalMessages.scrollTop = peerPalMessages.scrollHeight;
  return bubble;
}

document.querySelectorAll("[data-starter]").forEach(button => {
  button.addEventListener("click", () => {
    peerPalInput.value = button.dataset.starter;
    peerPalInput.focus();
  });
});

peerPalForm.addEventListener("submit", async event => {
  event.preventDefault();
  const message = peerPalInput.value.trim();
  if (!message) return;

  appendPeerPalMessage(message, "user");
  peerPalInput.value = "";
  peerPalSend.disabled = true;
  peerPalInput.disabled = true;
  const loading = appendPeerPalMessage("PeerPal is thinking...", "ai loading");

  try {
    const result = await apiRequest("/peerpal/message", {
      method: "POST",
      body: { message }
    });
    loading.remove();
    appendPeerPalMessage(result.reply, "ai");
  } catch (error) {
    loading.remove();
    appendPeerPalMessage(getSafeErrorMessage(error), "ai");
  } finally {
    peerPalSend.disabled = false;
    peerPalInput.disabled = false;
    peerPalInput.focus();
  }
});

document.getElementById("clearPeerPal").addEventListener("click", () => {
  peerPalMessages.replaceChildren();
  const intro = document.createElement("div");
  intro.className = "peerpal-message ai";
  intro.textContent =
    "Hello! I'm PeerPal, your Safe Minds AI companion. You can talk to me about everyday challenges, personal growth, relationships, learning and wellbeing.";
  peerPalMessages.appendChild(intro);
});

let dashboardFeedCursor = null;
let dashboardFeedHasMore = false;

function formatDashboardDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Just now"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

async function loadDashboardFeed({ append = false } = {}) {
  const feed = document.getElementById("dashboardFeed");
  const more = document.getElementById("dashboardFeedMore");
  if (!append) {
    dashboardFeedCursor = null;
    feed.replaceChildren();
  }
  more.disabled = true;

  const params = new URLSearchParams({ limit: "10" });
  if (append && dashboardFeedCursor) params.set("before", dashboardFeedCursor);

  try {
    const result = await apiRequest(`/community/posts?${params}`);
    if (!append && !result.posts.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "No community posts yet.";
      feed.appendChild(empty);
    }
    for (const post of result.posts) {
      const card = document.createElement("article");
      card.className = "dashboard-post";
      const header = document.createElement("div");
      header.className = "dashboard-post-header";
      const identity = document.createElement("div");
      const author = document.createElement("div");
      author.className = "dashboard-post-author";
      author.textContent = post.author?.displayName || "Community member";
      const meta = document.createElement("div");
      meta.className = "dashboard-post-meta";
      meta.textContent = formatDashboardDate(post.createdAt);
      identity.append(author, meta);
      header.appendChild(identity);
      const body = document.createElement("p");
      body.className = "dashboard-post-body";
      body.textContent = post.body;
      const actions = document.createElement("div");
      actions.className = "dashboard-post-actions";
      const fullFeed = document.createElement("a");
      fullFeed.href = `community.html#post-${encodeURIComponent(post.id)}`;
      fullFeed.textContent = "View comments and reactions";
      actions.appendChild(fullFeed);
      card.append(header, body, actions);
      feed.appendChild(card);
    }
    dashboardFeedCursor = result.nextCursor;
    dashboardFeedHasMore = result.hasMore;
    more.hidden = !dashboardFeedHasMore;
  } catch (error) {
    feed.replaceChildren();
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = getSafeErrorMessage(error);
    feed.appendChild(empty);
  } finally {
    more.disabled = false;
  }
}

const dashboardPostBody = document.getElementById("dashboardPostBody");
dashboardPostBody.addEventListener("input", () => {
  document.getElementById("dashboardPostCount").textContent =
    `${dashboardPostBody.value.length} / 3000`;
});
document.getElementById("dashboardPostForm").addEventListener("submit", async event => {
  event.preventDefault();
  const body = dashboardPostBody.value.trim();
  if (!body) return;
  const submit = event.currentTarget.querySelector("button");
  submit.disabled = true;
  try {
    await apiRequest("/community/posts", { method: "POST", body: { body } });
    dashboardPostBody.value = "";
    document.getElementById("dashboardPostCount").textContent = "0 / 3000";
    await loadDashboardFeed();
  } catch (error) {
    window.alert(getSafeErrorMessage(error));
  } finally {
    submit.disabled = false;
  }
});
document.getElementById("dashboardFeedRefresh").addEventListener("click", () => loadDashboardFeed());
document.getElementById("dashboardFeedMore").addEventListener("click", () => loadDashboardFeed({ append: true }));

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
  .then(async context => {
    await initializeDashboard(context);
    await loadDashboardFeed();
  })
  .catch(error => {
    console.error("Could not initialize the student dashboard.", error);
    window.alert(getSafeErrorMessage(error));
  });
