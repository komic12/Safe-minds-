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

requireAuthRole("admin")
  .then(async ({ user }) => {
    const profile = document.querySelector(".profile");
    if (profile) profile.textContent = user.displayName || user.email || "Administrator";
    await loadMembers();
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
