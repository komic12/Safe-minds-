import { apiRequest, getSafeErrorMessage, signOut } from "./api.js";
import { requireAuthRole } from "./auth-guard.js";

function showEmpty(container, text) {
  container.replaceChildren();
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.textContent = text;
  container.appendChild(empty);
}

function createTable(container, rows, { counsellorsOnly = false } = {}) {
  container.replaceChildren();
  if (!rows.length) {
    showEmpty(container, counsellorsOnly
      ? "No verified counsellors loaded."
      : "No users have registered yet.");
    return;
  }

  const table = document.createElement("table");
  table.style.width = "100%";
  table.style.borderCollapse = "collapse";
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  ["Member", "Current role", "Email status", "Counsellor status", "New role", "Action"]
    .forEach(label => {
      const cell = document.createElement("th");
      cell.textContent = label;
      headRow.appendChild(cell);
    });
  head.appendChild(headRow);

  const body = document.createElement("tbody");
  rows.forEach(member => {
    const row = document.createElement("tr");
    const nameCell = document.createElement("td");
    nameCell.textContent = member.displayName || "Unnamed member";
    const roleCell = document.createElement("td");
    roleCell.textContent = member.role;
    const emailCell = document.createElement("td");
    emailCell.textContent = member.emailVerified ? "Verified" : "Not verified";
    const statusCell = document.createElement("td");
    statusCell.textContent = member.counsellorVerified ? "Verified" : "Not verified";

    const selectCell = document.createElement("td");
    const select = document.createElement("select");
    select.className = "role-select";
    select.setAttribute("aria-label", `New role for ${member.displayName}`);
    ["student", "counsellor", "admin"].forEach(role => {
      const option = document.createElement("option");
      option.value = role;
      option.textContent = role;
      option.selected = member.role === role;
      select.appendChild(option);
    });
    selectCell.appendChild(select);

    const actionCell = document.createElement("td");
    const button = document.createElement("button");
    button.className = "action";
    button.type = "button";
    button.textContent = "Apply";
    button.disabled = true;
    select.addEventListener("change", () => {
      button.disabled = select.value === member.role;
    });
    button.addEventListener("click", async () => {
      if (select.value === member.role) return;
      if (!window.confirm(`Set ${member.displayName || "this member"} to ${select.value}?`)) {
        return;
      }
      button.disabled = true;
      button.textContent = "Applying...";
      try {
        await apiRequest(`/admin/users/${encodeURIComponent(member.id)}/role`, {
          method: "PATCH",
          body: { role: select.value }
        });
        await loadMembers();
      } catch (error) {
        window.alert(getSafeErrorMessage(error));
        button.disabled = false;
        button.textContent = "Apply";
      }
    });
    actionCell.appendChild(button);
    row.append(nameCell, roleCell, emailCell, statusCell, selectCell, actionCell);
    body.appendChild(row);
  });

  table.append(head, body);
  container.appendChild(table);
}

async function loadMembers() {
  try {
    const result = await apiRequest("/admin/users");
    const members = result.users;
    const verifiedCounsellors = members.filter(member =>
      member.role === "counsellor" && member.counsellorVerified
    );
    document.getElementById("registeredCount").textContent =
      String(result.totals.registeredUsers);
    document.getElementById("verifiedCounsellorCount").textContent =
      String(result.totals.verifiedCounsellors);
    createTable(document.getElementById("adminUserList"), members);
    createTable(document.getElementById("adminCounsellorList"), verifiedCounsellors, {
      counsellorsOnly: true
    });
  } catch (error) {
    const message = getSafeErrorMessage(error);
    ["adminUserList", "adminCounsellorList"].forEach(id => {
      showEmpty(document.getElementById(id), message);
    });
  }
}

function reportDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
}

function createReportCard(report, statusFilter) {
  const card = document.createElement("article");
  card.className = "panel";
  card.style.marginTop = "14px";

  const title = document.createElement("h3");
  title.textContent = `${report.targetType} report · ${report.reason.replaceAll("_", " ")}`;
  const meta = document.createElement("p");
  meta.className = "subtext";
  meta.textContent = `Submitted ${reportDate(report.createdAt)} · status: ${report.status.replaceAll("_", " ")}`;
  const author = document.createElement("p");
  author.textContent = `Content author: ${report.targetAuthor}`;
  const preview = document.createElement("blockquote");
  preview.textContent = report.targetPreview || "The reported content is no longer available.";
  const details = document.createElement("p");
  details.className = "subtext";
  details.textContent = report.details || "No additional details were provided.";
  card.append(title, meta, author, preview, details);

  const controls = document.createElement("div");
  controls.style.display = "grid";
  controls.style.gridTemplateColumns = "repeat(auto-fit, minmax(160px, 1fr))";
  controls.style.gap = "10px";

    const statusSelect = document.createElement("select");
    statusSelect.className = "role-select";
    statusSelect.setAttribute("aria-label", "Set report status");
    for (const [value, label] of [
      ["under_review", "Under review"],
      ["resolved", "Resolved"],
      ["rejected", "Rejected"]
    ]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      option.selected = report.status === value ||
        (report.status === "pending" && value === "under_review");
      statusSelect.appendChild(option);
    }

    const actionSelect = document.createElement("select");
    actionSelect.className = "role-select";
    actionSelect.setAttribute("aria-label", "Moderate reported content");
    actionSelect.disabled = report.targetStatus === "unavailable";
    for (const [value, label] of [
      ["keep", "No content change"],
      ["hide", "Hide content"],
      ["remove", "Remove content"],
      ["restore", "Restore hidden content"]
    ]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      actionSelect.appendChild(option);
    }
    actionSelect.querySelector('option[value="restore"]').disabled =
      report.targetStatus === "published" || report.targetIsDeleted;
    actionSelect.querySelector('option[value="hide"]').disabled =
      report.targetStatus !== "published";
    actionSelect.querySelector('option[value="remove"]').disabled =
      report.targetStatus === "removed" || report.targetIsDeleted;

    const note = document.createElement("textarea");
    note.className = "role-select";
    note.maxLength = 1000;
    note.placeholder = "Optional moderation note";
    note.setAttribute("aria-label", "Moderation note");
    const apply = document.createElement("button");
    apply.className = "action";
    apply.type = "button";
    apply.textContent = "Apply review";
    apply.addEventListener("click", async () => {
      const contentAction = actionSelect.value;
      if (
        contentAction !== "keep" &&
        !window.confirm(`Confirm ${contentAction} for this reported content?`)
      ) return;
      apply.disabled = true;
      try {
        await apiRequest(`/admin/community/reports/${encodeURIComponent(report.id)}`, {
          method: "PATCH",
          body: {
            status: statusSelect.value,
            contentAction,
            note: note.value.trim()
          }
        });
        await loadReports(statusFilter);
      } catch (error) {
        window.alert(getSafeErrorMessage(error));
        apply.disabled = false;
      }
    });
  controls.append(statusSelect, actionSelect, note, apply);
  card.appendChild(controls);
  return card;
}

async function loadReports(status = "pending") {
  const container = document.getElementById("moderationReportList");
  const count = document.getElementById("communityReportsCount");
  try {
    const result = await apiRequest(
      `/admin/community/reports?status=${encodeURIComponent(status)}`
    );
    if (count && status === "pending") count.textContent = String(result.total);
    container.replaceChildren();
    if (result.reports.length === 0) {
      showEmpty(container, "No reports match this filter.");
      return;
    }
    for (const report of result.reports) {
      container.appendChild(createReportCard(report, status));
    }
  } catch (error) {
    showEmpty(container, getSafeErrorMessage(error));
  }
}

requireAuthRole("admin")
  .then(async ({ user }) => {
    const profile = document.querySelector(".profile");
    if (profile) profile.textContent = user.displayName || user.email || "Administrator";
    await Promise.all([loadMembers(), loadReports()]);
  })
  .catch(error => {
    console.error("Could not initialize the admin dashboard.", error);
    window.alert(getSafeErrorMessage(error));
  });

document.getElementById("logoutButton").addEventListener("click", async () => {
  try {
    await signOut();
  } finally {
    window.location.replace("login.html");
  }
});

document.getElementById("moderationStatusFilter").addEventListener("change", event => {
  loadReports(event.currentTarget.value);
});
document.getElementById("refreshReports").addEventListener("click", () => {
  loadReports(document.getElementById("moderationStatusFilter").value);
});
