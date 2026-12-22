// Measures what Continuum is meant to be fast at. Run it on a quiet machine: node bench/speed.mjs [rounds]
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "../test/browser.mjs";
import { continuum, openMovie, root } from "../test/movie.mjs";

const rounds = Number(process.argv[2] ?? 3);
const out = mkdtempSync(join(tmpdir(), "continuum-bench-"));
const story = join(root, "examples/tracker/story.json");
const FPS = 60;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const clock = async (work) => {
  const start = performance.now();
  await work();
  return (performance.now() - start) / 1000;
};

/** The way most page-to-video tools work: draw each frame, take its picture, encode it. */
async function screenshots(file) {
  const browser = await launch();
  const movie = await openMovie(browser, story);
  const ffmpeg = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "png", "-r", FPS, "-i", "pipe:0", "-vf", "scale=out_color_matrix=bt709:out_range=tv",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-pix_fmt", "yuv420p", file], { stdio: ["pipe", "inherit", "inherit"] });
  const frames = (movie.durationMs * FPS) / 1000;
  for (let i = 0; i < frames; i++) {
    if (!ffmpeg.stdin.write(await movie.frame((i * 1000) / FPS))) await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
  }
  ffmpeg.stdin.end();
  await new Promise((resolve) => ffmpeg.on("close", resolve));
  await browser.close();
}

const film = [];
const slow = [];
for (let i = 0; i < rounds; i++) {
  film.push(await clock(() => execFileSync(continuum, ["film", story, "-o", join(out, "film.mp4")])));
  slow.push(await clock(() => screenshots(join(out, "slow.mp4"))));
}

const html = join(out, "film.html");
const build = [];
for (let i = 0; i < 9; i++) build.push(await clock(() => execFileSync(continuum, ["build", story, "-o", html])));

const browser = await launch();
const page = await browser.open(`file://${html}`, { width: 1920, height: 1080 });
const inPage = JSON.parse(await page.eval(`(async () => {
  const player = continuumPlayer, { film } = player;
  player.pause();
  const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const worst = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.99)];
  const time = (count, work) => Array.from({ length: count }, (_, i) => { const start = performance.now(); work(i); return performance.now() - start; });

  const start = performance.now();
  for (let i = 0; i < 100000; i++) film.pose((i * 7919) % 11000);
  const pose = (performance.now() - start) / 100000 * 1000;

  const seeks = time(500, (i) => { player.seek((i * 7919) % 11000); document.body.offsetHeight; });
  const seek = [median([...seeks]), worst([...seeks])];

  const rejoins = [];
  for (let i = 0; i < 50; i++) {
    player.seek(5000);
    player.takeOver();
    for (let k = 0; k < 100; k++) player.act("input", "title", "Offline sync " + k);
    rejoins.push(...time(1, () => player.rejoin(false)));
    player.reset();
  }
  return JSON.stringify({ pose, seek, rejoin: median(rejoins) });
})()`));
await browser.close();

const round = (n, digits = 2) => n.toFixed(digits);
const model = cpus()[0].model.trim();
console.log(`${model}, ${cpus().length} threads, load ${round(loadavg()[0], 1)}, median of ${rounds}\n`);
console.log(`| | |
|---|---|
| Film 11 s at 1920x1080, 60 fps | ${round(median(film), 1)} s |
| The same film, one screenshot per frame | ${round(median(slow), 1)} s |
| Speedup | ${round(median(slow) / median(film), 1)}x |
| Build the interactive page | ${round(median(build) * 1000, 0)} ms |
| Interactive page, everything included | ${round(statSync(html).size / 1024, 0)} KB |
| Work out where everything is at one moment | ${round(inPage.pose, 1)} µs |
| Seek anywhere, layout included | ${round(inPage.seek[0])} ms, 99th percentile ${round(inPage.seek[1])} ms |
| Rejoin after 100 changes | ${round(inPage.rejoin, 1)} ms |`);
rmSync(out, { recursive: true, force: true });
