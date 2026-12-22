// What a viewer can do, done with a real pointer and keyboard in a real browser.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./browser.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const continuum = join(root, "dist/continuum");
const story = join(root, "examples/tracker/story.json");
const out = mkdtempSync(join(tmpdir(), "continuum-player-"));
const film = pathToFileURL(join(out, "film.html")).href;
let browser;

before(async () => {
  execFileSync(continuum, ["build", story, "-o", join(out, "film.html")]);
  execFileSync(continuum, ["record", story, "-o", join(out, "record.html")]);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  rmSync(out, { recursive: true, force: true });
});

/** Opens the film as someone who has never seen it. */
async function watch(options) {
  const page = await browser.open(film, options);
  await page.eval("localStorage.clear()");
  await page.reload();
  return page;
}

async function finish(page) {
  assert.deepEqual(page.errors, []);
  await page.close();
}

const mode = (page) => page.eval("document.querySelector('continuum-film').dataset.mode");
const time = (page) => page.eval("continuumPlayer.t");
const app = (page) => page.eval(`document.querySelector('continuum-film [slot="app"]').innerText`);
const field = (page, id) => page.eval(`document.querySelector('continuum-film [slot="app"] [data-id="${id}"]')?.value`);
const note = (page) => page.eval("document.querySelector('continuum-film').shadowRoot.querySelector('.note').innerText");
const hold = (page, t) => page.eval(`continuumPlayer.pause(); continuumPlayer.seek(${t})`);
/** Everything the film shows: the app's page, the cursor, the caption. */
const picture = (page) => page.eval(`(() => {
  const film = document.querySelector("continuum-film");
  const part = (name) => film.shadowRoot.querySelector(name);
  return [film.querySelector('[slot="app"]').innerHTML, part(".cursor").style.transform, part(".ring").style.cssText,
    part(".caption").textContent, part(".caption").style.opacity];
})()`);

test("the film plays by itself, ends, and plays again", async () => {
  const page = await watch();
  assert.equal(await mode(page), "playing");
  await page.until("continuumPlayer.t > 300");
  await page.eval("continuumPlayer.seek(10800)");
  await page.until("document.querySelector('continuum-film').dataset.mode === 'paused'");
  assert.equal(await time(page), 11000);
  assert.match(await app(page), /Fixed/);
  await page.press(" ");
  await page.until("continuumPlayer.t > 100 && continuumPlayer.t < 2000");
  await finish(page);
});

test("a moment looks the same however you get to it", async () => {
  const page = await watch();
  await hold(page, 5950);
  const there = await picture(page);
  for (const from of [0, 11000, 3400, 5901]) {
    await hold(page, from);
    await page.eval("continuumPlayer.seek(5950)");
    assert.deepEqual(await picture(page), there);
  }
  await finish(page);
});

test("the keyboard drives the film, and the app when it is yours", async () => {
  const page = await watch();
  await page.press("k");
  assert.equal(await mode(page), "paused");
  await page.press("Home");
  await page.press("ArrowRight");
  assert.equal(await time(page), 1000);
  await page.press("End");
  assert.equal(await time(page), 11000);
  await page.press("Home");
  await page.press("t");
  assert.equal(await mode(page), "live");
  await page.click("search");
  await page.type("k t map");
  assert.equal(await field(page, "search"), "k t map");
  assert.equal(await mode(page), "live");
  await page.press("Escape");
  assert.equal(await mode(page), "gliding");
  await page.until("document.querySelector('continuum-film').dataset.mode === 'playing'");
  assert.equal(await field(page, "search"), "");
  await finish(page);
});

test("one click takes the film over, and what you do stays in the story", async () => {
  const page = await watch();
  await hold(page, 5000);
  await page.eval("continuumPlayer.play()");
  await page.click("title");
  assert.equal(await mode(page), "live");
  await page.press("End");
  await page.type(" for Android");
  await page.choose("priority", "Urgent");
  await page.click("draft");
  await page.type("Ship it in 2.4.");
  await page.press("Enter");
  assert.match(await app(page), /You Ship it in 2\.4\./);
  await page.click("back");
  await page.click("clear");

  await page.click(".take");
  await page.until("document.querySelector('continuum-film').dataset.mode === 'playing'");
  assert.equal(await field(page, "title"), "Offline sync for Android");
  assert.equal(await field(page, "status"), "Open");
  await hold(page, 7000);
  assert.equal(await field(page, "status"), "Fixed");
  assert.equal(await field(page, "priority"), "Urgent");
  await hold(page, 10900);
  assert.match(await app(page), /Offline sync for Android\s+Fixed/);
  assert.equal(await field(page, "search"), "Offline");
  await hold(page, 4000);
  assert.equal(await field(page, "title"), "Offline sync");
  await finish(page);
});

test("the cursor glides from your hand back to the story", async () => {
  const page = await watch();
  await hold(page, 5000);
  await page.click("priority");
  await page.press("Escape");
  const watching = page.eval(`new Promise((done) => {
    const film = document.querySelector("continuum-film"), cursor = film.shadowRoot.querySelector(".cursor"), path = [];
    const look = () => {
      if (film.dataset.mode === "gliding") {
        const { e, f } = new DOMMatrix(getComputedStyle(cursor).transform);
        path.push([performance.now(), e, f, continuumPlayer.t]);
      }
      film.dataset.mode === "playing" ? done(path) : requestAnimationFrame(look);
    };
    look();
  })`);
  const { x, y } = await page.spot(".take");
  await page.click({ x, y });
  const path = await watching;
  const film = await page.eval(`(() => {
    const box = document.querySelector("continuum-film").shadowRoot.querySelector(".film").getBoundingClientRect();
    return { x: box.x, y: box.y, scale: box.width / continuumPlayer.frame.width };
  })()`);
  assert.ok(path.length > 10, `${path.length} frames`);
  const [, startX, startY] = path[0];
  assert.ok(Math.hypot(startX - (x - film.x) / film.scale, startY - (y - film.y) / film.scale) < 60, "starts at the pointer");
  const speeds = path.slice(1).map((to, i) => Math.hypot(to[1] - path[i][1], to[2] - path[i][2]) / Math.max(to[0] - path[i][0], 8));
  assert.ok(Math.max(...speeds) < 12, `never jumps: ${Math.max(...speeds)} px/ms`);
  assert.equal(path[3][3], 5000, "the film waits for the cursor");
  await finish(page);
});

test("undo takes back a click or a run of typing", async () => {
  const page = await watch();
  await hold(page, 5000);
  await page.choose("priority", "Low");
  await page.click("draft");
  await page.type("Never mind");
  await page.click(".undo");
  assert.equal(await field(page, "draft"), "");
  assert.equal(await field(page, "priority"), "Low");
  await page.click(".undo");
  assert.equal(await field(page, "priority"), "High");
  assert.equal(await page.eval("document.querySelector('continuum-film').shadowRoot.querySelector('.undo').hidden"), true);
  await finish(page);
});

test("your changes are there after a reload, and reset gives them back if you ask", async () => {
  const page = await watch();
  await hold(page, 5000);
  await page.choose("priority", "Urgent");
  await page.reload();
  await hold(page, 7000);
  assert.equal(await field(page, "priority"), "Urgent");

  await page.click(".reset");
  await hold(page, 7000);
  assert.equal(await field(page, "priority"), "High");
  await page.click(".note button");
  await hold(page, 7000);
  assert.equal(await field(page, "priority"), "Urgent");
  await page.click(".reset");
  await page.reload();
  await hold(page, 7000);
  assert.equal(await field(page, "priority"), "High");
  await finish(page);
});

test("a change the story can't live with is set aside, not lost", async () => {
  const page = await watch();
  await hold(page, 2900);
  await page.click("issue");
  await page.choose("priority", "Urgent");
  await page.click("archive");
  await page.click("issue:FN-34");
  await page.choose("priority", "Low");
  await page.click(".take");
  await page.until("document.querySelector('continuum-film').dataset.mode === 'playing'");
  assert.match(await note(page), /except one it can't run with/);
  await hold(page, 10900);
  assert.match(await app(page), /Offline sync\s+Fixed/);
  assert.equal(await page.eval("continuumPlayer.film.state(continuumPlayer.film.head)['issue/FN-34/priority']"), "Low");
  assert.match(await page.eval("continuumPlayer.film.text('film_take')"), /archive/);
  await finish(page);
});

test("the timeline can be dragged", async () => {
  const page = await watch();
  await hold(page, 0);
  const line = await page.eval(`(() => {
    const box = document.querySelector("continuum-film").shadowRoot.querySelector(".line").getBoundingClientRect();
    return { x: box.x, y: box.y + box.height / 2, w: box.width };
  })()`);
  await page.move(line.x + line.w * 0.1, line.y);
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...page.mouse, button: "left", clickCount: 1 });
  await page.move(line.x + line.w * 0.5, line.y);
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...page.mouse, button: "left", clickCount: 1 });
  assert.ok(Math.abs((await time(page)) - 5500) < 20);
  await finish(page);
});

test("it needs no network", async () => {
  const page = await watch();
  await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  page.requests.length = 0;
  await page.reload();
  await page.until("continuumPlayer.t > 200");
  await page.eval("continuumPlayer.seek(4000)");
  assert.deepEqual(page.requests.filter((url) => !/^(file|data):/.test(url)), []);
  assert.equal(await page.eval("[...document.fonts].every((font) => font.status === 'loaded')"), true);
  await finish(page);
});

test("with reduced motion nothing moves until you ask, and rejoining doesn't glide", async () => {
  const page = await watch({ reducedMotion: true });
  await sleep(100);
  assert.equal(await mode(page), "paused");
  assert.equal(await time(page), 0);
  await page.press("t");
  await page.click(".take");
  assert.equal(await mode(page), "playing");
  await finish(page);
});

test("the film fits a phone", async () => {
  const page = await watch({ width: 390, height: 700 });
  const outside = await page.eval(`[...document.querySelector("continuum-film").shadowRoot.querySelectorAll("button:not([hidden]), .film")]
    .filter((part) => { const box = part.getBoundingClientRect(); return box.left < -1 || box.right > innerWidth + 1 || box.bottom > innerHeight + 1; })
    .map((part) => part.className)`);
  assert.deepEqual(outside, []);
  await finish(page);
});

test("a recording plays back as a story", async () => {
  const page = await browser.open(pathToFileURL(join(out, "record.html")).href);
  assert.equal(await mode(page), "live");
  await sleep(300);
  await page.click("search");
  await page.type("voice");
  await sleep(200);
  await page.click("issue:FN-29");
  await sleep(200);
  await page.choose("status", "Blocked");
  await page.click(".take");
  assert.equal(await mode(page), "playing");
  const recorded = JSON.parse(await page.eval("continuumPlayer.recorded"));
  assert.deepEqual(recorded.steps.map(({ click, input, value }) => ({ click, input, value })), [
    { click: undefined, input: "search", value: "voice" },
    { click: "issue:FN-29", input: undefined, value: undefined },
    { click: undefined, input: "status", value: "Blocked" },
  ]);
  await page.eval("continuumPlayer.seek(1e9)");
  assert.equal(await field(page, "status"), "Blocked");
  await finish(page);
});
