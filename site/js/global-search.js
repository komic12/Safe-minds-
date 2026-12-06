import { apiRequest, getSafeErrorMessage } from "./api.js";

const DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 2;

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderSearchResults(container, results, query, pagination, categoryFilter, onFilter, onMore) {
  container.replaceChildren();
  const filters = createElement("div", "global-search-filters");
  for (const [value, label] of [
    ["all", "All"],
    ["people", "People"],
    ["communityPosts", "Posts"]
  ]) {
    const filter = createElement("button", "global-search-filter", label);
    filter.type = "button";
    filter.setAttribute("aria-pressed", String(categoryFilter === value));
    filter.addEventListener("click", () => onFilter(value));
    filters.appendChild(filter);
  }
  container.appendChild(filters);
  const groups = [
    ["people", "People", results.people, "No matching members."],
    ["communityPosts", "SafeSocial posts", results.communityPosts, "No matching posts."]
  ];

  for (const [key, title, items, emptyText] of groups) {
    if (categoryFilter !== "all" && categoryFilter !== key) continue;
    const group = createElement("section", "global-search-group");
    const heading = createElement("h3", "", title);
    group.appendChild(heading);
    if (!items.length) {
      group.appendChild(createElement("p", "global-search-state", emptyText));
    }

    for (const item of items) {
      const row = createElement("div", "global-search-item");
      const copy = createElement("div", "global-search-item-copy");
      if (key === "people") {
        copy.appendChild(createElement("strong", "", item.displayName));
        copy.appendChild(createElement(
          "p",
          "",
          item.counsellorVerified ? "Verified counsellor" : "Safer Minds member"
        ));
        const invite = createElement("button", "global-search-action", "Invite");
        invite.type = "button";
        invite.addEventListener("click", async () => {
          invite.disabled = true;
          invite.textContent = "Sending...";
          try {
            await apiRequest("/invitations", {
              method: "POST",
              body: { targetUserId: item.id, relationship: "friend" }
            });
            invite.textContent = "Invitation sent";
          } catch (error) {
            invite.disabled = false;
            invite.textContent = getSafeErrorMessage(error);
          }
        });
        row.append(copy, invite);
      } else {
        copy.appendChild(createElement("strong", "", item.author.displayName));
        copy.appendChild(createElement("p", "", item.preview));
        const link = createElement("a", "", "View post");
        link.href = `community.html?post=${encodeURIComponent(item.id)}`;
        row.append(copy, link);
      }
      group.appendChild(row);
    }
    container.appendChild(group);
  }

  const visibleResults = categoryFilter === "people"
    ? results.people
    : categoryFilter === "communityPosts"
      ? results.communityPosts
      : results.people.concat(results.communityPosts);
  if (!visibleResults.length) {
    const state = createElement("p", "global-search-state", `No results for "${query}".`);
    container.prepend(state);
  }

  const hasMore = categoryFilter === "people"
    ? pagination.peopleHasMore
    : categoryFilter === "communityPosts"
      ? pagination.communityPostsHasMore
      : pagination.hasMore;
  if (hasMore) {
    const more = createElement("button", "global-search-action global-search-more", "Load more results");
    more.type = "button";
    more.addEventListener("click", onMore);
    container.appendChild(more);
  }
}

function mountGlobalSearch(root, index) {
  const form = createElement("form", "global-search-form");
  form.setAttribute("role", "search");
  const input = createElement("input", "global-search-input");
  input.type = "search";
  input.minLength = MIN_QUERY_LENGTH;
  input.maxLength = 100;
  input.autocomplete = "off";
  input.placeholder = "Search people and SafeSocial";
  input.setAttribute("aria-label", "Search Safer Minds");
  input.setAttribute("aria-controls", `globalSearchResults${index}`);
  const clear = createElement("button", "global-search-clear", "Clear");
  clear.type = "button";
  clear.hidden = true;
  clear.setAttribute("aria-label", "Clear search");
  const submit = createElement("button", "global-search-submit", "Search");
  submit.type = "submit";
  form.append(input, clear, submit);

  const resultsPanel = createElement("div", "global-search-results");
  resultsPanel.id = `globalSearchResults${index}`;
  resultsPanel.hidden = true;
  resultsPanel.setAttribute("role", "region");
  resultsPanel.setAttribute("aria-label", "Search results");
  resultsPanel.setAttribute("aria-live", "polite");
  input.setAttribute("aria-expanded", "false");
  root.replaceChildren(form, resultsPanel);

  let timer;
  let currentPage = 1;
  let currentQuery = "";
  let currentResults = { people: [], communityPosts: [] };
  let currentPagination = { hasMore: false };
  let currentCategoryFilter = "all";
  let requestId = 0;
  let controller;

  function renderCurrentResults() {
    renderSearchResults(
      resultsPanel,
      currentResults,
      currentQuery,
      currentPagination,
      currentCategoryFilter,
      filter => {
        currentCategoryFilter = filter;
        renderCurrentResults();
      },
      () => search(currentPage + 1, true)
    );
  }

  function closeResults() {
    resultsPanel.hidden = true;
    input.setAttribute("aria-expanded", "false");
  }

  async function search(page = 1, append = false) {
    const query = input.value.trim();
    if (query.length < MIN_QUERY_LENGTH) {
      if (query) {
        resultsPanel.replaceChildren(
          createElement("p", "global-search-state", "Enter at least two characters to search.")
        );
        resultsPanel.hidden = false;
        input.setAttribute("aria-expanded", "true");
      } else {
        closeResults();
      }
      return;
    }
    currentPage = page;
    currentQuery = query;
    controller?.abort();
    controller = new AbortController();
    const thisRequest = ++requestId;
    resultsPanel.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (!append) {
      resultsPanel.replaceChildren(createElement("p", "global-search-state", "Searching..."));
      currentResults = { people: [], communityPosts: [] };
    }
    submit.disabled = true;

    try {
      const params = new URLSearchParams({ q: query, page: String(page), limit: "5" });
      const result = await apiRequest(`/search?${params}`, {
        signal: controller.signal
      });
      if (thisRequest !== requestId || query !== input.value.trim()) return;
      currentResults.people = append
        ? currentResults.people.concat(result.results.people)
        : result.results.people;
      currentResults.communityPosts = append
        ? currentResults.communityPosts.concat(result.results.communityPosts)
        : result.results.communityPosts;
      currentPagination = result.pagination;
      renderCurrentResults();
    } catch (error) {
      if (error.name === "AbortError" || thisRequest !== requestId) return;
      resultsPanel.replaceChildren(
        createElement("p", "global-search-state error", getSafeErrorMessage(error))
      );
    } finally {
      if (thisRequest === requestId) submit.disabled = false;
    }
  }

  input.addEventListener("input", () => {
    clear.hidden = input.value.length === 0;
    clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < MIN_QUERY_LENGTH) {
      controller?.abort();
      requestId++;
      closeResults();
      return;
    }
    timer = setTimeout(() => search(), DEBOUNCE_MS);
  });
  input.addEventListener("focus", () => {
    if (input.value.trim().length >= MIN_QUERY_LENGTH && resultsPanel.childElementCount) {
      resultsPanel.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") closeResults();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    clearTimeout(timer);
    search();
  });
  clear.addEventListener("click", () => {
    clearTimeout(timer);
    controller?.abort();
    requestId++;
    input.value = "";
    clear.hidden = true;
    closeResults();
    input.focus();
  });
  document.addEventListener("pointerdown", event => {
    if (!root.contains(event.target)) closeResults();
  });
}

document.querySelectorAll("[data-global-search]").forEach(mountGlobalSearch);
