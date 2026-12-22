// The player: draws what the engine says and passes on what people do. Time, state, the cursor's
// path and every detour live in the engine (Blood, compiled to WebAssembly).
(() => {
  "use strict";

  const project = JSON.parse(document.getElementById("continuum-project").textContent);
  const host = document.querySelector("continuum-film");
  const appRoot = host.querySelector('[slot="app"]');
  const ghostRoot = host.querySelector('[slot="ghost"]');

  let resolveApp;
  const appReady = new Promise((resolve) => { resolveApp = resolve; });

  /** Apps call this once with `initial`, `on` and `render`. */
  window.continuum = resolveApp;
  window.continuum.morph = morph;

  // ── The engine ─────────────────────────────────────────────────────────────────────────────

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  async function loadWasm(base64) {
    const packed = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
    const { instance } = await WebAssembly.instantiate(await new Response(stream).arrayBuffer(), {});
    instance.exports.__wasm_call_ctors?.();
    return instance.exports;
  }

  class Film {
    /** `wasm` is the engine's exports, `app` what the app passed to `continuum`. */
    constructor(wasm, app, story, take, performed) {
      this.wasm = wasm;
      this.app = app;
      this.epoch = 0;
      this.cache = new Map();
      this.poseAt = wasm.blood_alloc(64, 16) >>> 0;
      const texts = [JSON.stringify(story), take ? JSON.stringify(take) : ""];
      this.id = this.pass(texts, (...args) => wasm.film_open(...args, performed));
      if (!this.id) throw new Error(this.refusal(texts));
      for (const [key, value] of Object.entries(app.initial)) this.write(key, value);
    }

    /** Calls `fn` with a pointer and a length for each string. */
    pass(strings, fn) {
      const args = [];
      const held = [];
      for (const string of strings) {
        const bytes = encoder.encode(string);
        const at = bytes.length ? this.wasm.blood_alloc(bytes.length, 1) >>> 0 : 0;
        if (at) {
          new Uint8Array(this.wasm.memory.buffer, at, bytes.length).set(bytes);
          held.push([at, bytes.length]);
        }
        args.push(at, bytes.length);
      }
      const answer = fn(...args);
      for (const [at, length] of held) this.wasm.blood_free(at, length);
      return answer;
    }

    /** Reads text the engine copies out: `copy` gets a buffer and answers the whole length. */
    copy(copy, size = 4096) {
      const at = this.wasm.blood_alloc(size, 1) >>> 0;
      const length = copy(at, size) >>> 0;
      const text = length <= size ? decoder.decode(new Uint8Array(this.wasm.memory.buffer, at, length)) : null;
      this.wasm.blood_free(at, size);
      return text ?? this.copy(copy, length);
    }

    refusal(texts) { return this.copy((at, size) => this.pass(texts, (...args) => this.wasm.film_refusal(...args, at, size))); }

    /** The text an export left behind. */
    text(name, ...args) {
      this.wasm[name](this.id, ...args);
      return this.lastText();
    }

    lastText() { return this.copy((at, size) => this.wasm.film_text(this.id, at, size)); }

    write(key, value) {
      if (value === null || value === undefined) this.pass([key], (...args) => this.wasm.film_erase(this.id, ...args));
      else this.pass([key, String(value)], (...args) => this.wasm.film_write(this.id, ...args));
    }

    get head() { return this.wasm.film_head(this.id); }

    /** The app's state at a revision. States the film can return to are kept, the newest few. */
    state(rev) {
      let state = this.cache.get(rev);
      if (!state) {
        state = Object.freeze(JSON.parse(this.text("film_state", rev)));
        if (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(rev, state);
      }
      return state;
    }

    /** Runs the app's handler. What it writes belongs to the newest revision. */
    handle(event) {
      const state = this.state(this.head - 1);
      let open = true;
      this.app.on(event, state, (key, value) => {
        if (!open) throw new Error(`set("${key}") was called after on() returned`);
        this.write(key, value);
      });
      open = false;
      this.cache.delete(this.head);
    }

    /** Runs whatever part of the story hasn't run yet, finding each target in `root`. */
    build(root) {
      this.cache.clear();
      this.epoch += 1;
      for (;;) {
        const ask = this.wasm.film_ask(this.id);
        if (ask === 0) return;
        const text = this.lastText();
        if (ask === 3) throw new Error(`This story can't run: ${text}.`);
        const { id, kind, value } = JSON.parse(text);
        const rev = this.head - 1;
        if (ask === 2) {
          this.draw(root, rev);
          const spot = aim(root, id);
          if (!this.wasm.film_locate(this.id, spot !== null, spot?.x ?? 0, spot?.y ?? 0)) {
            this.cache.clear();
            this.epoch += 1;
            continue;
          }
        }
        if (kind !== "focus") this.handle({ type: kind, id, value });
        this.wasm.film_done(this.id);
      }
    }

    draw(root, rev) {
      const version = `${this.epoch}:${rev}`;
      if (root.dataset.version === version) return;
      root.dataset.version = version;
      this.app.render(root, this.state(rev));
      for (const element of root.querySelectorAll("[data-focus]")) element.removeAttribute("data-focus");
      find(root, this.text("film_focus", rev))?.setAttribute("data-focus", "");
    }

    readPose() {
      const [x, y, press, ringX, ringY, ringRadius, ringAlpha, rev, fromRev, blend, caption, captionAlpha, detour] =
        new Float32Array(this.wasm.memory.buffer, this.poseAt, 13);
      return { x, y, press, ringX, ringY, ringRadius, ringAlpha, rev, fromRev, blend, caption, captionAlpha, detour: detour === 1 };
    }

    pose(t) {
      this.wasm.film_pose(this.id, t, this.poseAt, 14);
      return this.readPose();
    }

    standing() { return JSON.parse(this.text("film_standing")); }
  }

  const find = (root, id) => (id ? root.querySelector(`[data-id="${CSS.escape(id)}"]`) : null);

  /** Where a person would click: the middle of a small target, the near end of a wide one. */
  function aim(root, id) {
    const element = find(root, id);
    if (!element) return null;
    const outer = root.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const scale = outer.width / root.offsetWidth || 1;
    const spot = {
      x: (box.left - outer.left) / scale + Math.min(box.width / scale / 2, 180),
      y: (box.top - outer.top) / scale + box.height / scale / 2,
    };
    return spot.x < 0 || spot.y < 0 || spot.x > root.offsetWidth || spot.y > root.offsetHeight ? null : spot;
  }

  // ── Keeping the page in step with its HTML ─────────────────────────────────────────────────

  /** Makes `root` match `html`, keeping the elements that stay, and with them focus and caret. */
  function morph(root, html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    morphChildren(root, template.content);
  }

  const keyOf = (node) => node.nodeType === 1 ? node.dataset.key ?? node.dataset.id : undefined;

  const matches = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b);

  function morphChildren(from, to) {
    let next = from.firstChild;
    for (const wanted of [...to.childNodes]) {
      let found = next;
      while (found && !matches(found, wanted)) found = found.nextSibling;
      if (!found) {
        from.insertBefore(wanted, next);
        if (wanted.nodeType === 1) for (const field of [wanted, ...wanted.querySelectorAll("select")]) syncValue(field);
        continue;
      }
      if (found !== next) from.insertBefore(found, next);
      else next = found.nextSibling;
      if (found.nodeType === 1) morphElement(found, wanted);
      else if (found.nodeValue !== wanted.nodeValue) found.nodeValue = wanted.nodeValue;
    }
    while (next) {
      const gone = next;
      next = next.nextSibling;
      gone.remove();
    }
  }

  function morphElement(from, to) {
    for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
    for (const { name, value } of to.attributes) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
    morphChildren(from, to);
    syncValue(from);
  }

  /** A field shows its `value` attribute, `<select value>` included. */
  function syncValue(field) {
    if (!field.matches("input, textarea, select")) return;
    const value = field.getAttribute("value");
    if (field.type === "checkbox" || field.type === "radio") field.checked = field.hasAttribute("checked");
    else if (value !== null && field.value !== value) field.value = value;
  }

  // ── The page ───────────────────────────────────────────────────────────────────────────────

  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style></style>
    <div class="stage" part="stage"><div class="film">
      <div class="window"><slot name="app"></slot><slot name="ghost"></slot></div>
      <div class="caption"></div>
      <div class="ring"></div>
      <svg class="cursor" viewBox="0 0 40 48"><path class="body" d="M4 4v31.5l8.2-7.6 5.6 13 6.4-2.8-5.6-12.7H30L4 4Z" stroke-width="2.6" stroke-linejoin="round"/></svg>
    </div></div>
    <div class="controls" role="group" aria-label="Film">
      <div class="line" role="slider" tabindex="0" aria-label="Position in the film" aria-valuemin="0"><svg aria-hidden="true"></svg></div>
      <div class="row">
        <button class="play" aria-label="Play"><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg></button>
        <span class="time"></span>
        <span class="note"></span>
        <button class="undo" hidden>Undo</button>
        <button class="save" hidden>Save take</button>
        <button class="reset" hidden>Reset</button>
        <button class="main take">Take over</button>
      </div>
    </div>
    <div class="live" role="status" aria-live="polite"></div>`;
  shadow.querySelector("style").textContent = project.css;
  const $ = (selector) => shadow.querySelector(selector);
  const ui = {
    stage: $(".stage"), film: $(".film"), window: $(".window"), caption: $(".caption"), ring: $(".ring"), cursor: $(".cursor"),
    play: $(".play"), playIcon: $(".play path"), time: $(".time"), line: $(".line"), svg: $(".line svg"), note: $(".note"),
    undo: $(".undo"), save: $(".save"), reset: $(".reset"), take: $(".take"), live: $(".live"),
  };
  const PLAY = "M7 4.5v15l12-7.5z";
  const PAUSE = "M6.5 5h4v14h-4zM13.5 5h4v14h-4z";

  /** A film frame: the app with room around it for captions, 16 by 9 for a 16 by 10 app. Its sides
      and the caption's edge are multiples of 4, so they are still even in a movie at half size. */
  function frameOf({ width, height }) {
    const round = (n) => 4 * Math.round(n / 4);
    const filmHeight = round(height * 1.2);
    const filmWidth = Math.max(round((filmHeight * 16) / 9), round(width * 1.08));
    return { width: filmWidth, height: filmHeight, x: Math.round((filmWidth - width) / 2), y: round(height * 1.05) - height };
  }

  /** Colours, sizes and captions: what the story fixes for as long as the page is open. */
  function dress(about, frame) {
    for (const name of ["backdrop", "ink", "accent"]) host.style.setProperty(`--${name}`, about[name]);
    document.documentElement.style.background = about.backdrop;
    Object.assign(ui.film.style, { width: `${frame.width}px`, height: `${frame.height}px` });
    Object.assign(ui.window.style, { left: `${frame.x}px`, top: `${frame.y}px`, width: `${about.width}px`, height: `${about.height}px` });
    ui.caption.style.height = `${frame.height - frame.y - about.height}px`;
  }

  class Player {
    constructor(film) {
      this.film = film;
      this.about = JSON.parse(film.text("film_about"));
      this.frame = frameOf(this.about);
      this.storageKey = `continuum:${project.id}`;
      this.mode = "paused";
      this.t = 0;
      this.calm = matchMedia("(prefers-reduced-motion: reduce)");
      this.pointer = [];

      dress(this.about, this.frame);
    }

    // ── Drawing ────────────────────────────────────────────────────────────────────────────

    draw(pose) {
      const { film, frame } = this;
      film.draw(appRoot, pose.rev);
      const fading = pose.blend < 1;
      if (fading) film.draw(ghostRoot, pose.fromRev);
      ghostRoot.style.visibility = fading ? "visible" : "hidden";
      ghostRoot.style.opacity = 1 - pose.blend;

      ui.cursor.style.transform = `translate(${frame.x + pose.x}px, ${frame.y + pose.y}px) scale(${1 - 0.14 * pose.press})`;
      ui.ring.style.transform = `translate(${frame.x + pose.ringX}px, ${frame.y + pose.ringY}px) scale(${pose.ringRadius / 50})`;
      ui.ring.style.opacity = pose.ringAlpha;
      ui.film.classList.toggle("is-detour", pose.detour);

      const caption = pose.caption ? this.about.captions[pose.caption - 1].text : "";
      if (ui.caption.textContent !== caption) ui.caption.textContent = caption;
      ui.caption.style.opacity = pose.captionAlpha;
    }

    drawAt(t) {
      this.t = Math.min(Math.max(t, 0), this.about.durationMs);
      this.draw(this.film.pose(this.t));
      this.drawTime();
    }

    drawTime() {
      const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
      ui.time.textContent = `${clock(this.t)} / ${clock(this.about.durationMs)}`;
      ui.line.setAttribute("aria-valuenow", Math.round(this.t / 1000));
      ui.line.setAttribute("aria-valuemax", Math.round(this.about.durationMs / 1000));
      ui.line.setAttribute("aria-valuetext", `${clock(this.t)} of ${clock(this.about.durationMs)}`);
      const x = this.xOf(this.t);
      ui.svg.querySelector(".played")?.setAttribute("d", `M0 32H${x}`);
      const live = this.mode === "live";
      ui.svg.querySelector(".head")?.setAttribute("transform", live ? `translate(${x + BRANCH / 2} ${32 - RISE})` : `translate(${x} 32)`);
      const branch = ui.svg.querySelector(".branch");
      branch?.setAttribute("d", live ? detourPath(x, false) : "");
    }

    xOf(t) { return (t / this.about.durationMs) * this.lineWidth; }

    /** The timeline: the story's line, its actions, and a branch wherever someone left it. */
    drawLine() {
      this.lineWidth = ui.line.clientWidth;
      const { about, standing } = this;
      ui.svg.innerHTML = `<path class="track" d="M0 32H${this.lineWidth}"/><path class="played"/>
        ${standing.at.map((t) => `<path class="detour" d="${detourPath(this.xOf(t), true)}"/>`).join("")}
        <path class="detour branch"/>
        ${about.marks.map((t) => `<circle class="mark" cx="${this.xOf(t)}" cy="32" r="5"/>`).join("")}
        <circle class="head" r="8"/>`;
      this.drawTime();
    }

    layout() {
      const { width, height } = ui.stage.getBoundingClientRect();
      ui.film.style.setProperty("--scale", Math.min(width / this.frame.width, height / this.frame.height));
      this.drawLine();
    }

    /** The buttons and the line beside them, for the current mode. */
    drawControls() {
      const { mode, standing } = this;
      const live = mode === "live";
      const recording = project.mode === "record" && live;
      host.dataset.mode = mode;
      ui.playIcon.setAttribute("d", mode === "playing" || mode === "gliding" ? PAUSE : PLAY);
      ui.play.setAttribute("aria-label", mode === "playing" || mode === "gliding" ? "Pause" : live ? "Rejoin and play" : "Play");
      ui.take.textContent = recording ? "Finish" : live ? "Rejoin the film" : "Take over";
      ui.play.disabled = recording;
      const held = standing.held.length;
      ui.note.textContent = recording ? "Recording. Use the app, then finish."
        : live ? (standing.kept ? "You're driving. The film will keep your changes." : "You're driving. Try anything.")
        : held ? `Your changes are in the film, except ${held === 1 ? "one" : held} it can't run with` : standing.kept ? "Your changes are in the film" : "";
      if (this.dropped && !live && !standing.at.length) {
        ui.note.replaceChildren("Your changes are gone. ", Object.assign(document.createElement("button"), {
          textContent: "Bring them back",
          onclick: () => this.restore(this.dropped),
        }));
      }
      ui.note.title = standing.held.length ? `Set aside: ${standing.held.join(", ")}` : "";
      const touched = standing.at.length > 0 || standing.steps > 0;
      ui.undo.hidden = !standing.steps;
      ui.save.hidden = recording || !(touched || this.recorded);
      ui.save.textContent = this.recorded ? "Save story" : "Save take";
      ui.reset.hidden = recording || !touched;
      this.drawLine();
    }

    say(text) { ui.live.textContent = text; }

    refresh() {
      this.standing = this.film.standing();
      this.drawControls();
    }

    // ── Playing ────────────────────────────────────────────────────────────────────────────

    setMode(mode) {
      this.mode = mode;
      this.drawControls();
    }

    play() {
      if (this.mode === "live") return this.rejoin(true);
      if (this.t >= this.about.durationMs) this.t = 0;
      this.setMode("playing");
      let last;
      const tick = (now) => {
        if (this.mode !== "playing") return;
        this.drawAt(this.t + (last === undefined ? 0 : now - last));
        last = now;
        if (this.t >= this.about.durationMs) this.pause();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    pause() { if (this.mode !== "live") this.setMode("paused"); }

    toggle() { this.mode === "playing" || this.mode === "gliding" ? this.pause() : this.play(); }

    seek(t) {
      if (this.mode === "live") this.rejoin(false);
      if (this.mode === "gliding") this.setMode("paused");
      this.drawAt(t);
    }

    // ── Taking over ────────────────────────────────────────────────────────────────────────

    takeOver() {
      if (this.mode === "live") return;
      this.film.wasm.film_take_over(this.film.id, this.t);
      this.since = performance.now();
      ghostRoot.style.visibility = "hidden";
      ui.caption.textContent = "";
      ui.ring.style.opacity = 0;
      this.setMode("live");
      this.say(`Film paused at ${Math.round(this.t / 1000)} seconds. The app is yours. Press Escape to rejoin.`);
    }

    /** Something the viewer did in the app. */
    act(type, id, value) {
      const { film } = this;
      film.pass([id, value], (...args) => film.wasm.film_act(film.id, performance.now() - this.since, type === "input", ...args));
      film.handle({ type, id, value });
      this.dropped = null;
      film.draw(appRoot, film.head);
      this.refresh();
      this.save();
    }

    undo() {
      if (!this.film.wasm.film_undo(this.film.id)) return;
      this.film.cache.clear();
      this.film.epoch += 1;
      this.film.draw(appRoot, this.film.head);
      this.refresh();
      this.save();
    }

    /** Hands the app back to the film. The viewer's changes stay. */
    rejoin(andPlay) {
      if (this.mode !== "live") return;
      const { film } = this;
      const left = film.state(film.head);
      film.wasm.film_rejoin(film.id);
      film.build(ghostRoot);
      document.activeElement?.closest?.("continuum-film") && document.activeElement.blur?.();
      this.standing = film.standing();
      this.save();
      this.mode = "paused";
      this.say(this.standing.kept ? "Back in the film, with your changes." : "Back in the film.");
      if (!andPlay || this.calm.matches) {
        this.drawAt(this.t);
        return andPlay ? this.play() : this.drawControls();
      }

      // The app fades from what the viewer had open to the story, while the cursor glides from
      // the viewer's hand to where the film left it.
      film.app.render(ghostRoot, left);
      ghostRoot.dataset.version = "";
      const hand = this.hand();
      film.wasm.film_glide(film.id, this.t, hand.x, hand.y, hand.vx, hand.vy);
      this.setMode("gliding");
      const start = performance.now();
      const tick = (now) => {
        if (this.mode !== "gliding") return;
        const since = Math.max(now - start, 0) / 1000;
        const over = film.wasm.film_glide_pose(film.id, since, film.poseAt, 14);
        const at = new Float32Array(film.wasm.memory.buffer, film.poseAt, 14)[13];
        this.t = Math.min(at, this.about.durationMs);
        const pose = film.readPose();
        this.draw(pose);
        if (pose.blend === 1 && since < 0.26) {
          ghostRoot.style.visibility = "visible";
          ghostRoot.style.opacity = 1 - since / 0.26;
        }
        this.drawTime();
        if (over) this.play();
        else requestAnimationFrame(tick);
      };
      tick(start);
    }

    /** Starts a recording: the app is the viewer's from the first moment. */
    record() {
      this.takeOver();
      this.say("Recording. Use the app, then press Finish.");
    }

    /** Makes a story of what was just done and plays it. */
    finish() {
      const story = this.film.text("film_recorded", performance.now() - this.since + 800);
      const film = new Film(this.film.wasm, this.film.app, JSON.parse(story), null, false);
      film.build(ghostRoot);
      this.film.wasm.film_close(this.film.id);
      Object.assign(this, { film, recorded: story, mode: "paused", standing: film.standing(), about: JSON.parse(film.text("film_about")) });
      project.mode = "play";
      this.seek(0);
      this.play();
    }

    /** Drops every change, after which the film is the original, and offers to bring them back. */
    reset() {
      const { film } = this;
      const dropped = film.text("film_take");
      film.wasm.film_reset(film.id);
      film.build(ghostRoot);
      this.save();
      this.dropped = dropped;
      this.standing = film.standing();
      this.setMode("paused");
      this.drawAt(this.t);
      this.say("Your changes are gone. The film is the original again.");
    }

    restore(take) {
      const { film } = this;
      if (!film.pass([take], (...args) => film.wasm.film_restore(film.id, ...args))) return;
      film.build(ghostRoot);
      this.save();
      this.refresh();
      this.drawAt(this.t);
    }

    // ── Remembering ────────────────────────────────────────────────────────────────────────

    save() {
      if (project.mode === "record" || this.recorded) return;
      const take = this.film.text("film_take");
      try {
        if (JSON.parse(take).detours.length) localStorage.setItem(this.storageKey, take);
        else localStorage.removeItem(this.storageKey);
      } catch { /* Private windows can refuse storage. The film still works, until it's closed. */ }
    }

    saved() {
      try { return localStorage.getItem(this.storageKey); } catch { return null; }
    }

    // ── The pointer ────────────────────────────────────────────────────────────────────────

    /** Where the viewer's pointer is in the app, and how fast it is moving, in pixels a second. */
    hand() {
      const points = this.pointer.filter((p) => performance.now() - p.t < 90);
      const last = this.pointer.at(-1) ?? { x: innerWidth / 2, y: innerHeight, t: 0 };
      const box = ui.window.getBoundingClientRect();
      const scale = box.width / this.about.width;
      const first = points[0];
      const span = points.length > 1 ? (last.t - first.t) / 1000 : 0;
      return {
        x: (last.x - box.left) / scale,
        y: (last.y - box.top) / scale,
        vx: span ? (last.x - first.x) / span / scale : 0,
        vy: span ? (last.y - first.y) / span / scale : 0,
      };
    }

    listen() {
      addEventListener("resize", () => this.layout());
      addEventListener("pointermove", ({ clientX: x, clientY: y }) => {
        this.pointer.push({ x, y, t: performance.now() });
        if (this.pointer.length > 12) this.pointer.shift();
      });

      // Touching the app is taking over. The event goes on to whatever was touched.
      for (const type of ["pointerdown", "focusin"]) appRoot.addEventListener(type, () => this.takeOver(), true);
      appRoot.addEventListener("submit", (event) => event.preventDefault());
      appRoot.addEventListener("click", (event) => {
        const element = event.target.closest?.("[data-id]");
        if (!element || element.matches("input, textarea, select")) return;
        this.takeOver();
        this.act("click", element.dataset.id, "");
      });
      appRoot.addEventListener("input", ({ target }) => {
        const id = target.closest("[data-id]")?.dataset.id;
        if (!id) return;
        this.takeOver();
        this.act("input", id, target.type === "checkbox" ? String(target.checked) : target.value);
      });

      ui.play.onclick = () => this.toggle();
      ui.take.onclick = () => {
        if (this.mode !== "live") return this.takeOver();
        return project.mode === "record" ? this.finish() : this.rejoin(true);
      };
      ui.undo.onclick = () => this.undo();
      ui.reset.onclick = () => this.reset();
      ui.save.onclick = () => {
        if (this.recorded) download("story.json", JSON.stringify(JSON.parse(this.recorded), null, 2));
        else download("take.json", this.film.text("film_take"));
      };

      const scrub = (event) => {
        const box = ui.line.getBoundingClientRect();
        this.seek(((event.clientX - box.left) / box.width) * this.about.durationMs);
      };
      ui.line.addEventListener("pointerdown", (event) => {
        const wasPlaying = this.mode === "playing";
        this.pause();
        ui.line.setPointerCapture(event.pointerId);
        scrub(event);
        ui.line.onpointermove = scrub;
        ui.line.onpointerup = ui.line.onpointercancel = () => {
          ui.line.onpointermove = ui.line.onpointerup = ui.line.onpointercancel = null;
          if (wasPlaying) this.play();
        };
      });

      addEventListener("keydown", (event) => this.key(event));
    }

    key(event) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (this.mode === "live") {
        // The keyboard belongs to the app, except for the way out.
        if (event.key === "Escape") ui.take.click();
        return;
      }
      const onButton = shadow.activeElement?.matches("button");
      if (onButton && (event.key === " " || event.key === "Enter")) return;
      const jump = event.shiftKey ? 5000 : 1000;
      const actions = {
        " ": () => this.toggle(),
        k: () => this.toggle(),
        ArrowLeft: () => this.seek(this.t - jump),
        ArrowRight: () => this.seek(this.t + jump),
        ",": () => { this.pause(); this.seek(this.t - 1000 / 60); },
        ".": () => { this.pause(); this.seek(this.t + 1000 / 60); },
        Home: () => this.seek(0),
        End: () => this.seek(this.about.durationMs),
        t: () => this.takeOver(),
        f: () => (document.fullscreenElement ? document.exitFullscreen() : host.requestFullscreen?.()),
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    }

    start() {
      this.listen();
      this.refresh();
      this.layout();
      this.drawAt(0);
      if (project.mode === "record") this.record();
      else if (!this.calm.matches && !document.hidden) this.play();
    }
  }

  // ── The movie ──────────────────────────────────────────────────────────────────────────────

  /** What `continuum film` asks of the page. It draws still pictures; the command does the rest. */
  class Movie {
    constructor(film) {
      this.film = film;
      this.about = JSON.parse(film.text("film_about"));
      this.frame = frameOf(this.about);
      host.dataset.movie = "";
      dress(this.about, this.frame);
      ui.film.style.setProperty("--scale", 1);
      ghostRoot.style.visibility = "hidden";
    }

    /** The film's size and length, and where the app and the captions are in it. */
    describe() {
      const { frame, about } = this;
      const captionY = frame.y + about.height;
      const context = new OffscreenCanvas(1, 1).getContext("2d");
      const rgb = (colour) => {
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        return { r, g, b };
      };
      const style = getComputedStyle(host);
      return JSON.stringify({
        width: frame.width,
        height: frame.height,
        durationMs: about.durationMs,
        captions: about.captions.length,
        ink: rgb(style.getPropertyValue("--ink")),
        accent: rgb(style.getPropertyValue("--accent")),
        viewer: rgb(style.getPropertyValue("--viewer")),
        app: { x: frame.x, y: frame.y, w: about.width, h: about.height },
        captionY,
      });
    }

    /** The pose of every frame, 14 numbers each, as base64. */
    poses(fps, count) {
      const all = new Float32Array(count * 14);
      for (let i = 0; i < count; i++) {
        this.film.wasm.film_pose(this.film.id, (i * 1000) / fps, this.film.poseAt, 14);
        all.set(new Float32Array(this.film.wasm.memory.buffer, this.film.poseAt, 14), i * 14);
      }
      return new Uint8Array(all.buffer).toBase64?.() ?? btoa(Array.from(new Uint8Array(all.buffer), (b) => String.fromCharCode(b)).join(""));
    }

    /** The app at `rev` with nothing on top of it. */
    plate(rev, detour) {
      this.film.draw(appRoot, rev);
      ui.film.classList.toggle("is-detour", detour);
      this.caption(-1);
      this.only(ui.window);
      for (const animation of appRoot.getAnimations({ subtree: true })) {
        if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
        else animation.cancel();
      }
    }

    caption(index) { ui.caption.textContent = this.about.captions[index]?.text ?? ""; }

    /** Just the cursor, `scale` times its size, on nothing. */
    cursor(scale, detour) {
      ui.film.classList.toggle("is-detour", detour);
      this.only(ui.cursor);
      Object.assign(ui.cursor.style, { margin: 0, transformOrigin: "0 0", transform: `scale(${scale})` });
    }

    only(shown) {
      for (const part of [ui.window, appRoot, ui.cursor, ui.ring]) part.style.visibility = part === shown ? "visible" : "hidden";
      if (shown === ui.window) appRoot.style.visibility = "visible";
      host.style.background = document.documentElement.style.background = shown === ui.window ? this.about.backdrop : "transparent";
    }

    /** The whole frame at `t`, drawn by the browser. The tests hold the command's frames to it. */
    whole(t) {
      this.only(ui.window);
      Object.assign(ui.cursor.style, { visibility: "visible", margin: "", transformOrigin: "" });
      ui.ring.style.visibility = "visible";
      Player.prototype.draw.call(this, this.film.pose(t));
    }
  }

  const BRANCH = 44;
  const RISE = 18;

  /** A line that leaves the story at `x` and, once the viewer has rejoined, comes back to it. */
  function detourPath(x, closed) {
    const top = 32 - RISE;
    const leave = `M${x} 32C${x + 9} 32 ${x + 7} ${top} ${x + 16} ${top}H${x + BRANCH - 16}`;
    return closed ? `${leave}C${x + BRANCH - 7} ${top} ${x + BRANCH - 9} 32 ${x + BRANCH} 32` : leave;
  }

  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Starting ───────────────────────────────────────────────────────────────────────────────

  async function main() {
    const [wasm, app] = await Promise.all([loadWasm(project.wasm), appReady, document.fonts?.ready]);
    const movie = project.mode === "movie";
    const film = new Film(wasm, app, project.story, project.take, movie);
    const player = movie ? new Movie(film) : new Player(film);
    window.continuumPlayer = player;
    await Promise.all([...document.fonts].map((font) => font.load().catch(() => {})));
    film.build(ghostRoot);
    if (movie) return player.describe();
    player.standing = film.standing();
    const saved = project.mode === "play" && !project.take && player.saved();
    if (saved) {
      film.pass([saved], (...args) => wasm.film_restore(film.id, ...args));
      film.build(ghostRoot);
    }
    player.start();
  }

  window.continuumReady = main();
  window.continuumReady.catch((error) => {
    const problem = Object.assign(document.createElement("div"), { className: "problem", textContent: error.message });
    problem.setAttribute("role", "alert");
    shadow.append(problem);
    host.dataset.failed = error.message;
    console.error(error);
  });
})();
