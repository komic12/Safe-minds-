import { apiRequest, getSafeErrorMessage } from "./api.js";
import { dashboardReady, searchMembers } from "./dashboard-common.js";

const PAGE_SIZE = 20;

function node(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function button(text, className = "action light", type = "button") {
  const element = node("button", className, text);
  element.type = type;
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

function badge(text, modifier = "") {
  return node("span", `groups-badge${modifier ? ` ${modifier}` : ""}`, text);
}

function statusLabel(status) {
  return ({
    pending: "Pending",
    approved: "Approved",
    rejected: "Declined",
    cancelled: "Cancelled",
    active: "Active",
    archived: "Archived",
    published: "Published",
    hidden: "Hidden",
    accepted: "Accepted",
    declined: "Declined",
    withdrawn: "Withdrawn",
    revoked: "Revoked"
  })[status] || status || "Unknown";
}

function initializeGroups(root, { user, socket }) {
  const state = {
    user,
    socket,
    tab: "discover",
    discovery: [],
    discoveryCursor: null,
    discoveryHasMore: false,
    discoveryLoaded: false,
    requests: [],
    invitations: [],
    currentGroup: null,
    currentRoomId: null,
    discoverySequence: 0,
    detailSequence: 0,
    memberCursor: null,
    memberHasMore: false,
    discussionCursor: null,
    discussionHasMore: false,
    replyStates: new Map(),
    contentSave: null,
    discoveryTimer: null
  };
  const ui = {
    message: root.querySelector("[data-groups-message]"),
    panels: [...root.querySelectorAll("[data-groups-panel]")],
    detail: root.querySelector("[data-groups-detail]"),
    discovery: root.querySelector("[data-groups-discovery]"),
    discoveryMore: root.querySelector("[data-groups-discovery-more]"),
    mine: root.querySelector("[data-groups-mine]"),
    invitations: root.querySelector("[data-groups-invitations]"),
    requests: root.querySelector("[data-groups-requests]"),
    detailInfo: root.querySelector("[data-groups-detail-info]"),
    liveStatus: root.querySelector("[data-groups-live-status]"),
    memberSummary: root.querySelector("[data-groups-member-summary]"),
    members: root.querySelector("[data-groups-members]"),
    membersMore: root.querySelector("[data-groups-members-more]"),
    manager: root.querySelector("[data-groups-manager]"),
    pending: root.querySelector("[data-groups-pending]"),
    banned: root.querySelector("[data-groups-banned]"),
    inviteBox: root.querySelector("[data-groups-invite-box]"),
    inviteResults: root.querySelector("[data-groups-invite-results]"),
    discussionForm: root.querySelector("[data-groups-discussion-form]"),
    discussions: root.querySelector("[data-groups-discussions]"),
    discussionsMore: root.querySelector("[data-groups-discussions-more]"),
    dialog: root.querySelector("[data-groups-dialog]"),
    dialogTitle: root.querySelector("[data-groups-dialog-title]"),
    groupForm: root.querySelector("[data-groups-form]"),
    groupFormError: root.querySelector("[data-groups-form-error]"),
    contentDialog: root.querySelector("[data-groups-content-dialog]"),
    contentTitle: root.querySelector("[data-groups-content-title]"),
    contentForm: root.querySelector("[data-groups-content-form]"),
    contentError: root.querySelector("[data-groups-content-error]")
  };

  function announce(message, isError = false, target = ui.message) {
    if (!target) return;
    target.textContent = message;
    target.classList.toggle("is-error", isError);
    target.hidden = !message;
    if (message && target === ui.message && !isError) {
      window.setTimeout(() => {
        if (target.textContent === message) target.hidden = true;
      }, 4500);
    }
  }

  function reportError(error, target = ui.message) {
    announce(getSafeErrorMessage(error), true, target);
  }

  function isManager(group = state.currentGroup) {
    return Boolean(group && group.membership?.status === "active" &&
      (group.owner?.id === user.id || group.membership.role === "moderator"));
  }

  function isMember(group = state.currentGroup) {
    return group?.membership?.status === "active";
  }

  function showTab(tab) {
    state.tab = tab;
    ui.detail.hidden = true;
    ui.panels.forEach(panel => {
      panel.hidden = panel.dataset.groupsPanel !== tab;
    });
    root.querySelectorAll("[data-groups-tab]").forEach(tabButton => {
      const selected = tabButton.dataset.groupsTab === tab;
      tabButton.classList.toggle("active", selected);
      tabButton.setAttribute("aria-selected", String(selected));
    });
    if (tab === "discover") loadDiscovery();
    if (tab === "mine") loadMine();
    if (tab === "activity") loadActivity();
  }

  function leaveCurrentRoom() {
    if (!state.currentRoomId || !state.socket) return;
    state.socket.emit("group:leave", { groupId: state.currentRoomId });
    state.currentRoomId = null;
  }

  async function loadDiscovery({ append = false } = {}) {
    const sequence = ++state.discoverySequence;
    const searchForm = root.querySelector("[data-groups-search]");
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    const query = searchForm.elements.q.value.trim();
    const category = searchForm.elements.category.value.trim();
    if (query.length >= 2) params.set("q", query);
    if (category.length >= 2) params.set("category", category);
    if (append && state.discoveryCursor) params.set("before", state.discoveryCursor);
    if (!append) {
      state.discovery = [];
      state.discoveryCursor = null;
      state.discoveryLoaded = false;
      empty(ui.discovery, "Loading public groups...");
    }
    ui.discoveryMore.disabled = true;
    try {
      const result = await apiRequest(`/groups?${params}`);
      if (sequence !== state.discoverySequence) return;
      state.discovery = append ? [...state.discovery, ...result.groups] : result.groups;
      state.discoveryLoaded = true;
      state.discoveryCursor = result.nextCursor;
      state.discoveryHasMore = result.hasMore;
      renderDiscovery();
    } catch (error) {
      if (sequence === state.discoverySequence) {
        empty(ui.discovery, getSafeErrorMessage(error));
        announce(getSafeErrorMessage(error), true);
      }
    } finally {
      if (sequence === state.discoverySequence) {
        ui.discoveryMore.hidden = !state.discoveryHasMore;
        ui.discoveryMore.disabled = false;
      }
    }
  }

  function renderDiscovery() {
    if (!state.discovery.length) {
      empty(ui.discovery, "No public groups match these filters.");
      return;
    }
    ui.discovery.replaceChildren(...state.discovery.map(group => createGroupCard(group, "discover")));
  }

  async function loadMine() {
    empty(ui.mine, "Loading your groups...");
    try {
      const { groups } = await apiRequest("/groups/mine");
      if (!groups.length) {
        empty(ui.mine, "You have not joined or created any groups yet.");
        return;
      }
      ui.mine.replaceChildren(...groups.map(group => createGroupCard(group, "mine")));
    } catch (error) {
      empty(ui.mine, getSafeErrorMessage(error));
      announce(getSafeErrorMessage(error), true);
    }
  }

  async function loadActivity() {
    empty(ui.invitations, "Loading invitations...");
    empty(ui.requests, "Loading requests...");
    try {
      const [invitationResult, requestResult] = await Promise.all([
        apiRequest("/groups/invitations"),
        apiRequest("/groups/requests/mine")
      ]);
      state.invitations = invitationResult.invitations;
      state.requests = requestResult.requests;
      renderInvitations(invitationResult.invitations);
      renderMyRequests(requestResult.requests);
      if (state.discoveryLoaded) renderDiscovery();
    } catch (error) {
      const message = getSafeErrorMessage(error);
      empty(ui.invitations, message);
      empty(ui.requests, message);
      announce(message, true);
    }
  }

  function createGroupCard(group, context) {
    const card = node("article", "groups-card");
    const heading = node("div", "groups-card-heading");
    const title = node("h3", "", group.name);
    const badges = node("div", "groups-badges");
    badges.append(
      badge(group.visibility === "private" ? "Private" : "Public", "visibility"),
      badge(statusLabel(group.status), group.status === "archived" ? "muted" : "active")
    );
    heading.append(title, badges);
    const description = node("p", "groups-card-description", group.description);
    const meta = node("div", "groups-card-meta");
    meta.append(
      node("span", "", group.category),
      node("span", "", `${group.memberCount} ${group.memberCount === 1 ? "member" : "members"}`)
    );
    if (group.owner?.displayName) meta.append(node("span", "", `Owner: ${group.owner.displayName}`));
    card.append(heading, description, meta);

    const actions = node("div", "groups-card-actions");
    if (context === "discover") {
      const pendingRequest = state.requests.find(item =>
        item.group?.id === group.id && item.status === "pending"
      );
      if (group.membership?.status === "active") {
        const open = button("Open group", "action");
        open.addEventListener("click", () => openGroup(group.id));
        actions.append(open);
      } else {
        const view = button("View group");
        view.addEventListener("click", () => openGroup(group.id));
        actions.append(view);
        if (pendingRequest) {
          actions.append(badge("Join request pending", "pending"));
        } else {
          const join = button(group.joinPolicy === "approval" ? "Request to join" : "Join group", "action");
          join.addEventListener("click", () => joinGroup(group, join));
          actions.append(join);
        }
      }
    } else {
      if (group.status === "active") {
        const open = button("Open group", "action");
        open.addEventListener("click", () => openGroup(group.id));
        actions.append(open);
      }
      if (group.owner?.id === user.id) {
        const edit = button("Edit");
        edit.addEventListener("click", () => openGroupForm(group));
        actions.append(edit);
        const statusButton = button(group.status === "archived" ? "Restore group" : "Archive group");
        statusButton.addEventListener("click", () => setGroupStatus(group, statusButton));
        actions.append(statusButton);
        const remove = button("Delete", "groups-danger-button");
        remove.addEventListener("click", () => deleteGroup(group, remove));
        actions.append(remove);
      } else if (group.status === "active" && group.membership?.status === "active") {
        const leave = button("Leave group");
        leave.addEventListener("click", () => leaveGroup(group, leave));
        actions.append(leave);
      }
    }
    card.append(actions);
    return card;
  }

  async function joinGroup(group, actionButton) {
    actionButton.disabled = true;
    try {
      const result = await apiRequest(`/groups/${encodeURIComponent(group.id)}/join`, { method: "POST" });
      if (result.status === "pending") {
        announce("Your join request has been sent to the group moderators.");
        await Promise.all([loadActivity(), loadDiscovery()]);
      } else {
        announce("You joined the group.");
        await Promise.all([loadMine(), loadDiscovery()]);
        await openGroup(group.id);
      }
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function leaveGroup(group, actionButton) {
    if (!window.confirm(`Leave "${group.name}"?`)) return;
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(group.id)}/leave`, { method: "POST" });
      announce("You left the group.");
      await Promise.all([loadMine(), loadDiscovery()]);
      if (state.currentGroup?.id === group.id) closeGroup();
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function setGroupStatus(group, actionButton) {
    const archived = group.status !== "archived";
    if (!window.confirm(`${archived ? "Archive" : "Restore"} "${group.name}"?`)) return;
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(group.id)}`, {
        method: "PATCH",
        body: { status: archived ? "archived" : "active" }
      });
      announce(archived ? "Group archived." : "Group restored.");
      await loadMine();
      if (state.currentGroup?.id === group.id && archived) closeGroup();
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function deleteGroup(group, actionButton) {
    if (!window.confirm(`Delete "${group.name}"? This will remove it from member access.`)) return;
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(group.id)}`, { method: "DELETE" });
      announce("Group deleted.");
      if (state.currentGroup?.id === group.id) closeGroup();
      await loadMine();
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  function renderInvitations(invitations) {
    const visible = invitations.filter(item => item.isRecipient || item.status === "pending");
    if (!visible.length) {
      empty(ui.invitations, "You have no group invitations.");
      return;
    }
    ui.invitations.replaceChildren(...visible.map(invitation => {
      const item = node("article", "groups-activity-card");
      const groupName = invitation.group?.name || "Unavailable group";
      item.append(
        node("h3", "", groupName),
        node("p", "", invitation.isRecipient
          ? `Invited by ${invitation.inviter?.displayName || "a group member"}`
          : `Invitation sent to ${invitation.invitee?.displayName || "a member"}`),
        node("time", "groups-timestamp", formatDate(invitation.createdAt)),
        badge(statusLabel(invitation.status), invitation.status === "pending" ? "pending" : "muted")
      );
      const actions = node("div", "groups-card-actions");
      if (invitation.status === "pending" && invitation.isRecipient) {
        const accept = button("Accept", "action");
        accept.addEventListener("click", () => actOnInvitation(invitation, "accept", accept));
        const decline = button("Decline");
        decline.addEventListener("click", () => actOnInvitation(invitation, "decline", decline));
        actions.append(accept, decline);
      } else if (invitation.status === "pending") {
        const revoke = button("Revoke invitation");
        revoke.addEventListener("click", () => actOnInvitation(invitation, "revoke", revoke));
        actions.append(revoke);
      }
      if (actions.childElementCount) item.append(actions);
      return item;
    }));
  }

  async function actOnInvitation(invitation, action, actionButton) {
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/invitations/${encodeURIComponent(invitation.id)}`, {
        method: "PATCH",
        body: { action }
      });
      announce(`Invitation ${action === "accept" ? "accepted" : action === "decline" ? "declined" : "revoked"}.`);
      await loadActivity();
      if (action === "accept" && invitation.group?.id) {
        await loadMine();
        await openGroup(invitation.group.id);
      }
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  function renderMyRequests(requests) {
    const items = requests.filter(request => request.group);
    if (!items.length) {
      empty(ui.requests, "You have not requested to join any groups.");
      return;
    }
    ui.requests.replaceChildren(...items.map(request => {
      const item = node("article", "groups-activity-card");
      item.append(
        node("h3", "", request.group.name),
        node("p", "", `${request.group.category} · ${request.group.visibility} group`),
        node("time", "groups-timestamp", `Requested ${formatDate(request.createdAt)}`),
        badge(statusLabel(request.status), request.status === "pending" ? "pending" : "muted")
      );
      if (request.reviewedAt) item.append(node("p", "groups-timestamp", `Reviewed ${formatDate(request.reviewedAt)}`));
      return item;
    }));
  }

  function openGroupForm(group = null) {
    state.editingGroupId = group?.id || null;
    const form = ui.groupForm;
    form.reset();
    ui.groupFormError.hidden = true;
    ui.dialogTitle.textContent = group ? "Edit group" : "Create a group";
    form.elements.name.value = group?.name || "";
    form.elements.description.value = group?.description || "";
    form.elements.category.value = group?.category || "";
    form.elements.rules.value = group?.rules || "";
    form.elements.visibility.value = group?.visibility || "public";
    form.elements.joinPolicy.value = group?.joinPolicy || "open";
    form.querySelector('button[type="submit"]').textContent = group ? "Save changes" : "Create group";
    updatePolicyHint();
    ui.dialog.showModal();
  }

  function updatePolicyHint() {
    const visibility = ui.groupForm.elements.visibility.value;
    const policy = ui.groupForm.elements.joinPolicy;
    const hint = root.querySelector("[data-groups-policy-hint]");
    if (visibility === "private") {
      policy.value = "approval";
      policy.disabled = true;
      hint.textContent = "Private groups are hidden from discovery. Members must be invited or approved by a moderator.";
    } else {
      policy.disabled = false;
      hint.textContent = "Public groups can be open to join or require moderator approval.";
    }
  }

  async function submitGroupForm(event) {
    event.preventDefault();
    const form = ui.groupForm;
    const body = Object.fromEntries(new FormData(form));
    body.name = body.name.trim();
    body.description = body.description.trim();
    body.category = body.category.trim();
    body.rules = body.rules.trim();
    body.joinPolicy = body.visibility === "private" ? "approval" : body.joinPolicy;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    ui.groupFormError.hidden = true;
    try {
      const editingId = state.editingGroupId;
      const result = await apiRequest(
        editingId ? `/groups/${encodeURIComponent(editingId)}` : "/groups",
        { method: editingId ? "PATCH" : "POST", body }
      );
      ui.dialog.close();
      announce(editingId ? "Group details updated." : "Group created.");
      await Promise.all([loadMine(), loadDiscovery()]);
      if (editingId && state.currentGroup?.id === editingId) await openGroup(editingId);
      else if (!editingId && result.group?.id) await openGroup(result.group.id);
    } catch (error) {
      announce(getSafeErrorMessage(error), true, ui.groupFormError);
    } finally {
      submit.disabled = false;
      ui.groupForm.elements.joinPolicy.disabled = false;
    }
  }

  async function openGroup(groupId) {
    const sequence = ++state.detailSequence;
    leaveCurrentRoom();
    ui.detail.hidden = false;
    ui.panels.forEach(panel => { panel.hidden = true; });
    ui.detailInfo.replaceChildren(node("div", "empty-state", "Loading group..."));
    ui.members.replaceChildren();
    ui.discussions.replaceChildren();
    ui.liveStatus.textContent = "";
    try {
      const { group } = await apiRequest(`/groups/${encodeURIComponent(groupId)}`);
      if (sequence !== state.detailSequence) return;
      state.currentGroup = group;
      state.replyStates.clear();
      state.memberCursor = null;
      state.memberHasMore = false;
      state.discussionCursor = null;
      state.discussionHasMore = false;
      renderGroupDetail(group);
      if (socket) {
        socket.emit("group:join", { groupId }, result => {
          if (!result?.ok && state.currentGroup?.id === groupId) {
            ui.liveStatus.textContent = "Live updates are unavailable right now.";
          }
        });
        state.currentRoomId = groupId;
      }
      const tasks = [loadDiscussions()];
      if (isMember(group)) tasks.push(loadMembers());
      else empty(ui.members, "Join this public group to view its member list.");
      if (isManager(group)) {
        tasks.push(loadPendingRequests());
        tasks.push(loadBannedMembers());
      }
      await Promise.all(tasks);
    } catch (error) {
      if (sequence === state.detailSequence) {
        ui.detailInfo.replaceChildren(node("div", "empty-state", getSafeErrorMessage(error)));
        announce(getSafeErrorMessage(error), true);
      }
    }
  }

  function renderGroupDetail(group) {
    const hero = node("div", "groups-detail-hero");
    const titleRow = node("div", "groups-detail-title");
    const heading = node("h2", "", group.name);
    const badges = node("div", "groups-badges");
    badges.append(
      badge(group.visibility === "private" ? "Private group" : "Public group", "visibility"),
      badge(group.membership?.role === "moderator" ? "Moderator" : group.owner?.id === user.id ? "Owner" : isMember(group) ? "Member" : "Visitor", "active")
    );
    titleRow.append(heading, badges);
    const description = node("p", "groups-detail-description", group.description);
    const meta = node("div", "groups-card-meta");
    meta.append(
      node("span", "", group.category),
      node("span", "", `${group.memberCount} ${group.memberCount === 1 ? "member" : "members"}`),
      node("span", "", `Owner: ${group.owner?.displayName || "Unavailable"}`)
    );
    hero.append(titleRow, description, meta);
    if (group.rules) {
      const rules = node("div", "groups-rules");
      rules.append(node("h3", "", "Group rules"), node("p", "", group.rules));
      hero.append(rules);
    }
    const actions = node("div", "groups-card-actions groups-detail-actions");
    if (group.owner?.id === user.id) {
      const edit = button("Edit group");
      edit.addEventListener("click", () => openGroupForm(group));
      const archive = button("Archive group");
      archive.addEventListener("click", () => setGroupStatus(group, archive));
      const remove = button("Delete group", "groups-danger-button");
      remove.addEventListener("click", () => deleteGroup(group, remove));
      actions.append(edit, archive, remove);
    } else if (isMember(group)) {
      const leave = button("Leave group");
      leave.addEventListener("click", () => leaveGroup(group, leave));
      actions.append(leave);
    } else if (group.visibility === "public") {
      const join = button(group.joinPolicy === "approval" ? "Request to join" : "Join group", "action");
      join.addEventListener("click", () => joinGroup(group, join));
      actions.append(join);
    }
    if (group.status === "archived" && group.owner?.id === user.id) {
      actions.replaceChildren();
      const restore = button("Restore group", "action");
      restore.addEventListener("click", () => setGroupStatus(group, restore));
      actions.append(restore);
    }
    hero.append(actions);
    ui.detailInfo.replaceChildren(hero);
    ui.memberSummary.textContent = `${group.memberCount} ${group.memberCount === 1 ? "member" : "members"}`;
    ui.manager.hidden = !isManager(group);
    ui.inviteBox.hidden = !isManager(group) || group.visibility !== "private";
    ui.discussionForm.hidden = !isMember(group);
    if (isManager(group)) {
      ui.pending.replaceChildren(node("div", "empty-state", "Loading pending requests..."));
      ui.banned.replaceChildren(node("div", "empty-state", "Loading banned members..."));
    }
  }

  function closeGroup() {
    leaveCurrentRoom();
    state.currentGroup = null;
    ui.detail.hidden = true;
    showTab(state.tab);
  }

  async function loadMembers({ append = false } = {}) {
    const group = state.currentGroup;
    if (!group || !isMember(group)) return;
    const params = new URLSearchParams({ limit: "50" });
    if (append && state.memberCursor) params.set("before", state.memberCursor);
    if (!append) {
      state.memberCursor = null;
      empty(ui.members, "Loading members...");
    }
    ui.membersMore.disabled = true;
    try {
      const result = await apiRequest(`/groups/${encodeURIComponent(group.id)}/members?${params}`);
      if (state.currentGroup?.id !== group.id) return;
      state.memberCursor = result.nextCursor;
      state.memberHasMore = result.hasMore;
      renderMembers(result.members, append);
      ui.membersMore.hidden = !result.hasMore;
    } catch (error) {
      empty(ui.members, getSafeErrorMessage(error));
    } finally {
      ui.membersMore.disabled = false;
    }
  }

  function renderMembers(members, append) {
    if (!append) ui.members.replaceChildren();
    if (!members.length && !append) {
      empty(ui.members, "No members to display.");
      return;
    }
    members.forEach(member => {
      const row = node("article", "groups-member-row");
      const identity = node("div", "groups-member-identity");
      identity.append(node("strong", "", member.displayName), node("span", "", member.role === "counsellor" ? "Counsellor" : "Student"));
      const role = member.groupRole === "moderator" ? "Moderator" : member.groupRole === "owner" ? "Owner" : "Member";
      row.append(identity, badge(role, member.groupRole === "owner" ? "owner" : ""));
      if (isManager() && member.id !== user.id && member.groupRole !== "owner") {
        const controls = node("div", "groups-member-actions");
        if (member.groupRole === "member") {
          const remove = button("Remove");
          remove.addEventListener("click", () => manageMember(member, "remove", remove));
          const ban = button("Ban");
          ban.addEventListener("click", () => manageMember(member, "ban", ban));
          controls.append(remove, ban);
        }
        if (state.currentGroup.owner?.id === user.id) {
          const roleAction = member.groupRole === "moderator" ? "demote" : "promote";
          const roleButton = button(member.groupRole === "moderator" ? "Demote" : "Promote");
          roleButton.addEventListener("click", () => manageMember(member, roleAction, roleButton));
          controls.append(roleButton);
          const transfer = button("Transfer ownership", "groups-danger-button");
          transfer.addEventListener("click", () => transferOwnership(member, transfer));
          controls.append(transfer);
        }
        row.append(controls);
      }
      ui.members.append(row);
    });
  }

  async function manageMember(member, action, actionButton) {
    let reason = "";
    if (action === "ban") {
      reason = window.prompt(`Why are you banning ${member.displayName}?`, "")?.trim();
      if (!reason) return;
    } else if (!window.confirm(`${action === "remove" ? "Remove" : action === "promote" ? "Promote" : action === "demote" ? "Demote" : "Unban"} ${member.displayName}?`)) {
      return;
    }
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/members/${encodeURIComponent(member.id)}`, {
        method: "PATCH",
        body: { action, ...(reason ? { reason } : {}) }
      });
      announce(`Member ${action === "remove" ? "removed" : action === "ban" ? "banned" : action === "promote" ? "promoted" : "demoted"}.`);
      await Promise.all([loadMembers(), loadBannedMembers(), refreshGroup()]);
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function transferOwnership(member, actionButton) {
    if (!window.confirm(`Transfer group ownership to ${member.displayName}? You will no longer be the owner.`)) return;
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/transfer-owner`, {
        method: "POST",
        body: { userId: member.id }
      });
      announce("Group ownership transferred.");
      await Promise.all([refreshGroup(), loadMine()]);
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function loadBannedMembers() {
    if (!state.currentGroup || !isManager()) return;
    const params = new URLSearchParams({ status: "banned", limit: "50" });
    try {
      const result = await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/members?${params}`);
      renderBannedMembers(result.members);
    } catch (error) {
      empty(ui.banned, getSafeErrorMessage(error));
    }
  }

  function renderBannedMembers(members) {
    if (!members.length) {
      empty(ui.banned, "No banned members.");
      return;
    }
    ui.banned.replaceChildren(...members.map(member => {
      const row = node("article", "groups-member-row");
      const identity = node("div", "groups-member-identity");
      identity.append(
        node("strong", "", member.displayName),
        node("span", "", member.banReason ? `Reason: ${member.banReason}` : "Banned member")
      );
      const unban = button("Unban");
      unban.addEventListener("click", () => manageMember(member, "unban", unban));
      row.append(identity, unban);
      return row;
    }));
  }

  async function loadPendingRequests() {
    if (!state.currentGroup || !isManager()) return;
    try {
      const { requests } = await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/requests`);
      if (!requests.length) {
        empty(ui.pending, "No pending join requests.");
        return;
      }
      ui.pending.replaceChildren(...requests.filter(item => item.requester).map(item => {
        const row = node("article", "groups-activity-card");
        row.append(
          node("strong", "", item.requester.displayName),
          node("p", "", `${item.requester.role === "counsellor" ? "Counsellor" : "Student"} · Requested ${formatDate(item.createdAt)}`)
        );
        const controls = node("div", "groups-card-actions");
        const approve = button("Approve", "action");
        approve.addEventListener("click", () => reviewRequest(item, "approve", approve));
        const reject = button("Reject");
        reject.addEventListener("click", () => reviewRequest(item, "reject", reject));
        controls.append(approve, reject);
        row.append(controls);
        return row;
      }));
    } catch (error) {
      empty(ui.pending, getSafeErrorMessage(error));
    }
  }

  async function reviewRequest(item, action, actionButton) {
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/requests/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        body: { action }
      });
      announce(`Join request ${action === "approve" ? "approved" : "rejected"}.`);
      await Promise.all([loadPendingRequests(), loadMembers(), refreshGroup(), loadActivity()]);
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function refreshGroup() {
    if (!state.currentGroup) return;
    await openGroup(state.currentGroup.id);
  }

  async function searchInviteMembers(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const query = form.elements.name.value.trim();
    if (query.length < 2) {
      empty(ui.inviteResults, "Enter at least two letters to search.");
      return;
    }
    empty(ui.inviteResults, "Searching members...");
    try {
      const result = await searchMembers(query, 1);
      const members = result.members.filter(member => member.id !== user.id);
      if (!members.length) {
        empty(ui.inviteResults, "No matching members found.");
        return;
      }
      ui.inviteResults.replaceChildren(...members.map(member => {
        const row = node("div", "groups-invite-result");
        row.append(
          node("span", "", `${member.displayName} · ${member.role === "counsellor" ? "Counsellor" : "Student"}`)
        );
        const alreadyInvited = state.invitations.some(invitation =>
          invitation.group?.id === state.currentGroup.id &&
          invitation.invitee?.id === member.id &&
          invitation.status === "pending"
        );
        if (alreadyInvited) {
          row.append(badge("Invitation pending", "pending"));
        } else {
          const invite = button("Invite");
          invite.addEventListener("click", () => inviteMember(member, invite));
          row.append(invite);
        }
        return row;
      }));
    } catch (error) {
      empty(ui.inviteResults, getSafeErrorMessage(error));
    }
  }

  async function inviteMember(member, actionButton) {
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/invitations`, {
        method: "POST",
        body: { userId: member.id }
      });
      announce(`Invitation sent to ${member.displayName}.`);
      actionButton.textContent = "Invited";
      actionButton.disabled = true;
      await loadActivity();
    } catch (error) {
      actionButton.disabled = false;
      reportError(error);
    }
  }

  async function loadDiscussions({ append = false } = {}) {
    const group = state.currentGroup;
    if (!group) return;
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (append && state.discussionCursor) params.set("before", state.discussionCursor);
    if (isManager(group)) params.set("includeHidden", "true");
    if (!append) {
      state.discussionCursor = null;
      empty(ui.discussions, "Loading discussions...");
    }
    ui.discussionsMore.disabled = true;
    try {
      const result = await apiRequest(`/groups/${encodeURIComponent(group.id)}/discussions?${params}`);
      if (state.currentGroup?.id !== group.id) return;
      state.discussionCursor = result.nextCursor;
      state.discussionHasMore = result.hasMore;
      renderDiscussions(result.discussions, append);
      ui.discussionsMore.hidden = !result.hasMore;
    } catch (error) {
      empty(ui.discussions, getSafeErrorMessage(error));
    } finally {
      ui.discussionsMore.disabled = false;
    }
  }

  function renderDiscussions(discussions, append) {
    if (!append) ui.discussions.replaceChildren();
    if (!discussions.length && !append) {
      empty(ui.discussions, "No discussions yet. Start the first conversation.");
      return;
    }
    discussions.forEach(discussion => {
      const card = node("article", "groups-discussion-card");
      const heading = node("div", "groups-discussion-heading");
      const author = node("div", "groups-discussion-author");
      author.append(
        node("strong", "", discussion.author.displayName),
        node("time", "", formatDate(discussion.createdAt))
      );
      heading.append(author, badge(discussion.status === "hidden" ? "Hidden" : "Discussion", discussion.status === "hidden" ? "pending" : ""));
      const body = node("p", "groups-discussion-body", discussion.body);
      body.dataset.discussionId = discussion.id;
      card.append(heading, body);
      if (discussion.edited) card.append(node("span", "groups-edited", "Edited"));
      const controls = node("div", "groups-card-actions");
      if (discussion.isAuthor && discussion.status !== "removed") {
        const edit = button("Edit");
        edit.addEventListener("click", () => editContent("Edit discussion", discussion.body, 4000, async body => {
          await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/discussions/${encodeURIComponent(discussion.id)}`, {
            method: "PATCH",
            body: { body }
          });
          await loadDiscussions();
        }));
        const remove = button("Delete", "groups-danger-button");
        remove.addEventListener("click", () => deleteDiscussion(discussion, remove));
        controls.append(edit, remove);
      }
      if (isManager()) {
        const moderation = button(discussion.status === "hidden" ? "Restore" : "Hide");
        moderation.addEventListener("click", () => moderateContent("discussion", discussion, discussion.status === "hidden" ? "restore" : "hide", moderation));
        const remove = button("Remove", "groups-danger-button");
        remove.addEventListener("click", () => moderateContent("discussion", discussion, "remove", remove));
        controls.append(moderation, remove);
      }
      const repliesToggle = button("View replies");
      controls.append(repliesToggle);
      card.append(controls);
      const repliesPanel = node("div", "groups-replies-panel");
      repliesPanel.hidden = true;
      const replyForm = node("form", "groups-reply-form");
      const replyInput = node("textarea");
      replyInput.name = "body";
      replyInput.maxLength = 2000;
      replyInput.rows = 2;
      replyInput.required = true;
      replyInput.placeholder = "Write a reply";
      const replySubmit = button("Reply", "action", "submit");
      replyForm.append(replyInput, replySubmit);
      replyForm.hidden = !isMember();
      replyForm.addEventListener("submit", event => submitReply(event, discussion));
      const replyList = node("div", "groups-reply-list");
      const replyMore = button("Load more replies");
      replyMore.hidden = true;
      replyMore.addEventListener("click", () => loadReplies(discussion.id, replyList, replyMore, true));
      repliesPanel.append(replyForm, replyList, replyMore);
      card.append(repliesPanel);
      repliesToggle.addEventListener("click", async () => {
        const show = repliesPanel.hidden;
        repliesPanel.hidden = !show;
        repliesToggle.textContent = show ? "Hide replies" : "View replies";
        if (show) await loadReplies(discussion.id, replyList, replyMore);
      });
      ui.discussions.append(card);
    });
  }

  async function loadReplies(discussionId, container, moreButton, append = false) {
    const current = state.replyStates.get(discussionId) || { cursor: null, hasMore: false };
    const params = new URLSearchParams({ limit: "20" });
    if (append && current.cursor) params.set("after", current.cursor);
    if (!append) empty(container, "Loading replies...");
    moreButton.disabled = true;
    try {
      const result = await apiRequest(
        `/groups/${encodeURIComponent(state.currentGroup.id)}/discussions/${encodeURIComponent(discussionId)}/replies?${params}`
      );
      const replyState = {
        cursor: result.nextCursor,
        hasMore: result.hasMore
      };
      state.replyStates.set(discussionId, replyState);
      renderReplies(result.replies, container, append);
      moreButton.hidden = !result.hasMore;
    } catch (error) {
      empty(container, getSafeErrorMessage(error));
    } finally {
      moreButton.disabled = false;
    }
  }

  function renderReplies(replies, container, append) {
    if (!append) container.replaceChildren();
    if (!replies.length && !append) {
      empty(container, "No replies yet.");
      return;
    }
    replies.forEach(reply => {
      const row = node("article", "groups-reply-card");
      row.append(
        node("strong", "", reply.author.displayName),
        node("time", "groups-timestamp", formatDate(reply.createdAt)),
        node("p", "", reply.body)
      );
      if (reply.edited) row.append(node("span", "groups-edited", "Edited"));
      const controls = node("div", "groups-card-actions");
      if (reply.isAuthor && reply.status !== "removed") {
        const edit = button("Edit");
        edit.addEventListener("click", () => editContent("Edit reply", reply.body, 2000, async body => {
          await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/replies/${encodeURIComponent(reply.id)}`, {
            method: "PATCH",
            body: { body }
          });
          await refreshReplies(reply.discussionId);
        }));
        const remove = button("Delete", "groups-danger-button");
        remove.addEventListener("click", () => deleteReply(reply, remove));
        controls.append(edit, remove);
      }
      if (isManager()) {
        const moderate = button(reply.status === "hidden" ? "Restore" : "Hide");
        moderate.addEventListener("click", () => moderateContent("reply", reply, reply.status === "hidden" ? "restore" : "hide", moderate));
        const remove = button("Remove", "groups-danger-button");
        remove.addEventListener("click", () => moderateContent("reply", reply, "remove", remove));
        controls.append(moderate, remove);
      }
      if (controls.childElementCount) row.append(controls);
      container.append(row);
    });
  }

  async function submitReply(event, discussion) {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const body = form.elements.body.value.trim();
    if (!body) return;
    submit.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/discussions/${encodeURIComponent(discussion.id)}/replies`, {
        method: "POST",
        body: { body }
      });
      form.reset();
      announce("Reply posted.");
      await refreshReplies(discussion.id);
    } catch (error) {
      reportError(error);
    } finally {
      submit.disabled = false;
    }
  }

  async function refreshReplies(discussionId) {
    const card = [...ui.discussions.querySelectorAll(".groups-discussion-card")]
      .find(item => item.querySelector(".groups-discussion-body")?.dataset.discussionId === discussionId);
    if (!card) {
      await loadDiscussions();
      return;
    }
    const container = card.querySelector(".groups-reply-list");
    const moreButton = card.querySelector(".groups-replies-panel > button");
    await loadReplies(discussionId, container, moreButton);
  }

  function editContent(title, value, maxLength, save) {
    state.contentSave = save;
    ui.contentTitle.textContent = title;
    ui.contentError.hidden = true;
    const text = ui.contentForm.elements.body;
    text.maxLength = maxLength;
    text.value = value;
    ui.contentDialog.showModal();
  }

  async function submitContentEdit(event) {
    event.preventDefault();
    if (!state.contentSave) return;
    const submit = ui.contentForm.querySelector('button[type="submit"]');
    const body = ui.contentForm.elements.body.value.trim();
    if (!body) return;
    submit.disabled = true;
    ui.contentError.hidden = true;
    try {
      await state.contentSave(body);
      ui.contentDialog.close();
      state.contentSave = null;
      announce("Changes saved.");
    } catch (error) {
      announce(getSafeErrorMessage(error), true, ui.contentError);
    } finally {
      submit.disabled = false;
    }
  }

  async function deleteDiscussion(discussion, actionButton) {
    if (!window.confirm("Delete this discussion and its replies?")) return;
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/discussions/${encodeURIComponent(discussion.id)}`, {
        method: "DELETE"
      });
      announce("Discussion deleted.");
      await loadDiscussions();
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function deleteReply(reply, actionButton) {
    if (!window.confirm("Delete this reply?")) return;
    actionButton.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/replies/${encodeURIComponent(reply.id)}`, {
        method: "DELETE"
      });
      announce("Reply deleted.");
      await refreshReplies(reply.discussionId);
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function moderateContent(kind, content, action, actionButton) {
    const reason = window.prompt(`Reason for ${action}ing this ${kind}:`, "")?.trim();
    if (!reason) return;
    actionButton.disabled = true;
    const path = kind === "discussion"
      ? `/groups/${encodeURIComponent(state.currentGroup.id)}/discussions/${encodeURIComponent(content.id)}/moderation`
      : `/groups/${encodeURIComponent(state.currentGroup.id)}/replies/${encodeURIComponent(content.id)}/moderation`;
    try {
      await apiRequest(path, { method: "PATCH", body: { action, reason } });
      announce(`${kind === "discussion" ? "Discussion" : "Reply"} ${action === "remove" ? "removed" : action === "restore" ? "restored" : "hidden"}.`);
      if (kind === "discussion") await loadDiscussions();
      else await refreshReplies(content.discussionId);
    } catch (error) {
      reportError(error);
    } finally {
      actionButton.disabled = false;
    }
  }

  async function submitDiscussion(event) {
    event.preventDefault();
    if (!state.currentGroup || !isMember()) return;
    const form = event.currentTarget;
    const submit = form.querySelector('button[type="submit"]');
    const body = form.elements.body.value.trim();
    if (!body) return;
    submit.disabled = true;
    try {
      await apiRequest(`/groups/${encodeURIComponent(state.currentGroup.id)}/discussions`, {
        method: "POST",
        body: { body }
      });
      form.reset();
      announce("Discussion posted.");
      await loadDiscussions();
    } catch (error) {
      reportError(error);
    } finally {
      submit.disabled = false;
    }
  }

  function observeRealtime() {
    if (!socket) return;
    socket.on("groups:discussion:new", event => {
      if (event.groupId === state.currentGroup?.id) loadDiscussions();
    });
    socket.on("groups:reply:new", event => {
      if (event.groupId !== state.currentGroup?.id) return;
      const card = [...ui.discussions.querySelectorAll(".groups-discussion-card")]
        .find(item => item.querySelector(".groups-discussion-body")?.dataset.discussionId === event.discussionId);
      if (card && !card.querySelector(".groups-replies-panel").hidden) {
        refreshReplies(event.discussionId);
      }
    });
    socket.on("groups:changed", event => {
      if (event.groupId === state.currentGroup?.id) refreshGroup();
      if (event.groupId) {
        loadDiscovery();
        loadMine();
      }
    });
    socket.on("groups:membership_changed", event => {
      if (event.groupId === state.currentGroup?.id) refreshGroup();
    });
    socket.on("groups:invitations_changed", () => {
      loadActivity();
      loadMine();
    });
  }

  root.querySelectorAll("[data-groups-tab]").forEach(tab => {
    tab.addEventListener("click", () => showTab(tab.dataset.groupsTab));
  });
  root.querySelectorAll("[data-groups-create]").forEach(trigger => {
    trigger.addEventListener("click", () => openGroupForm());
  });
  root.querySelector("[data-groups-search]").addEventListener("submit", event => {
    event.preventDefault();
    loadDiscovery();
  });
  root.querySelector("[data-groups-search]").addEventListener("input", () => {
    window.clearTimeout(state.discoveryTimer);
    state.discoveryTimer = window.setTimeout(() => loadDiscovery(), 350);
  });
  root.querySelector("[data-groups-clear]").addEventListener("click", () => {
    root.querySelector("[data-groups-search]").reset();
    loadDiscovery();
  });
  ui.discoveryMore.addEventListener("click", () => loadDiscovery({ append: true }));
  ui.membersMore.addEventListener("click", () => loadMembers({ append: true }));
  ui.discussionsMore.addEventListener("click", () => loadDiscussions({ append: true }));
  root.querySelector("[data-groups-back]").addEventListener("click", closeGroup);
  root.querySelector("[data-groups-invite-search]").addEventListener("submit", searchInviteMembers);
  ui.groupForm.addEventListener("submit", submitGroupForm);
  ui.groupForm.elements.visibility.addEventListener("change", updatePolicyHint);
  ui.contentForm.addEventListener("submit", submitContentEdit);
  root.querySelectorAll("[data-groups-close]").forEach(close => close.addEventListener("click", () => ui.dialog.close()));
  root.querySelectorAll("[data-groups-content-close]").forEach(close => close.addEventListener("click", () => ui.contentDialog.close()));
  ui.discussionForm.addEventListener("submit", submitDiscussion);
  observeRealtime();
  loadDiscovery();
  loadMine();
  loadActivity();
}

document.querySelectorAll("[data-groups]").forEach(root => {
  dashboardReady.then(context => initializeGroups(root, context)).catch(error => {
    const message = node("div", "empty-state", getSafeErrorMessage(error));
    root.replaceChildren(message);
  });
});
