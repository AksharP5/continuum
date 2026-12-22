// A list of things to do. Replace it with your own app.
//
// `initial` is all the app knows: a flat object of strings.
// `on` hears every click and every input on an element with a `data-id`, from the film or from
// whoever is watching, and changes the state with `set(key, value)`. `null` removes a key.
// `render` draws the state. `continuum.morph` updates the page and keeps the caret where it was.
//
// Keys under `view/` say what is on screen. The film takes those back after a detour, and keeps
// every other change.

const initial = {
  "view/draft": "",
  "item/1/text": "Reply to Noor",
  "item/2/text": "Book the train",
  "count": "2",
};

function on({ type, id, value }, state, set) {
  if (type === "input" && id === "draft") return set("view/draft", value);
  if (id === "add" && state["view/draft"].trim()) {
    const next = String(Number(state.count) + 1);
    set("count", next);
    set(`item/${next}/text`, state["view/draft"].trim());
    return set("view/draft", "");
  }
  if (id.startsWith("item/")) set(`${id}/done`, state[`${id}/done`] ? null : "yes");
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function render(root, state) {
  const items = Object.keys(state).filter((key) => key.endsWith("/text")).map((key) => key.slice(0, -5));
  continuum.morph(root, `
    <main>
      <h1>Today</h1>
      <form>
        <input data-id="draft" value="${escape(state["view/draft"])}" placeholder="Something to do" aria-label="Something to do" autocomplete="off">
        <button data-id="add">Add</button>
      </form>
      <ul>${items.map((item) => `
        <li><button data-id="${item}" aria-pressed="${Boolean(state[`${item}/done`])}">${escape(state[`${item}/text`])}</button></li>`).join("")}
      </ul>
    </main>`);
}

continuum({ initial, on, render });
