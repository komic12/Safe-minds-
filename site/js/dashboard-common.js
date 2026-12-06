import { io } from "./socket-client.bundle.js";
import { apiRequest, getSafeErrorMessage, signOut, socketOrigin } from "./api.js";

const state = {
  user: null,
  profile: null,
  conversations: [],
  conversationSearch: "",
  conversationSearchPage: 1,
  conversationSearchHasMore: false,
  selectedConversationId: null,
  messages: [],
  messageIds: new Set(),
  messageSending: false,
  historyCursor: null,
  socket: null,
  typingTimer: null,
  logoutInProgress: false
};
let resolveDashboardReady;
export const dashboardReady = new Promise(resolve => {
  resolveDashboardReady = resolve;
});
let conversationLoadVersion = 0;
let messageLoadVersion = 0;
let conversationSearchTimer;

function showProfileMessage(text, isError = false) {
  const element = document.getElementById("profileMessage");
  if (!element) return;
  element.textContent = text;
  element.style.display = "block";
  element.style.background = isError ? "#fff0f0" : "#eaf8f3";
  element.style.color = isError ? "#a32626" : "#087e57";
}

function showEmpty(container, text) {
  container.replaceChildren();
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.textContent = text;
  container.appendChild(empty);
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatConversationTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? formatTime(date)
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function initials(displayName) {
  return displayName.trim().split(/\s+/).slice(0, 2)
    .map(part => part.charAt(0)).join("").toUpperCase() || "SM";
}

function appendMessage(message, { prepend = false } = {}) {
  if (state.messageIds.has(message.id)) return;
  state.messageIds.add(message.id);

  const list = document.getElementById("messageList");
  list.querySelector(".empty-state")?.remove();
  const bubble = document.createElement("div");
  bubble.className = "message-bubble" +
    (message.senderUserId === state.user.id ? " mine" : "");
  bubble.textContent = message.text;
  const meta = document.createElement("span");
  meta.className = "message-meta";
  meta.textContent = formatTime(message.createdAt);
  bubble.appendChild(meta);

  if (prepend) {
    list.insertBefore(bubble, list.firstChild);
  } else {
    list.appendChild(bubble);
    list.scrollTop = list.scrollHeight;
  }
}

function renderTyping(isTyping, displayName = "Member") {
  const header = document.getElementById("chatHeader");
  if (!header) return;
  header.querySelector(".typing-status")?.remove();
  if (!isTyping) return;

  const status = document.createElement("span");
  status.className = "typing-status subtext";
  status.textContent = `${displayName} is typing...`;
  (header.querySelector(".chat-contact") || header).appendChild(status);
}

async function loadProfile() {
  const response = await apiRequest("/users/me");
  state.profile = response.user;

  const nameInput = document.getElementById("displayName");
  if (nameInput) nameInput.value = state.profile.displayName;
  const inviteCode = document.getElementById("inviteCode");
  if (inviteCode) inviteCode.textContent = state.profile.inviteCode || "Unavailable";
  const headerProfile = document.querySelector(".profile, #headerProfile");
  if (headerProfile) {
    headerProfile.textContent = state.profile.displayName || state.profile.email;
  }
  const welcomeName = document.getElementById("welcomeName");
  if (welcomeName) welcomeName.textContent = `Welcome, ${state.profile.displayName}`;
  const profileStatus = document.getElementById("profileStatus");
  if (profileStatus) profileStatus.textContent = state.profile.displayName ? "Complete" : "Needs update";
  const verificationStatus = document.getElementById("verificationStatus");
  if (verificationStatus) {
    verificationStatus.textContent = state.profile.counsellorVerified
      ? "Verified"
      : "Pending administrator verification";
  }
}

function observeProfileForm() {
  const form = document.getElementById("profileForm");
  if (!form) return;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const displayName = document.getElementById("displayName").value.trim();
    if (displayName.length < 2 || displayName.length > 80) {
      showProfileMessage("The name must contain between 2 and 80 characters.", true);
      return;
    }

    const button = form.querySelector("button");
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "Saving...";
    try {
      const result = await apiRequest("/users/me", {
        method: "PATCH",
        body: { displayName }
      });
      state.profile = result.user;
      const headerProfile = document.querySelector(".profile, #headerProfile");
      if (headerProfile) headerProfile.textContent = displayName;
      const welcomeName = document.getElementById("welcomeName");
      if (welcomeName) welcomeName.textContent = `Welcome, ${displayName}`;
      showProfileMessage("Your profile name has been updated.");
    } catch (error) {
      showProfileMessage(getSafeErrorMessage(error), true);
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  });
}

async function loadInvitations() {
  const result = await apiRequest("/invitations");
  const invitations = result.invitations.filter(invitation =>
    invitation.toUid === state.user.id && invitation.status === "pending"
  );
  const list = document.getElementById("invitationList");
  if (!list) return;
  list.replaceChildren();

  for (const invitation of invitations) {
    const row = document.createElement("div");
    row.className = "invitation-row";
    const identity = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = invitation.fromName || "Safer Minds member";
    const status = document.createElement("span");
    status.className = "subtext";
    status.textContent = "Pending invitation";
    identity.append(name, status);

    const actions = document.createElement("div");
    const accept = document.createElement("button");
    accept.className = "action";
    accept.type = "button";
    accept.textContent = "Accept";
    accept.addEventListener("click", () => acceptInvitation(invitation.id));
    const decline = document.createElement("button");
    decline.className = "action light";
    decline.type = "button";
    decline.textContent = "Decline";
    decline.addEventListener("click", () => declineInvitation(invitation.id));
    actions.append(accept, decline);
    row.append(identity, actions);
    list.appendChild(row);
  }

  if (invitations.length === 0) showEmpty(list, "No pending invitations.");
  const invitationCount = document.getElementById("invitationCount");
  if (invitationCount) invitationCount.textContent = String(invitations.length);
  const pendingCount = document.getElementById("pendingRequestsCount");
  if (pendingCount) pendingCount.textContent = String(invitations.length);
}

async function acceptInvitation(invitationId) {
  try {
    await apiRequest(`/invitations/${encodeURIComponent(invitationId)}/accept`, {
      method: "POST",
      body: {}
    });
    await Promise.all([loadInvitations(), loadConversations()]);
    if (document.getElementById("chat")) {
      document.querySelector('[data-view="chat"]')?.click();
    } else {
      window.location.hash = "#conversations";
    }
  } catch (error) {
    window.alert(getSafeErrorMessage(error));
  }
}

async function declineInvitation(invitationId) {
  try {
    await apiRequest(`/invitations/${encodeURIComponent(invitationId)}/decline`, {
      method: "POST",
      body: {}
    });
    await loadInvitations();
  } catch (error) {
    window.alert(getSafeErrorMessage(error));
  }
}

async function loadNotifications() {
  const list = document.getElementById("notificationList");
  if (!list) return;

  const result = await apiRequest("/notifications");
  list.replaceChildren();
  const unreadStatus = document.getElementById("notificationUnreadCount");
  if (unreadStatus) {
    unreadStatus.textContent = result.unreadCount
      ? `${result.unreadCount} unread notification${result.unreadCount === 1 ? "" : "s"}.`
      : "You are up to date.";
  }
  const markAll = document.getElementById("markAllNotifications");
  if (markAll) {
    markAll.hidden = result.unreadCount === 0;
    markAll.onclick = async () => {
      try {
        await apiRequest("/notifications/read-all", { method: "PATCH", body: {} });
        await loadNotifications();
      } catch (error) {
        showProfileMessage(getSafeErrorMessage(error), true);
      }
    };
  }

  for (const notification of result.notifications) {
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.justifyContent = "space-between";
    row.style.alignItems = "center";
    row.style.gap = "12px";
    row.style.padding = "10px 0";
    row.style.borderTop = "1px solid #e8edf2";

    const content = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = notification.title;
    const body = document.createElement("p");
    body.className = "subtext";
    body.style.margin = "4px 0 0";
    body.textContent = notification.body;
    content.append(title, body);
    if (!notification.readAt) {
      const readButton = document.createElement("button");
      readButton.className = "action light";
      readButton.type = "button";
      readButton.textContent = "Mark read";
      readButton.addEventListener("click", async () => {
        try {
          await apiRequest(`/notifications/${encodeURIComponent(notification.id)}/read`, {
            method: "PATCH",
            body: {}
          });
          await loadNotifications();
        } catch (error) {
          showProfileMessage(getSafeErrorMessage(error), true);
        }
      });
      row.append(content, readButton);
    } else {
      row.appendChild(content);
    }
    list.appendChild(row);
  }

  if (result.notifications.length === 0) {
    showEmpty(list, "No notifications yet.");
  }
}

async function loadConversations(searchQuery = state.conversationSearch, { append = false } = {}) {
  const search = searchQuery.trim();
  state.conversationSearch = search;
  const version = ++conversationLoadVersion;
  if (search.length === 1) {
    state.conversations = [];
    state.conversationSearchHasMore = false;
    renderConversations();
    return;
  }

  let result;
  if (search.length >= 2) {
    const page = append ? state.conversationSearchPage + 1 : 1;
    const query = new URLSearchParams({ q: search, page: String(page), limit: "20" });
    result = await apiRequest(`/conversations/search?${query}`);
    if (version !== conversationLoadVersion) return;
    state.conversationSearchPage = page;
    state.conversationSearchHasMore = result.hasMore;
    state.conversations = append
      ? state.conversations.concat(result.conversations)
      : result.conversations;
  } else {
    result = await apiRequest("/conversations");
    if (version !== conversationLoadVersion) return;
    state.conversationSearchPage = 1;
    state.conversationSearchHasMore = false;
    state.conversations = result.conversations;
  }
  renderConversations();
}

function renderConversations() {
  const list = document.getElementById("roomList");
  if (!list) return;
  list.replaceChildren();
  const roomCount = document.getElementById("roomCount");
  if (roomCount) roomCount.textContent = String(state.conversations.length);
  const activeCount = document.getElementById("activeConversationsCount");
  if (activeCount) activeCount.textContent = String(state.conversations.length);

  for (const conversation of state.conversations) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "room-row";
    row.setAttribute("aria-pressed", String(conversation.id === state.selectedConversationId));
    const displayName = conversation.otherUser.displayName || "Safer Minds member";
    const avatar = document.createElement("span");
    avatar.className = "room-avatar";
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = initials(displayName);
    const content = document.createElement("span");
    content.className = "room-content";
    const top = document.createElement("span");
    top.className = "room-top";
    const name = document.createElement("strong");
    name.className = "room-name";
    name.textContent = displayName;
    const time = document.createElement("time");
    time.className = "room-time";
    const latestAt = conversation.lastMessage?.createdAt;
    time.textContent = latestAt ? formatConversationTime(latestAt) : "";
    time.hidden = !time.textContent;
    if (time.textContent) time.dateTime = new Date(latestAt).toISOString();
    top.append(name, time);
    const preview = document.createElement("span");
    preview.className = "room-preview";
    const latestText = conversation.lastMessage?.text;
    preview.textContent = latestText
      ? `${latestText.slice(0, 100)}${latestText.length > 100 ? "..." : ""}`
      : "No messages yet";
    content.append(top, preview);
    row.append(avatar, content);
    row.addEventListener("click", () => openConversation(conversation));
    list.appendChild(row);
  }

  if (state.conversations.length === 0) {
    const message = state.conversationSearch.length === 1
      ? "Enter at least two characters to search conversations."
      : state.conversationSearch
        ? "No conversations match this search."
        : "No accepted conversations.";
    showEmpty(list, message);
  }
  const loadMore = document.getElementById("conversationLoadMore");
  if (loadMore) {
    loadMore.hidden = !state.conversationSearch || !state.conversationSearchHasMore;
  }
}

function observeConversationSearch() {
  const input = document.getElementById("conversationSearch");
  if (!input) return;
  const list = document.getElementById("roomList");
  const clear = document.getElementById("conversationSearchClear");
  const loadMore = document.getElementById("conversationLoadMore");
  input.addEventListener("input", () => {
    state.conversationSearch = input.value.trim();
    clearTimeout(conversationSearchTimer);
    if (state.conversationSearch.length < 2) {
      loadConversations(state.conversationSearch).catch(error => {
        showEmpty(list, getSafeErrorMessage(error));
      });
      return;
    }
    showEmpty(list, "Searching conversations...");
    conversationSearchTimer = setTimeout(() => {
      loadConversations(state.conversationSearch).catch(error => {
        showEmpty(list, getSafeErrorMessage(error));
      });
    }, 300);
  });
  clear?.addEventListener("click", () => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  });
  loadMore?.addEventListener("click", async () => {
    loadMore.disabled = true;
    try {
      await loadConversations(state.conversationSearch, { append: true });
    } catch (error) {
      showEmpty(list, getSafeErrorMessage(error));
    } finally {
      loadMore.disabled = false;
    }
  });
}

async function loadMessages(conversationId, cursor = null, prepend = false) {
  const version = ++messageLoadVersion;
  const query = new URLSearchParams({ limit: "50" });
  if (cursor) query.set("before", cursor);
  const result = await apiRequest(
    `/conversations/${encodeURIComponent(conversationId)}/messages?${query}`
  );
  if (version !== messageLoadVersion || conversationId !== state.selectedConversationId) return;
  const list = document.getElementById("messageList");
  if (!prepend) {
    list.replaceChildren();
    state.messages = [];
    state.messageIds.clear();
  }

  const previousHeight = list.scrollHeight;
  for (const message of result.messages) {
    state.messages.push(message);
    appendMessage(message, { prepend });
  }
  if (prepend) list.scrollTop = list.scrollHeight - previousHeight;
  state.historyCursor = result.nextCursor;

  const loadOlderButton = document.getElementById("loadOlderButton");
  if (loadOlderButton) loadOlderButton.hidden = !result.hasMore;
  if (!prepend) list.scrollTop = list.scrollHeight;
  if (!result.messages.length && !prepend) showEmpty(list, "No messages yet. Start the conversation.");
}

async function openConversation(conversation) {
  if (
    state.selectedConversationId &&
    state.selectedConversationId !== conversation.id
  ) {
    state.socket?.emit("typing:stop", {
      conversationId: state.selectedConversationId
    });
  }
  clearTimeout(state.typingTimer);
  state.selectedConversationId = conversation.id;
  document.getElementById("chatLayout")?.classList.add("has-active-conversation");
  renderConversations();
  const header = document.getElementById("chatHeader");
  const backButton = header.querySelector("#chatBackButton");
  header.replaceChildren();
  if (backButton) header.appendChild(backButton);
  const displayName = conversation.otherUser.displayName || "Safer Minds member";
  const avatar = document.createElement("span");
  avatar.className = "chat-contact-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = initials(displayName);
  const contact = document.createElement("div");
  contact.className = "chat-contact";
  const name = document.createElement("strong");
  name.textContent = displayName;
  const details = document.createElement("span");
  details.textContent = conversation.otherUser.counsellorVerified
    ? "Verified counsellor"
    : conversation.relationship === "counsellor"
      ? "Counsellor conversation"
      : "Private conversation";
  contact.append(name, details);
  header.append(avatar, contact);
  state.messages = [];
  state.messageIds.clear();
  state.historyCursor = null;
  showEmpty(document.getElementById("messageList"), "Loading messages...");
  document.getElementById("loadOlderButton").hidden = true;
  document.getElementById("messageText").disabled = false;
  document.getElementById("sendButton").disabled = state.messageSending;
  renderTyping(false);

  try {
    await loadMessages(conversation.id);
    if (state.selectedConversationId !== conversation.id) return;
    state.socket?.emit("conversation:join", { conversationId: conversation.id }, result => {
      if (!result?.ok && state.selectedConversationId === conversation.id) {
        window.alert("The conversation could not be opened. Refresh and try again.");
      }
    });
  } catch (error) {
    showEmpty(document.getElementById("messageList"), getSafeErrorMessage(error));
  }
}

function observeSocket() {
  state.socket = io(socketOrigin, { withCredentials: true });
  state.socket.on("invitations:changed", () => {
    loadInvitations().catch(error => console.error("Could not refresh invitations.", error));
  });
  state.socket.on("conversations:changed", () => {
    loadConversations().catch(error => console.error("Could not refresh conversations.", error));
  });
  state.socket.on("notifications:changed", () => {
    loadNotifications()
      .catch(error => console.error("Could not refresh notifications.", error))
      .finally(() => {
        window.dispatchEvent(new CustomEvent("safe-minds-notifications-changed"));
      });
  });
  state.socket.on("message:new", message => {
    if (message.conversationId === state.selectedConversationId) appendMessage(message);
    loadConversations().catch(error => console.error("Could not refresh conversations.", error));
  });
  state.socket.on("typing:changed", event => {
    if (event.conversationId !== state.selectedConversationId || event.userId === state.user.id) return;
    renderTyping(event.isTyping, event.displayName);
  });
  state.socket.on("auth:role-changed", () => {
    state.socket.disconnect();
    window.location.replace("login.html");
  });
  state.socket.on("disconnect", reason => {
    if (reason === "io server disconnect") window.location.replace("login.html");
  });
  state.socket.on("connect_error", () => {
    console.warn("Live chat is unavailable; messages can still be sent.");
  });
}

function observeComposer() {
  const messageInput = document.getElementById("messageText");
  const messageForm = document.getElementById("messageForm");
  messageInput.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    messageForm.requestSubmit();
  });
  messageInput.addEventListener("input", () => {
    if (!state.selectedConversationId || !state.socket) return;
    state.socket.emit("typing:start", { conversationId: state.selectedConversationId });
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      state.socket.emit("typing:stop", { conversationId: state.selectedConversationId });
    }, 1500);
  });

  document.getElementById("loadOlderButton")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    if (!state.historyCursor || !state.selectedConversationId) return;
    button.disabled = true;
    try {
      await loadMessages(state.selectedConversationId, state.historyCursor, true);
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
    } finally {
      button.disabled = false;
    }
  });

  messageForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!state.selectedConversationId || state.messageSending) return;
    const text = messageInput.value.trim();
    if (!text || text.length > 2000) return;
    const conversationId = state.selectedConversationId;
    const button = document.getElementById("sendButton");
    state.messageSending = true;
    button.disabled = true;
    button.textContent = "Sending...";
    messageForm.setAttribute("aria-busy", "true");
    try {
      const result = await apiRequest(
        `/conversations/${encodeURIComponent(conversationId)}/messages`,
        { method: "POST", body: { text } }
      );
      if (state.selectedConversationId === conversationId) {
        appendMessage(result.message);
        if (messageInput.value.trim() === text) messageInput.value = "";
      }
      state.socket?.emit("typing:stop", { conversationId });
      loadConversations().catch(error => {
        console.error("Could not refresh conversations.", error);
      });
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
    } finally {
      state.messageSending = false;
      button.disabled = !state.selectedConversationId;
      button.textContent = "Send";
      messageForm.removeAttribute("aria-busy");
    }
  });
}

function observeChatNavigation() {
  document.getElementById("chatBackButton")?.addEventListener("click", () => {
    document.getElementById("chatLayout")?.classList.remove("has-active-conversation");
    document.querySelector('#roomList .room-row[aria-pressed="true"]')?.focus();
  });
}

function observeLogout() {
  const button = document.getElementById("logoutButton");
  const label = button?.querySelector(".signout-label");
  button?.addEventListener("click", async () => {
    if (state.logoutInProgress) return;
    state.logoutInProgress = true;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (label) label.textContent = "Signing out...";
    try {
      await signOut();
      state.socket?.disconnect();
      window.location.replace("login.html");
    } catch (error) {
      state.logoutInProgress = false;
      button.disabled = false;
      button.removeAttribute("aria-busy");
      if (label) label.textContent = "Sign Out";
      window.alert(`Could not sign out. ${getSafeErrorMessage(error)}`);
    }
  });
}

export async function initializeDashboard({ user, role }) {
  state.user = user;
  observeLogout();
  observeSocket();
  resolveDashboardReady?.({ user, role, socket: state.socket });
  resolveDashboardReady = null;
  await loadProfile();
  observeProfileForm();
  observeComposer();
  observeConversationSearch();
  observeChatNavigation();

  try {
    await Promise.all([loadInvitations(), loadConversations(), loadNotifications()]);
  } catch (error) {
    console.error("Could not load dashboard data.", error);
    const message = getSafeErrorMessage(error);
    const invitationList = document.getElementById("invitationList");
    const roomList = document.getElementById("roomList");
    if (invitationList) showEmpty(invitationList, message);
    if (roomList) showEmpty(roomList, message);
  }

  if (role === "counsellor") {
    const profile = document.querySelector(".profile");
    if (profile) profile.textContent = state.profile.displayName || state.profile.email;
  }
}

export async function searchMembers(name, page = 1) {
  const query = new URLSearchParams({ name, page: String(page), limit: "20" });
  const response = await apiRequest(`/users/search?${query}`);
  return response;
}

export async function sendInvitation(targetUserId) {
  return apiRequest("/invitations", {
    method: "POST",
    body: { targetUserId, relationship: "friend" }
  });
}
