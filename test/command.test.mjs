// The `continuum` command, run the way its README says.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { launch } from "./browser.mjs";
import { continuum, luma, openMovie, root } from "./movie.mjs";

const out = mkdtempSync(join(tmpdir(), "continuum-command-"));
const mine = join(out, "mine");
const story = join(mine, "story.json");
let browser;

before(async () => {
  browser = await launch();
  execFileSync(continuum, ["new", mine]);
});
after(async () => {
  await browser?.close();
  rmSync(out, { recursive: true, force: true });
});

const run = (...args) => {
  const { status, stdout, stderr } = spawnSync(continuum, args, { encoding: "utf8" });
  return { status, stdout, stderr };
};
const probe = (file) => execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height,nb_frames", "-of", "csv=p=0", file], { encoding: "utf8" }).trim();

test("a new film checks, builds and films as it is", () => {
  assert.match(run("check", story).stdout, /3 steps run, 9\.0 s/);
  assert.equal(run("build", story).status, 0);
  assert.match(readFileSync(join(mine, "story.html"), "utf8"), /Three things for today/);
  assert.equal(run("film", story, "--fps", "10", "--scale", "0.5").status, 0);
  assert.equal(probe(join(mine, "story.mp4")), "640,360,90");
  const again = run("new", mine);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /story\.json is already there/);
});

test("a story that doesn't fit its app says where", () => {
  const broken = JSON.parse(readFileSync(story, "utf8"));
  broken.steps[1].click = "nope";
  writeFileSync(join(mine, "broken.json"), JSON.stringify(broken));
  for (const verb of ["check", "film"]) {
    const { status, stderr } = run(verb, join(mine, "broken.json"));
    assert.equal(status, 1);
    assert.equal(stderr, `continuum: This story can't run: nothing on screen has data-id="nope" at 3300 ms.\n`);
  }
});

test("a stylesheet that needs the network is refused", () => {
  writeFileSync(join(mine, "far.css"), "body { background: url(https://example.com/a.png) }");
  writeFileSync(join(mine, "far.json"), JSON.stringify({ ...JSON.parse(readFileSync(story, "utf8")), style: "far.css" }));
  assert.match(run("build", join(mine, "far.json")).stderr, /is on the network/);
});

test("a story can hold text that looks like HTML", async () => {
  const title = "</script><script>window.leak = 1</script>";
  writeFileSync(join(mine, "odd.json"), JSON.stringify({ ...JSON.parse(readFileSync(story, "utf8")), title }));
  assert.equal(run("build", join(mine, "odd.json")).status, 0);
  const page = await browser.open(`file://${join(mine, "odd.html")}`);
  assert.equal(await page.eval("document.title"), title);
  assert.equal(await page.eval("window.leak"), undefined);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test("a capture from another tool gives the same film as the story", () => {
  const steps = (file) => run("check", join(root, "examples/tracker", file)).stdout.split("\n").slice(0, 4);
  assert.equal(steps("story.json").length, 4);
  assert.deepEqual(steps("capture.json"), steps("story.json"));
});

test("the movie shows what the browser would have", async () => {
  const tracker = join(root, "examples/tracker/story.json");
  const file = join(out, "frames.y4m");
  assert.equal(run("film", tracker, "--fps", "4", "-o", file).status, 0);
  const film = luma(file);
  const movie = await openMovie(browser, tracker);
  const size = movie.width * movie.height;
  assert.equal(film.length / size, 44);
  let worst = 0;
  for (let i = 0; i < 44; i++) {
    const real = luma(await movie.frame(i * 250));
    let far = 0;
    for (let k = 0; k < size; k++) if (Math.abs(real[k] - film[i * size + k]) > 12) far++;
    worst = Math.max(worst, far);
  }
  await movie.page.close();
  // Only the cursor's soft edge may differ. A cursor in the wrong place is hundreds of pixels.
  assert.ok(worst < 120, `${worst} of ${size} pixels differ in the worst frame`);
});

test("an app's own animations are over when the movie shows it", () => {
  const folder = join(out, "slow");
  run("new", folder);
  const film = () => {
    assert.equal(run("film", join(folder, "story.json"), "--fps", "2", "--scale", "0.5", "-o", join(folder, "film.y4m")).status, 0);
    return readFileSync(join(folder, "film.y4m"));
  };
  const style = readFileSync(join(folder, "app.css"), "utf8");
  const pressed = `${style}\n[aria-pressed="true"] { background: #000; }`;
  writeFileSync(join(folder, "app.css"), pressed);
  const plain = film();
  writeFileSync(join(folder, "app.css"), `${pressed}\nmain button { transition: background 5s; }`);
  const settled = film();
  assert.equal(settled.length, plain.length);
  assert.ok(settled.every((byte, i) => Math.abs(byte - plain[i]) <= 12));
});

test("a movie shows a viewer's detour and what came of it", () => {
  const file = join(out, "take.mp4");
  const { stdout } = run("film", join(root, "examples/tracker/story.json"), "--take", join(root, "examples/tracker/viewer.json"), "--fps", "10", "--scale", "0.5", "-o", file);
  assert.match(stdout, /18\.3 s at 960x540/);
  assert.equal(probe(file), "960,540,183");
});
