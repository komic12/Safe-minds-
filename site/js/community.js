import { io } from "./socket-client.bundle.js";
import {
  apiRequest,
  getCurrentUser,
  getSafeErrorMessage,
  socketOrigin,
  signOut
} from "./api.js";

document.documentElement.style.visibility = "hidden";

const state = {
  user: null,
  cursor: null,
  hasMore: false,
  loading: false,
  refreshPending: false,
  postIds: new Set(),
  comments: new Map(),
  commentCursors: new Map(),
  replyTargets: new Map(),
  reportTarget: null,
  sharedPostId: null,
  socket: null,
  communitySearchPage: 1,
  communitySearchHasMore: false,
  communitySearchResults: { posts: [], members: [] },
  communitySearchRequest: 0,
  communitySearchController: null,
  communitySearchTimer: null,
  communitySearchActive: false
};

const reactions = [
  ["proud", "Proud of you"],
  ["congratulations", "Congratulations"],
  ["keep_going", "Keep going"],
  ["inspiring", "Inspiring"],
  ["well_done", "Well done"]
];

function showNotice(message, isError = false) {
  const notice = document.getElementById("pageNotice");
  notice.textContent = message;
  notice.classList.toggle("error", isError);
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Just now"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function createButton(label, className = "post-text-button") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  return button;
}

function renderComment(comment, isReply = false) {
  const item = document.createElement("article");
  item.className = `community-comment${isReply ? " reply" : ""}`;
  const author = document.createElement("div");
  author.className = "comment-author";
  author.textContent = comment.author.displayName || "Community member";
  const body = document.createElement("p");
  body.className = "comment-body";
  body.textContent = comment.body;
  const actions = document.createElement("div");
  if (!isReply) {
    const reply = createButton("Reply");
    reply.addEventListener("click", event => {
      state.replyTargets.set(comment.postId, comment);
      const section = event.currentTarget.closest(".community-comments");
      section.querySelector(".community-reply-status").textContent =
        `Replying to ${comment.author.displayName}.`;
      section.querySelector(".community-comment-form textarea").focus();
    });
    actions.appendChild(reply);
  }
  if (comment.isAuthor) {
    const remove = createButton("Delete");
    remove.addEventListener("click", async () => {
      if (!window.confirm("Delete this comment?")) return;
      try {
        await apiRequest(`/community/comments/${encodeURIComponent(comment.id)}`, {
          method: "DELETE"
        });
        await loadComments(comment.postId, item.closest(".community-comments"), true);
        await loadFeed({ reset: true });
      } catch (error) {
        showNotice(getSafeErrorMessage(error), true);
      }
    });
    actions.appendChild(remove);
  } else {
    const report = createButton("Report");
    report.addEventListener("click", () => openReport("comment", comment.id));
    actions.appendChild(report);
  }
  item.append(author, body, actions);
  return item;
}

function renderComments(postId, section) {
  const list = section.querySelector(".community-comment-list");
  list.replaceChildren();
  const comments = state.comments.get(postId) || [];
  const byParent = new Map();
  for (const comment of comments) {
    if (!comment.parentCommentId) continue;
    const replies = byParent.get(comment.parentCommentId) || [];
    replies.push(comment);
    byParent.set(comment.parentCommentId, replies);
  }
  const roots = comments.filter(comment => !comment.parentCommentId);
  for (const root of roots) {
    list.appendChild(renderComment(root));
    for (const reply of byParent.get(root.id) || []) {
      list.appendChild(renderComment(reply, true));
    }
  }
  for (const comment of comments) {
    if (comment.parentCommentId && !roots.some(root => root.id === comment.parentCommentId)) {
      list.appendChild(renderComment(comment, true));
    }
  }
  if (!comments.length) {
    const empty = document.createElement("p");
    empty.className = "subtext";
    empty.textContent = "No comments yet.";
    list.appendChild(empty);
  }
}

async function loadComments(postId, section, reset = false) {
  const params = new URLSearchParams({ limit: "30" });
  const cursor = reset ? null : state.commentCursors.get(postId);
  if (cursor) params.set("after", cursor);
  const result = await apiRequest(
    `/community/posts/${encodeURIComponent(postId)}/comments?${params}`
  );
  const comments = reset ? [] : (state.comments.get(postId) || []);
  state.comments.set(postId, comments.concat(result.comments));
  state.commentCursors.set(postId, result.nextCursor);
  section.querySelector(".load-comments-button").hidden = !result.hasMore;
  renderComments(postId, section);
}

function createCommentSection(post) {
  const section = document.createElement("section");
  section.className = "community-comments";
  section.hidden = true;
  const list = document.createElement("div");
  list.className = "community-comment-list";
  const more = document.createElement("button");
  more.className = "community-button community-button-secondary load-comments-button";
  more.type = "button";
  more.textContent = "Load more comments";
  more.hidden = true;
  more.addEventListener("click", async () => {
    more.disabled = true;
    try {
      await loadComments(post.id, section);
    } catch (error) {
      showNotice(getSafeErrorMessage(error), true);
    } finally {
      more.disabled = false;
    }
  });

  const replyStatus = document.createElement("p");
  replyStatus.className = "community-reply-status subtext";
  const form = document.createElement("form");
  form.className = "community-comment-form";
  const textarea = document.createElement("textarea");
  textarea.maxLength = 1200;
  textarea.rows = 3;
  textarea.required = true;
  textarea.placeholder = "Write a supportive comment or reply…";
  textarea.setAttribute("aria-label", "Write a comment");
  const submit = document.createElement("button");
  submit.className = "community-button";
  submit.type = "submit";
  submit.textContent = "Comment";
  form.append(textarea, submit);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const body = textarea.value.trim();
    if (!body) return;
    submit.disabled = true;
    try {
      await apiRequest(`/community/posts/${encodeURIComponent(post.id)}/comments`, {
        method: "POST",
        body: { body, parentCommentId: state.replyTargets.get(post.id)?.id || null }
      });
      textarea.value = "";
      state.replyTargets.delete(post.id);
      replyStatus.textContent = "";
      await loadComments(post.id, section, true);
      await loadFeed({ reset: true });
    } catch (error) {
      showNotice(getSafeErrorMessage(error), true);
    } finally {
      submit.disabled = false;
    }
  });
  section.append(list, more, replyStatus, form);
  return section;
}

function openReport(targetType, targetId) {
  state.reportTarget = { targetType, targetId };
  document.getElementById("reportDetails").value = "";
  const dialog = document.getElementById("reportDialog");
  if (typeof dialog.showModal === "function") dialog.showModal();
  else showNotice("Reporting is not supported by this browser.", true);
}

function renderPost(post, featured = false) {
  const card = document.createElement("article");
  card.className = "community-post";
  card.id = `post-${post.id}`;
  if (featured) card.classList.add("featured-post");

  const heading = document.createElement("div");
  heading.className = "post-header";
  const identity = document.createElement("div");
  const author = document.createElement("div");
  author.className = "post-author";
  author.textContent = post.author.displayName || "Community member";
  const meta = document.createElement("div");
  meta.className = "post-meta";
  meta.textContent = formatDate(post.createdAt);
  identity.append(author, meta);

  const menu = document.createElement("div");
  menu.className = "post-menu";
  if (post.isAuthor) {
    const edit = createButton("Edit");
    const remove = createButton("Delete");
    menu.append(edit, remove);
    edit.addEventListener("click", () => {
      if (card.querySelector(".community-edit-form")) return;
      const form = document.createElement("form");
      form.className = "community-edit-form";
      const textarea = document.createElement("textarea");
      textarea.maxLength = 3000;
      textarea.required = true;
      textarea.value = post.body;
      const save = document.createElement("button");
      save.className = "community-button";
      save.textContent = "Save edit";
      const cancel = createButton("Cancel");
      form.append(textarea, save, cancel);
      cancel.addEventListener("click", () => form.remove());
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        try {
          await apiRequest(`/community/posts/${encodeURIComponent(post.id)}`, {
            method: "PATCH",
            body: { body: textarea.value.trim() }
          });
          await loadFeed({ reset: true });
        } catch (error) {
          showNotice(getSafeErrorMessage(error), true);
          save.disabled = false;
        }
      });
      card.insertBefore(form, bodyElement);
    });
    remove.addEventListener("click", async () => {
      if (!window.confirm("Delete this post? Its comments and moderation history will be retained.")) return;
      try {
        await apiRequest(`/community/posts/${encodeURIComponent(post.id)}`, {
          method: "DELETE"
        });
        await loadFeed({ reset: true });
      } catch (error) {
        showNotice(getSafeErrorMessage(error), true);
      }
    });
  } else {
    const report = createButton("Report");
    menu.appendChild(report);
    report.addEventListener("click", () => openReport("post", post.id));
  }

  const bodyElement = document.createElement("p");
  bodyElement.className = "post-body";
  bodyElement.textContent = post.body;
  const edited = document.createElement("span");
  edited.className = "post-edited";
  edited.textContent = post.edited ? "Edited" : "";

  const actions = document.createElement("div");
  actions.className = "post-actions";
  for (const [type, label] of reactions) {
    const count = post.reactions[type] || 0;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = count ? `${label} · ${count}` : label;
    button.setAttribute("aria-pressed", String(post.myReaction === type));
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await apiRequest(`/community/posts/${encodeURIComponent(post.id)}/reactions`, {
          method: "POST",
          body: { type }
        });
        await loadFeed({ reset: true });
      } catch (error) {
        showNotice(getSafeErrorMessage(error), true);
        button.disabled = false;
      }
    });
    actions.appendChild(button);
  }
  const commentsButton = createButton(`Comments · ${post.commentCount}`);
  commentsButton.addEventListener("click", async () => {
    const section = card.querySelector(".community-comments");
    const opening = section.hidden;
    section.hidden = !opening;
    if (opening && !state.comments.has(post.id)) {
      try {
        await loadComments(post.id, section, true);
      } catch (error) {
        showNotice(getSafeErrorMessage(error), true);
      }
    }
  });
  actions.appendChild(commentsButton);

  const share = createButton("Share");
  share.addEventListener("click", async () => {
    const url = new URL("community.html", window.location.href);
    url.searchParams.set("post", post.id);
    try {
      if (navigator.share) {
        await navigator.share({ title: "SafeSocial community post", url: url.href });
      } else {
        await navigator.clipboard.writeText(url.href);
        showNotice("Link copied. Share it with someone you trust.");
      }
    } catch (error) {
      if (error.name !== "AbortError") showNotice("Could not share this link.", true);
    }
  });
  actions.appendChild(share);

  const comments = createCommentSection(post);
  heading.append(identity, menu);
  card.append(heading, bodyElement, edited, actions, comments);
  return card;
}

function renderCommunitySearchResults({ append = false } = {}) {
  const container = document.getElementById("communitySearchResults");
  if (!append) container.replaceChildren();
  const { posts, members } = state.communitySearchResults;
  if (!posts.length && !members.length) {
    const empty = document.createElement("p");
    empty.className = "community-empty";
    empty.textContent = "No matching posts or members found.";
    container.appendChild(empty);
    return;
  }

  if (members.length && !container.querySelector('[data-search-group="members"]')) {
    const group = document.createElement("section");
    group.className = "community-search-group";
    group.dataset.searchGroup = "members";
    const title = document.createElement("h3");
    title.textContent = "Relevant members";
    group.appendChild(title);
    container.appendChild(group);
  }
  const memberGroup = container.querySelector('[data-search-group="members"]');
  for (const member of members) {
    if ([...container.querySelectorAll("[data-member-id]")]
      .some(row => row.dataset.memberId === member.id)) continue;
    const row = document.createElement("div");
    row.className = "community-search-member";
    row.dataset.memberId = member.id;
    const identity = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = member.displayName;
    const status = document.createElement("span");
    status.textContent = member.counsellorVerified
      ? "Verified counsellor"
      : "Safer Minds member";
    identity.append(name, status);
    const invite = document.createElement("button");
    invite.type = "button";
    invite.className = "community-button community-button-secondary";
    invite.textContent = "Invite";
    invite.addEventListener("click", async () => {
      invite.disabled = true;
      try {
        await apiRequest("/invitations", {
          method: "POST",
          body: { targetUserId: member.id, relationship: "friend" }
        });
        invite.textContent = "Invitation sent";
      } catch (error) {
        invite.disabled = false;
        showNotice(getSafeErrorMessage(error), true);
      }
    });
    row.append(identity, invite);
    memberGroup?.appendChild(row);
  }

  if (posts.length && !container.querySelector('[data-search-group="posts"]')) {
    const group = document.createElement("section");
    group.className = "community-search-group";
    group.dataset.searchGroup = "posts";
    const title = document.createElement("h3");
    title.textContent = "SafeSocial posts";
    group.appendChild(title);
    container.appendChild(group);
  }
  const postGroup = container.querySelector('[data-search-group="posts"]');
  for (const post of posts) {
    if ([...container.querySelectorAll("[data-post-id]")]
      .some(row => row.dataset.postId === post.id)) continue;
    const row = document.createElement("article");
    row.className = "community-search-member";
    row.dataset.postId = post.id;
    const copy = document.createElement("div");
    const author = document.createElement("strong");
    author.textContent = post.author.displayName || "Community member";
    const preview = document.createElement("p");
    preview.className = "community-search-empty";
    preview.textContent = post.preview;
    copy.append(author, preview);
    const link = document.createElement("a");
    link.href = `community.html?post=${encodeURIComponent(post.id)}`;
    link.textContent = "View post";
    row.append(copy, link);
    postGroup?.appendChild(row);
  }
}

async function loadCommunitySearch({ append = false } = {}) {
  const input = document.getElementById("communitySearchInput");
  const container = document.getElementById("communitySearchResults");
  const feed = document.getElementById("communityFeed");
  const feedHeading = document.querySelector(".feed-heading");
  const feedMore = document.getElementById("loadMoreButton");
  const loadMore = document.getElementById("communitySearchMore");
  const query = input.value.trim();
  if (query.length < 2) {
    loadMore.hidden = true;
    loadMore.disabled = false;
    state.communitySearchHasMore = false;
    state.communitySearchPage = 1;
    if (!query) {
      state.communitySearchRequest++;
      state.communitySearchController?.abort();
      state.communitySearchResults = { posts: [], members: [] };
      container.hidden = true;
      state.communitySearchActive = false;
      loadMore.hidden = true;
      feed.hidden = false;
      feedHeading.hidden = false;
      feedMore.hidden = !state.hasMore;
      return;
    }
    container.hidden = false;
    state.communitySearchActive = true;
    feed.hidden = true;
    feedHeading.hidden = true;
    feedMore.hidden = true;
    container.replaceChildren();
    const message = document.createElement("p");
    message.className = "community-empty";
    message.textContent = "Enter at least two characters to search.";
    container.appendChild(message);
    loadMore.hidden = true;
    return;
  }

  state.communitySearchController?.abort();
  state.communitySearchController = new AbortController();
  const requestId = ++state.communitySearchRequest;
  const page = append ? state.communitySearchPage + 1 : 1;
  container.hidden = false;
  state.communitySearchActive = true;
  feed.hidden = true;
  feedHeading.hidden = true;
  feedMore.hidden = true;
  loadMore.hidden = true;
  if (!append) {
    state.communitySearchResults = { posts: [], members: [] };
    container.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "community-empty";
    loading.textContent = "Searching posts and members...";
    container.appendChild(loading);
  }
  loadMore.disabled = true;

  try {
    const params = new URLSearchParams({ q: query, page: String(page), limit: "10" });
    const result = await apiRequest(`/community/search?${params}`, {
      signal: state.communitySearchController.signal
    });
    if (requestId !== state.communitySearchRequest || query !== input.value.trim()) return;
    state.communitySearchResults.posts = append
      ? state.communitySearchResults.posts.concat(result.posts)
      : result.posts;
    state.communitySearchResults.members = append
      ? state.communitySearchResults.members.concat(result.members)
      : result.members;
    state.communitySearchPage = page;
    state.communitySearchHasMore = result.pagination.hasMore;
    renderCommunitySearchResults();
    loadMore.hidden = !state.communitySearchHasMore;
  } catch (error) {
    if (error.name === "AbortError" || requestId !== state.communitySearchRequest) return;
    container.replaceChildren();
    const message = document.createElement("p");
    message.className = "community-empty";
    message.textContent = getSafeErrorMessage(error);
    container.appendChild(message);
  } finally {
    if (requestId === state.communitySearchRequest) loadMore.disabled = false;
  }
}

async function loadFeed({ reset = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  const feed = document.getElementById("communityFeed");
  const loadMore = document.getElementById("loadMoreButton");
  const refresh = document.getElementById("refreshFeed");
  if (reset) {
    state.cursor = null;
    state.postIds.clear();
    state.comments.clear();
    state.commentCursors.clear();
    state.replyTargets.clear();
    feed.replaceChildren();
  }
  const button = reset ? refresh : loadMore;
  button.disabled = true;
  if (!feed.childElementCount) {
    const loading = document.createElement("div");
    loading.className = "community-empty";
    loading.textContent = "Loading community posts…";
    feed.appendChild(loading);
  }
  try {
    const params = new URLSearchParams({ limit: "20" });
    if (state.cursor) params.set("before", state.cursor);
    const result = await apiRequest(`/community/posts?${params}`);
    if (reset) feed.replaceChildren();
    for (const post of result.posts) {
      if (post.id === state.sharedPostId || state.postIds.has(post.id)) continue;
      state.postIds.add(post.id);
      feed.appendChild(renderPost(post));
    }
    state.cursor = result.nextCursor;
    state.hasMore = result.hasMore;
    loadMore.hidden = state.communitySearchActive || !result.hasMore;
    if (!feed.childElementCount) {
      const empty = document.createElement("div");
      empty.className = "community-empty";
      empty.textContent = document.getElementById("sharedPostContainer").childElementCount
        ? "That is the latest feed content. You can start a new conversation above."
        : "No community posts yet. You can start the first conversation.";
      feed.appendChild(empty);
    }
  } catch (error) {
    if (!feed.childElementCount) {
      const empty = document.createElement("div");
      empty.className = "community-empty";
      empty.textContent = getSafeErrorMessage(error);
      feed.appendChild(empty);
    } else {
      showNotice(getSafeErrorMessage(error), true);
    }
  } finally {
    state.loading = false;
    button.disabled = false;
    if (state.refreshPending) {
      state.refreshPending = false;
      loadFeed({ reset: true });
    }
  }
}

function refreshFeedFromRealtime() {
  if (state.loading) {
    state.refreshPending = true;
    return;
  }
  loadFeed({ reset: true });
}

async function loadSharedPost() {
  const postId = new URLSearchParams(window.location.search).get("post");
  if (!postId) return;
  try {
    const result = await apiRequest(`/community/posts/${encodeURIComponent(postId)}`);
    state.sharedPostId = postId;
    const container = document.getElementById("sharedPostContainer");
    container.appendChild(renderPost(result.post, true));
    container.hidden = false;
  } catch (error) {
    showNotice(`The shared post is unavailable. ${getSafeErrorMessage(error)}`, true);
  }
}

async function initialize() {
  const user = await getCurrentUser();
  state.user = user;
  document.documentElement.style.visibility = "visible";
  document.getElementById("loginLink").hidden = true;
  document.getElementById("signOutButton").hidden = false;
  document.getElementById("signOutButton").addEventListener("click", async () => {
    try {
      await signOut();
    } finally {
      window.location.replace("login.html");
    }
  });
  if (!user.emailVerified) {
    showNotice("Verify your email address before posting or viewing the community.", true);
    return;
  }

  document.querySelector(".community-composer").hidden = false;
  document.querySelector(".community-feed-section").hidden = false;

  const dashboardPath = {
    student: "dashboard.html",
    counsellor: "counsellor-dashboard.html",
    admin: "admin-dashboard.html"
  }[user.role];
  if (dashboardPath) {
    document.querySelector('a[href="dashboard.html"]').href = dashboardPath;
  }

  document.getElementById("postBody").addEventListener("input", event => {
    document.getElementById("postCharacterCount").textContent =
      `${event.currentTarget.value.length} / 3000`;
  });
  document.getElementById("postForm").addEventListener("submit", async event => {
    event.preventDefault();
    const textarea = document.getElementById("postBody");
    const button = document.getElementById("publishButton");
    const body = textarea.value.trim();
    if (!body) return;
    button.disabled = true;
    try {
      await apiRequest("/community/posts", { method: "POST", body: { body } });
      textarea.value = "";
      document.getElementById("postCharacterCount").textContent = "0 / 3000";
      showNotice("Your post was shared with the community.");
      await loadFeed({ reset: true });
    } catch (error) {
      showNotice(getSafeErrorMessage(error), true);
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("loadMoreButton").addEventListener("click", () => loadFeed());
  document.getElementById("refreshFeed").addEventListener("click", () => loadFeed({ reset: true }));
  const communitySearchInput = document.getElementById("communitySearchInput");
  communitySearchInput.addEventListener("input", () => {
    clearTimeout(state.communitySearchTimer);
    state.communitySearchRequest++;
    state.communitySearchController?.abort();
    const query = communitySearchInput.value.trim();
    if (!query) {
      loadCommunitySearch();
      return;
    }
    state.communitySearchTimer = setTimeout(() => loadCommunitySearch(), 300);
  });
  document.getElementById("communitySearchForm").addEventListener("submit", event => {
    event.preventDefault();
    clearTimeout(state.communitySearchTimer);
    loadCommunitySearch();
  });
  document.getElementById("clearCommunitySearch").addEventListener("click", () => {
    communitySearchInput.value = "";
    loadCommunitySearch();
    communitySearchInput.focus();
  });
  document.getElementById("communitySearchMore").addEventListener("click", () => {
    loadCommunitySearch({ append: true });
  });
  document.getElementById("cancelReport").addEventListener("click", () => {
    document.getElementById("reportDialog").close();
    state.reportTarget = null;
  });
  document.getElementById("reportForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!state.reportTarget) return;
    const submit = document.getElementById("submitReport");
    submit.disabled = true;
    try {
      await apiRequest("/community/reports", {
        method: "POST",
        body: {
          ...state.reportTarget,
          reason: document.getElementById("reportReason").value,
          details: document.getElementById("reportDetails").value.trim()
        }
      });
      document.getElementById("reportDialog").close();
      state.reportTarget = null;
      showNotice("Thank you. Your report was sent privately to moderation.");
    } catch (error) {
      showNotice(getSafeErrorMessage(error), true);
    } finally {
      submit.disabled = false;
    }
  });
  await loadSharedPost();
  await loadFeed({ reset: true });
  state.socket = io(socketOrigin, { withCredentials: true });
  state.socket.on("community:changed", () => {
    if (communitySearchInput.value.trim().length >= 2) {
      loadCommunitySearch();
      return;
    }
    refreshFeedFromRealtime();
  });
  state.socket.on("connect_error", () => {
    showNotice("Live updates are unavailable. Use Refresh to check for new posts.");
  });
}

initialize().catch(error => {
  document.documentElement.style.visibility = "visible";
  if (error.status === 401) {
    window.location.replace("login.html");
    return;
  }
  showNotice(getSafeErrorMessage(error), true);
});
