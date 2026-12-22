// Halyard, a small issue tracker. It works on its own: everything it knows is in its state, and
// every change goes through `on`. Continuum drives it with the same events your mouse and
// keyboard produce.

const PEOPLE = ["Mara", "Idris", "Jun", "Sol"];
const STATUSES = ["Open", "In progress", "Blocked", "Fixed"];
const PRIORITIES = ["Urgent", "High", "Medium", "Low"];
const ME = "You";

const ISSUES = [
  ["FN-21", "Offline sync", "High", "Open", "Mara", "2h",
    "Notes written without a connection should sync as soon as the phone is back online. Today they wait for the next launch, and an edit made in the meantime can overwrite them."],
  ["FN-34", "Offline maps go stale after a route edit", "Medium", "In progress", "Idris", "5h",
    "Change a route while offline and the map keeps showing the old one until you reconnect."],
  ["FN-29", "Voice notes cut off at 60 seconds", "Urgent", "Open", "Jun", "1d",
    "The recorder keeps going but only the first minute is saved. Happens on every device we tried."],
  ["FN-27", "Photos lose their location on import", "Medium", "Open", "Sol", "1d",
    "Location is stripped when a photo comes in through the share sheet. The camera path is fine."],
  ["FN-26", "Share sheet opens behind the keyboard", "Low", "Open", "Mara", "2d",
    "Only with a hardware keyboard attached."],
  ["FN-24", "Search ignores accents", "Medium", "Blocked", "Jun", "3d",
    "Searching for cafe should find café. Waiting on the new tokenizer."],
  ["FN-19", "Dark mode flashes white on launch", "High", "In progress", "Sol", "4d",
    "The launch screen is drawn before the theme loads."],
  ["FN-16", "PDF export drops tables", "Medium", "Open", "Idris", "6d",
    "Tables wider than the page disappear instead of shrinking."],
  ["FN-12", "Widget shows yesterday's notes", "Low", "Fixed", "Mara", "1w",
    "It refreshed at midnight UTC instead of local midnight."],
];

const initial = {
  "view/page": "list",
  "view/query": "",
  "view/filter": "all",
  "next": "35",
};
for (const [id, title, priority, status, owner, age, body] of ISSUES) {
  Object.assign(initial, {
    [`issue/${id}/title`]: title,
    [`issue/${id}/priority`]: priority,
    [`issue/${id}/status`]: status,
    [`issue/${id}/owner`]: owner,
    [`issue/${id}/age`]: age,
    [`issue/${id}/body`]: body,
  });
}
Object.assign(initial, {
  "note/FN-21/001/who": "Idris",
  "note/FN-21/001/text": "Reproduced on a plane. Three notes stuck until I relaunched.",
  "note/FN-21/002/who": "Mara",
  "note/FN-21/002/text": "The retry only runs at launch. Listening for the connection instead.",
});

// ── Reading the state ────────────────────────────────────────────────────────────────────────

const issueIds = (state) =>
  Object.keys(state).filter((key) => /^issue\/[^/]+\/title$/.test(key)).map((key) => key.split("/")[1]);

function listed(state) {
  const query = state["view/query"].trim().toLowerCase();
  const filter = state["view/filter"];
  return issueIds(state)
    .filter((id) => !state[`issue/${id}/archived`])
    .filter((id) => `${id} ${state[`issue/${id}/title`]}`.toLowerCase().includes(query))
    .filter((id) => filter === "all" || (state[`issue/${id}/status`] === "Fixed") === (filter === "fixed"))
    .sort((a, b) =>
      PRIORITIES.indexOf(state[`issue/${a}/priority`]) - PRIORITIES.indexOf(state[`issue/${b}/priority`]) ||
      b.localeCompare(a, "en", { numeric: true }));
}

const notes = (state, id) =>
  Object.keys(state).filter((key) => key.startsWith(`note/${id}/`) && key.endsWith("/text")).sort()
    .map((key) => ({ who: state[key.replace(/text$/, "who")], text: state[key], event: key.replace(/text$/, "event") in state }));

/** The stories and captures that share this example call this row "issue". */
const rowId = (id) => (id === "FN-21" ? "issue" : `issue:${id}`);

// ── Changing it ──────────────────────────────────────────────────────────────────────────────

function on({ type, id, value }, state, set) {
  const page = state["view/page"];
  const field = (name) => `issue/${page}/${name}`;

  const log = (text, event) => {
    const count = String(notes(state, page).length + 1).padStart(3, "0");
    set(`note/${page}/${count}/who`, ME);
    set(`note/${page}/${count}/text`, text);
    if (event) set(`note/${page}/${count}/event`, "yes");
  };

  if (type === "input") {
    if (id === "search") return set("view/query", value);
    if (id === "title" || id === "draft") return set(field(id), value);
    if (id === "status" || id === "priority" || id === "owner") {
      if (state[field(id)] === value) return;
      set(field(id), value);
      set(field("age"), "now");
      return log(id === "owner" ? `gave this to ${value}` : `set ${id} to ${value}`, true);
    }
    return;
  }

  if (id === "back") return set("view/page", "list");
  if (id === "clear") return set("view/query", "");
  if (id.startsWith("filter:")) return set("view/filter", id.slice(7));
  if (id === "issue") return set("view/page", "FN-21");
  if (id.startsWith("issue:")) return set("view/page", id.slice(6));
  if (id === "comment") {
    const draft = (state[field("draft")] ?? "").trim();
    if (!draft) return;
    log(draft, false);
    set(field("draft"), null);
    return set(field("age"), "now");
  }
  if (id === "archive") {
    set(field("archived"), "yes");
    return set("view/page", "list");
  }
  if (id === "new") {
    const next = `FN-${state.next}`;
    set("next", String(Number(state.next) + 1));
    set(`issue/${next}/title`, "");
    set(`issue/${next}/priority`, "Medium");
    set(`issue/${next}/status`, "Open");
    set(`issue/${next}/owner`, PEOPLE[0]);
    set(`issue/${next}/age`, "now");
    set(`issue/${next}/body`, "");
    return set("view/page", next);
  }
}

// ── Drawing it ───────────────────────────────────────────────────────────────────────────────

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ESCAPES[c]);
const slug = (text) => text.toLowerCase().replace(" ", "-");

const bars = (priority) => {
  const level = 4 - PRIORITIES.indexOf(priority);
  return `<svg class="bars" viewBox="0 0 16 14" aria-hidden="true">${[0, 1, 2, 3]
    .map((i) => `<rect x="${i * 4}" y="${9 - i * 3}" width="3" height="${5 + i * 3}" rx="1" class="${i < level ? "on" : ""}"/>`).join("")}</svg>`;
};

const row = (state, id) => {
  const get = (name) => state[`issue/${id}/${name}`];
  return `<button class="row" data-key="${id}" data-id="${rowId(id)}">
    <span class="bar-cell ${slug(get("priority"))}" title="${get("priority")}">${bars(get("priority"))}</span>
    <span class="key">${id}</span>
    <span class="name ${get("status") === "Fixed" ? "done" : ""}">${esc(get("title")) || "Untitled"}</span>
    <span class="status ${slug(get("status"))}">${get("status")}</span>
    <span class="owner">${get("owner")}</span>
    <span class="age">${get("age")}</span>
  </button>`;
};

const list = (state) => {
  const ids = listed(state);
  const query = state["view/query"];
  const filter = state["view/filter"];
  const tab = (id, label) =>
    `<button data-id="filter:${id}" aria-pressed="${filter === id}">${label}</button>`;
  return `<div class="page" data-key="list">
    <header>
      <span class="brand"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M12 4l8 13H12M12 8 5 17h7"/></svg>Halyard</span>
      <label class="search"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="m13.5 13.5 3.5 3.5"/></svg>
        <input data-id="search" type="text" placeholder="Search" aria-label="Search issues" autocomplete="off" spellcheck="false" value="${esc(query)}">
        ${query ? `<button data-id="clear" class="clear" aria-label="Clear search">Clear</button>` : ""}</label>
      <button data-id="new" class="primary">New issue</button>
    </header>
    <div class="heading"><h1>Fieldnote</h1><nav aria-label="Filter">${tab("all", "All")}${tab("open", "Active")}${tab("fixed", "Fixed")}</nav></div>
    <div class="rows">${ids.map((id) => row(state, id)).join("") ||
      `<p class="empty">No issue matches “${esc(query)}”.</p>`}</div>
  </div>`;
};

const picker = (state, page, id, options) => {
  const value = state[`issue/${page}/${id}`];
  return `<label class="field"><span>${id[0].toUpperCase() + id.slice(1)}</span>
    <select data-id="${id}" value="${value}" class="${slug(value)}">${options.map((o) => `<option>${o}</option>`).join("")}</select></label>`;
};

const detail = (state) => {
  const page = state["view/page"];
  const get = (name) => state[`issue/${page}/${name}`];
  return `<div class="page" data-key="${page}">
    <header>
      <button data-id="back" class="quiet"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4 6 10l6 6"/></svg>All issues</button>
      <span class="key">${page}</span>
      <button data-id="archive" class="quiet">Archive</button>
    </header>
    <div class="columns">
      <article>
        <input data-id="title" class="title" aria-label="Title" placeholder="Name this issue" value="${esc(get("title"))}" autocomplete="off" spellcheck="false">
        <p class="body">${esc(get("body")) || "No description yet."}</p>
        <ol class="notes" aria-label="Activity">${notes(state, page).map((note, i) =>
          `<li data-key="${i}" class="${note.event ? "event" : ""}"><b>${note.who}</b> <span>${esc(note.text)}</span></li>`).join("")}</ol>
        <form class="composer">
          <input data-id="draft" aria-label="Comment" placeholder="Write a comment" value="${esc(get("draft"))}" autocomplete="off">
          <button data-id="comment">Comment</button>
        </form>
      </article>
      <aside>
        ${picker(state, page, "status", STATUSES)}
        ${picker(state, page, "priority", PRIORITIES)}
        ${picker(state, page, "owner", PEOPLE)}
      </aside>
    </div>
  </div>`;
};

continuum({
  initial,
  on,
  render: (root, state) => continuum.morph(root, state["view/page"] === "list" ? list(state) : detail(state)),
});
