import { apiRequest, getSafeErrorMessage } from "./api.js";

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unknown date"
    : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function humanize(value) {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, character => character.toUpperCase());
}

function showMessage(element, text, kind = "") {
  if (!element) return;
  element.textContent = text;
  element.className = `skill-message${kind ? ` ${kind}` : ""}`;
  element.hidden = false;
}

function hideMessage(element) {
  if (!element) return;
  element.hidden = true;
  element.textContent = "";
}

function closeDialog(dialog) {
  if (dialog?.open) dialog.close();
}

function makeBadge(text, value) {
  const badge = createElement(
    "span",
    `skill-badge ${String(value || text).toLowerCase().replaceAll("_", "-")}`,
    text
  );
  return badge;
}

function setButtonBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    button.dataset.originalText ||= button.textContent;
    button.textContent = busyText;
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
  }
  button.disabled = busy;
}

function createListingDialog(root) {
  let dialog = root.querySelector("#skillListingDialog");
  if (dialog) return dialog;

  dialog = document.createElement("dialog");
  dialog.id = "skillListingDialog";
  dialog.className = "skill-dialog";

  const header = createElement("div", "skill-dialog-header");
  const title = createElement("h2", "", "Create skill listing");
  const close = createElement("button", "text-button", "Close");
  close.type = "button";
  close.addEventListener("click", () => closeDialog(dialog));
  header.append(title, close);

  const form = createElement("form", "skill-listing-form");
  form.id = "skillListingForm";

  const fields = {};
  function field(name, labelText, type = "text", options = {}) {
    const wrapper = createElement("div", "skill-form-field");
    const label = createElement("label", "", labelText);
    label.htmlFor = `skillListing${name}`;
    let control;
    if (options.select) {
      control = document.createElement("select");
      for (const [value, text] of options.select) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = text;
        control.appendChild(option);
      }
    } else if (options.textarea) {
      control = document.createElement("textarea");
      control.rows = options.rows || 4;
    } else {
      control = document.createElement("input");
      control.type = type;
    }
    control.id = `skillListing${name}`;
    control.name = name;
    control.required = options.required !== false;
    if (options.maxlength) control.maxLength = options.maxlength;
    if (options.placeholder) control.placeholder = options.placeholder;
    wrapper.append(label, control);
    fields[name] = control;
    return wrapper;
  }

  const titleField = field("Title", "Skill title", "text", {
    maxlength: 100,
    placeholder: "For example, Beginner guitar"
  });
  const descriptionField = field("Description", "Description", "text", {
    textarea: true,
    maxlength: 2000,
    placeholder: "Describe the skill and how you can help"
  });
  const gridOne = createElement("div", "skill-form-grid");
  const categoryField = field("Category", "Category", "text", {
    maxlength: 80,
    placeholder: "Music, coding, art..."
  });
  const experienceField = field("ExperienceLevel", "Experience level", "text", {
    select: [
      ["beginner", "Beginner"],
      ["intermediate", "Intermediate"],
      ["advanced", "Advanced"],
      ["expert", "Expert"]
    ]
  });
  gridOne.append(categoryField, experienceField);

  const gridTwo = createElement("div", "skill-form-grid");
  const methodField = field("ExchangeMethod", "Exchange method", "text", {
    select: [
      ["teaching", "Teaching"],
      ["skill_swap", "Skill swapping"],
      ["both", "Teaching and skill swapping"]
    ]
  });
  gridTwo.append(methodField);

  const canTeachField = field("CanTeach", "What you can teach", "text", {
    textarea: true,
    maxlength: 1000
  });
  const wantsField = field("WantsToLearn", "What you want to learn", "text", {
    textarea: true,
    maxlength: 1000
  });

  const actions = createElement("div", "skill-dialog-actions");
  const cancel = createElement("button", "action light", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", () => closeDialog(dialog));
  const submit = createElement("button", "action", "Create listing");
  submit.type = "submit";
  actions.append(cancel, submit);

  form.append(titleField, descriptionField, gridOne, gridTwo, canTeachField, wantsField, actions);
  dialog.append(header, form);
  document.body.appendChild(dialog);

  dialog.dataset.editingId = "";
  dialog._fields = fields;
  dialog._title = title;
  dialog._submit = submit;
  dialog._form = form;
  return dialog;
}

function createProposalDialog(root) {
  let dialog = root.querySelector("#skillProposalDialog");
  if (dialog) return dialog;

  dialog = document.createElement("dialog");
  dialog.id = "skillProposalDialog";
  dialog.className = "skill-dialog";

  const header = createElement("div", "skill-dialog-header");
  const title = createElement("h2", "", "Propose an exchange");
  const close = createElement("button", "text-button", "Close");
  close.type = "button";
  close.addEventListener("click", () => closeDialog(dialog));
  header.append(title, close);

  const form = createElement("form", "skill-proposal-form");
  form.id = "skillProposalForm";
  const listingName = createElement("p", "skill-card-detail", "");
  const typeField = createElement("div", "skill-form-field");
  const typeLabel = createElement("label", "", "Proposal type");
  typeLabel.htmlFor = "skillProposalType";
  const type = document.createElement("select");
  type.id = "skillProposalType";
  type.name = "proposalType";
  type.required = true;
  typeField.append(typeLabel, type);

  const offeredField = createElement("div", "skill-form-field");
  offeredField.id = "skillOfferedField";
  const offeredLabel = createElement("label", "", "Skill you can offer");
  offeredLabel.htmlFor = "skillOfferedSkill";
  const offered = document.createElement("input");
  offered.id = "skillOfferedSkill";
  offered.name = "offeredSkill";
  offered.maxLength = 500;
  offered.placeholder = "Describe what you can offer";
  offeredField.append(offeredLabel, offered);

  const messageField = createElement("div", "skill-form-field");
  const messageLabel = createElement("label", "", "Message");
  messageLabel.htmlFor = "skillProposalMessage";
  const message = document.createElement("textarea");
  message.id = "skillProposalMessage";
  message.name = "message";
  message.maxLength = 1000;
  message.rows = 5;
  message.required = true;
  message.placeholder = "Introduce yourself and explain what you would like to exchange";
  messageField.append(messageLabel, message);

  const actions = createElement("div", "skill-dialog-actions");
  const cancel = createElement("button", "action light", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", () => closeDialog(dialog));
  const submit = createElement("button", "action", "Send proposal");
  submit.type = "submit";
  actions.append(cancel, submit);

  form.append(listingName, typeField, offeredField, messageField, actions);
  dialog.append(header, form);
  document.body.appendChild(dialog);

  dialog._listingName = listingName;
  dialog._type = type;
  dialog._offeredField = offeredField;
  dialog._offered = offered;
  dialog._message = message;
  dialog._submit = submit;
  dialog._form = form;
  return dialog;
}

function initializeSkillExchange(root) {
  if (root.dataset.initialized === "true") return;
  root.dataset.initialized = "true";

  const state = {
    user: null,
    discoveryPage: 1,
    discoveryHasMore: false,
    listings: [],
    mineListings: [],
    proposals: [],
    searchTimer: null
  };

  const listingDialog = createListingDialog(root);
  const proposalDialog = createProposalDialog(root);

  root.querySelectorAll("[data-skill-tab]").forEach(tab => {
    tab.addEventListener("click", () => {
      root.querySelectorAll("[data-skill-tab]").forEach(candidate => {
        const active = candidate.dataset.skillTab === tab.dataset.skillTab;
        candidate.classList.toggle("active", active);
        candidate.setAttribute("aria-selected", String(active));
      });
      root.querySelectorAll("[data-skill-panel]").forEach(panel => {
        const active = panel.dataset.skillPanel === tab.dataset.skillTab;
        panel.classList.toggle("active", active);
        panel.hidden = !active;
      });
      if (tab.dataset.skillTab === "mine") loadMine();
      if (tab.dataset.skillTab === "proposals") loadProposals();
    });
  });

  async function loadCurrentUser() {
    try {
      const result = await apiRequest("/auth/me");
      state.user = result.user;
    } catch (error) {
      showMessage(root.querySelector("#skillDiscoveryMessage"), getSafeErrorMessage(error), "error");
    }
  }

  async function loadDiscovery({ append = false } = {}) {
    const results = root.querySelector("#skillDiscoveryResults");
    const more = root.querySelector("#skillDiscoveryMore");
    const message = root.querySelector("#skillDiscoveryMessage");
    const search = root.querySelector("#skillSearch").value.trim();
    const category = root.querySelector("#skillCategoryFilter").value.trim();
    const experience = root.querySelector("#skillExperienceFilter").value;
    const method = root.querySelector("#skillMethodFilter").value;
    const page = append ? state.discoveryPage + 1 : 1;

    if (!append) {
      state.discoveryPage = 1;
      results.replaceChildren();
      const loading = createElement("div", "empty-state", "Loading skill listings...");
      results.appendChild(loading);
    }
    more.disabled = true;
    hideMessage(message);

    const params = new URLSearchParams({ page: String(page), limit: "20" });
    if (search.length >= 2) params.set("q", search);
    if (category) params.set("category", category);
    if (experience) params.set("experienceLevel", experience);
    if (method) params.set("exchangeMethod", method);

    try {
      const result = await apiRequest(`/skills?${params}`);
      if (!append) results.replaceChildren();
      state.discoveryPage = page;
      state.discoveryHasMore = result.hasMore;
      state.listings = append ? state.listings.concat(result.listings) : result.listings;
      if (!append && !result.listings.length) {
        results.appendChild(createElement("div", "empty-state", "No approved skill listings match these filters."));
      } else {
        for (const listing of result.listings) results.appendChild(createDiscoveryCard(listing));
      }
      more.hidden = !state.discoveryHasMore;
    } catch (error) {
      results.replaceChildren();
      showMessage(message, getSafeErrorMessage(error), "error");
    } finally {
      more.disabled = false;
    }
  }

  function createDiscoveryCard(listing) {
    const card = createElement("article", "skill-card");
    const header = createElement("div", "skill-card-header");
    const title = createElement("h2", "", listing.title);
    header.append(title, makeBadge(humanize(listing.exchangeMethod), listing.exchangeMethod));

    const description = createElement("p", "skill-card-description", listing.description);
    const category = createElement("p", "skill-card-detail", `Category: ${listing.category}`);
    const experience = createElement("p", "skill-card-detail", `Experience: ${humanize(listing.experienceLevel)}`);
    const teach = createElement("p", "skill-card-detail", `Can teach: ${listing.canTeach}`);
    const learn = createElement("p", "skill-card-detail", `Wants to learn: ${listing.wantsToLearn}`);
    const footer = createElement("div", "skill-card-footer");
    const owner = createElement("div");
    owner.append(
      createElement("strong", "", listing.provider?.displayName || "Safe Minds member"),
      createElement("span", "subtext", listing.provider?.role === "counsellor" ? "Counsellor" : "Member")
    );

    const actions = createElement("div", "skill-card-actions");
    const isOwner = listing.provider?.id === state.user?.id;
    if (!isOwner) {
      const propose = createElement("button", "action", "Propose exchange");
      propose.type = "button";
      propose.addEventListener("click", () => openProposal(listing));
      const contact = createElement("button", "action light", "Send chat invitation");
      contact.type = "button";
      contact.addEventListener("click", () => contactProvider(listing, contact));
      actions.append(propose, contact);
    } else {
      actions.append(createElement("span", "skill-badge approved", "Your listing"));
    }
    footer.append(owner, actions);
    card.append(header, description, category, experience, teach, learn, footer);
    return card;
  }

  async function contactProvider(listing, button) {
    if (!listing.provider?.id) return;
    setButtonBusy(button, true, "Sending...");
    try {
      await apiRequest("/invitations", {
        method: "POST",
        body: { targetUserId: listing.provider.id, relationship: "friend" }
      });
      button.textContent = "Invitation sent";
      button.disabled = true;
    } catch (error) {
      setButtonBusy(button, false);
      window.alert(getSafeErrorMessage(error));
    }
  }

  function openProposal(listing) {
    const dialog = proposalDialog;
    dialog.dataset.listingId = listing.id;
    dialog._listingName.textContent = listing.title;
    dialog._type.replaceChildren();
    if (listing.exchangeMethod === "teaching") {
      dialog._type.append(new Option("Teaching", "teaching"));
    } else if (listing.exchangeMethod === "skill_swap") {
      dialog._type.append(new Option("Skill swapping", "skill_swap"));
    } else {
      dialog._type.append(
        new Option("Teaching", "teaching"),
        new Option("Skill swapping", "skill_swap")
      );
    }
    dialog._offered.value = "";
    dialog._message.value = "";
    dialog._offeredField.hidden = dialog._type.value !== "skill_swap";
    dialog._offered.required = dialog._type.value === "skill_swap";
    dialog._type.onchange = () => {
      const swapping = dialog._type.value === "skill_swap";
      dialog._offeredField.hidden = !swapping;
      dialog._offered.required = swapping;
    };

    const pendingProposal = state.proposals.find(proposal =>
      proposal.status === "pending" &&
      proposal.listing?.id === listing.id &&
      proposal.isProposer
    );
    if (pendingProposal) {
      window.alert("You already have a pending proposal for this listing.");
      return;
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  proposalDialog._form.addEventListener("submit", async event => {
    event.preventDefault();
    const listingId = proposalDialog.dataset.listingId;
    const body = {
      proposalType: proposalDialog._type.value,
      message: proposalDialog._message.value.trim()
    };
    if (proposalDialog._type.value === "skill_swap") {
      body.offeredSkill = proposalDialog._offered.value.trim();
    }
    const submit = proposalDialog._submit;
    setButtonBusy(submit, true, "Sending...");
    try {
      await apiRequest(`/skills/${encodeURIComponent(listingId)}/proposals`, {
        method: "POST",
        body
      });
      closeDialog(proposalDialog);
      showMessage(root.querySelector("#skillDiscoveryMessage"), "Your proposal was sent.", "success");
      await loadProposals();
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
    } finally {
      setButtonBusy(submit, false);
    }
  });

  async function loadMine() {
    const results = root.querySelector("#skillMineResults");
    const message = root.querySelector("#skillMineMessage");
    results.replaceChildren();
    results.appendChild(createElement("div", "empty-state", "Loading your listings..."));
    hideMessage(message);
    try {
      const result = await apiRequest("/skills/mine?limit=50");
      state.mineListings = result.listings;
      results.replaceChildren();
      if (!result.listings.length) {
        results.appendChild(createElement("div", "empty-state", "You have not created any skill listings yet."));
        return;
      }
      for (const listing of result.listings) results.appendChild(createMineCard(listing));
    } catch (error) {
      results.replaceChildren();
      showMessage(message, getSafeErrorMessage(error), "error");
    }
  }

  function createMineCard(listing) {
    const card = createElement("article", "skill-card");
    const header = createElement("div", "skill-card-header");
    const title = createElement("h2", "", listing.title);
    const status = makeBadge(humanize(listing.moderationStatus), listing.moderationStatus);
    header.append(title, status);
    card.append(
      header,
      createElement("p", "skill-card-description", listing.description),
      createElement("p", "skill-card-detail", `Category: ${listing.category}`),
      createElement("p", "skill-card-detail", `Experience: ${humanize(listing.experienceLevel)}`),
      createElement("p", "skill-card-detail", `Method: ${humanize(listing.exchangeMethod)}`),
      createElement("p", "skill-card-detail", `Can teach: ${listing.canTeach}`),
      createElement("p", "skill-card-detail", `Wants to learn: ${listing.wantsToLearn}`),
      createElement("p", "skill-card-detail", `Updated: ${formatDate(listing.updatedAt)}`)
    );

    if (["pending", "rejected", "suspended"].includes(listing.moderationStatus)) {
      card.appendChild(createElement(
        "p",
        "skill-card-detail",
        "This listing is not publicly available until an administrator approves it."
      ));
    }

    const footer = createElement("div", "skill-card-footer");
    const actions = createElement("div", "skill-card-actions");
    const edit = createElement("button", "action", "Edit");
    edit.type = "button";
    edit.addEventListener("click", () => openListingEditor(listing));
    actions.append(edit);

    const toggle = createElement("button", "action light", listing.status === "active" ? "Deactivate" : "Reactivate");
    toggle.type = "button";
    toggle.addEventListener("click", () => toggleListing(listing, toggle));
    actions.append(toggle);

    const remove = createElement("button", "action light", "Delete");
    remove.type = "button";
    remove.addEventListener("click", () => deleteListing(listing, remove));
    actions.append(remove);
    footer.append(actions);
    card.appendChild(footer);
    return card;
  }

  function openListingEditor(listing = null) {
    const dialog = listingDialog;
    dialog.dataset.editingId = listing?.id || "";
    dialog._title.textContent = listing ? "Edit skill listing" : "Create skill listing";
    dialog._submit.textContent = listing ? "Save changes" : "Create listing";
    const fields = dialog._fields;
    fields.Title.value = listing?.title || "";
    fields.Description.value = listing?.description || "";
    fields.Category.value = listing?.category || "";
    fields.ExperienceLevel.value = listing?.experienceLevel || "beginner";
    fields.ExchangeMethod.value = listing?.exchangeMethod || "teaching";
    fields.CanTeach.value = listing?.canTeach || "";
    fields.WantsToLearn.value = listing?.wantsToLearn || "";
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  listingDialog._form.addEventListener("submit", async event => {
    event.preventDefault();
    const fields = listingDialog._fields;
    const body = {
      title: fields.Title.value.trim(),
      description: fields.Description.value.trim(),
      category: fields.Category.value.trim(),
      experienceLevel: fields.ExperienceLevel.value,
      exchangeMethod: fields.ExchangeMethod.value,
      canTeach: fields.CanTeach.value.trim(),
      wantsToLearn: fields.WantsToLearn.value.trim()
    };
    const editingId = listingDialog.dataset.editingId;
    setButtonBusy(listingDialog._submit, true, editingId ? "Saving..." : "Creating...");
    try {
      if (editingId) {
        await apiRequest(`/skills/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          body
        });
      } else {
        await apiRequest("/skills", { method: "POST", body });
      }
      closeDialog(listingDialog);
      showMessage(
        root.querySelector("#skillMineMessage"),
        editingId
          ? "Listing updated. Your edit is pending administrator approval."
          : "Listing created and pending administrator approval.",
        "success"
      );
      await Promise.all([loadMine(), loadDiscovery()]);
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
    } finally {
      setButtonBusy(listingDialog._submit, false);
    }
  });

  root.querySelector("#skillCreateButton")?.addEventListener("click", () => openListingEditor());

  async function toggleListing(listing, button) {
    const nextStatus = listing.status === "active" ? "inactive" : "active";
    const confirmation = window.confirm(
      nextStatus === "inactive"
        ? "Deactivate this listing? It will no longer receive proposals."
        : "Reactivate this listing?"
    );
    if (!confirmation) return;
    setButtonBusy(button, true, "Updating...");
    try {
      await apiRequest(`/skills/${encodeURIComponent(listing.id)}`, {
        method: "PATCH",
        body: { status: nextStatus }
      });
      showMessage(root.querySelector("#skillMineMessage"), `Listing ${nextStatus === "active" ? "reactivated" : "deactivated"}.`, "success");
      await Promise.all([loadMine(), loadDiscovery()]);
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
    } finally {
      setButtonBusy(button, false);
    }
  }

  async function deleteListing(listing, button) {
    if (!window.confirm("Delete this skill listing? Pending proposals will be cancelled.")) return;
    setButtonBusy(button, true, "Deleting...");
    try {
      await apiRequest(`/skills/${encodeURIComponent(listing.id)}`, { method: "DELETE" });
      showMessage(root.querySelector("#skillMineMessage"), "Listing deleted.", "success");
      await Promise.all([loadMine(), loadDiscovery()]);
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
    } finally {
      setButtonBusy(button, false);
    }
  }

  async function loadProposals() {
    const incoming = root.querySelector("#skillIncomingResults");
    const outgoing = root.querySelector("#skillOutgoingResults");
    incoming.replaceChildren(createElement("div", "empty-state", "Loading proposals..."));
    outgoing.replaceChildren(createElement("div", "empty-state", "Loading proposals..."));
    try {
      const result = await apiRequest("/skill-exchange/proposals?limit=50");
      state.proposals = result.proposals;
      incoming.replaceChildren();
      outgoing.replaceChildren();
      const incomingItems = result.proposals.filter(proposal => proposal.isRecipient);
      const outgoingItems = result.proposals.filter(proposal => proposal.isProposer);
      if (!incomingItems.length) incoming.appendChild(createElement("div", "empty-state", "No incoming proposals."));
      if (!outgoingItems.length) outgoing.appendChild(createElement("div", "empty-state", "No outgoing proposals."));
      incomingItems.forEach(proposal => incoming.appendChild(createProposalCard(proposal, true)));
      outgoingItems.forEach(proposal => outgoing.appendChild(createProposalCard(proposal, false)));
    } catch (error) {
      const message = getSafeErrorMessage(error);
      incoming.replaceChildren(createElement("div", "empty-state", message));
      outgoing.replaceChildren(createElement("div", "empty-state", message));
    }
  }

  function createProposalCard(proposal, incoming) {
    const card = createElement("article", "skill-proposal-card");
    const title = createElement("h3", "", proposal.listing?.title || "Skill listing");
    const meta = createElement("div", "skill-proposal-meta");
    meta.append(
      createElement("span", "", incoming
        ? `From ${proposal.proposer?.displayName || "Safe Minds member"}`
        : `To ${proposal.recipient?.displayName || "Safe Minds member"}`
      ),
      document.createTextNode(" · "),
      createElement("span", "", humanize(proposal.proposalType))
    );
    card.append(title, meta, makeBadge(humanize(proposal.status), proposal.status));
    card.appendChild(createElement("p", "", proposal.message));
    if (proposal.offeredSkill) {
      card.appendChild(createElement("p", "", `Offered skill: ${proposal.offeredSkill}`));
    }
    card.appendChild(createElement("p", "subtext", `Created ${formatDate(proposal.createdAt)} · Updated ${formatDate(proposal.updatedAt)}`));

    const actions = createElement("div", "skill-proposal-actions");
    if (incoming && proposal.status === "pending") {
      const accept = createElement("button", "action", "Accept");
      accept.type = "button";
      accept.addEventListener("click", () => updateProposal(proposal.id, "accept", accept));
      const decline = createElement("button", "action light", "Decline");
      decline.type = "button";
      decline.addEventListener("click", () => updateProposal(proposal.id, "decline", decline));
      actions.append(accept, decline);
    }
    if (!incoming && proposal.status === "pending") {
      const withdraw = createElement("button", "action light", "Withdraw");
      withdraw.type = "button";
      withdraw.addEventListener("click", () => updateProposal(proposal.id, "withdraw", withdraw));
      actions.append(withdraw);
    }
    if (actions.childElementCount) card.appendChild(actions);
    return card;
  }

  async function updateProposal(proposalId, action, button) {
    if (!window.confirm(`${humanize(action)} this proposal?`)) return;
    setButtonBusy(button, true, "Updating...");
    try {
      await apiRequest(`/skill-exchange/proposals/${encodeURIComponent(proposalId)}`, {
        method: "PATCH",
        body: { action }
      });
      await loadProposals();
      await loadDiscovery();
    } catch (error) {
      window.alert(getSafeErrorMessage(error));
      setButtonBusy(button, false);
    }
  }

  root.querySelector("#skillDiscoveryMore")?.addEventListener("click", () => loadDiscovery({ append: true }));
  root.querySelector("#skillCategoryFilter")?.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => loadDiscovery(), 300);
  });
  root.querySelector("#skillSearch")?.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => loadDiscovery(), 300);
  });
  root.querySelector("#skillExperienceFilter")?.addEventListener("change", () => loadDiscovery());
  root.querySelector("#skillMethodFilter")?.addEventListener("change", () => loadDiscovery());

  window.addEventListener("safe-minds-notifications-changed", () => {
    if (root.querySelector('[data-skill-panel="proposals"]')?.hidden === false) {
      loadProposals();
    }
  });

  loadCurrentUser()
    .then(() => Promise.all([loadDiscovery(), loadProposals()]))
    .catch(error => console.error("Could not initialize Skill Exchange.", error));
}

document.querySelectorAll("[data-skill-exchange]").forEach(initializeSkillExchange);
