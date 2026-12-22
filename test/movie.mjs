// Draws a movie the slow way, with one screenshot per frame, to hold `continuum film` to.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const continuum = join(root, "dist/continuum");

/** Opens a story's page as a movie: `frame(t)` answers a PNG of the film at `t` ms. */
export async function openMovie(browser, story, take) {
  const file = join(mkdtempSync(join(tmpdir(), "continuum-movie-")), "movie.html");
  execFileSync(continuum, ["build", story, "-o", file, ...(take ? ["--take", take] : [])]);
  writeFileSync(file, readFileSync(file, "utf8").replace('"mode":"play"', '"mode":"movie"'));
  const page = await browser.open(pathToFileURL(file).href, { width: 1920, height: 1080 });
  const { width, height, durationMs } = JSON.parse(await page.eval("continuumPlayer.describe()"));
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  return {
    page, width, height, durationMs,
    async frame(t) {
      await page.eval(`continuumPlayer.whole(${t})`);
      const { data } = await page.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
      return Buffer.from(data, "base64");
    },
  };
}

/** The brightness of every pixel, as video stores it. */
export function luma(input, options = {}) {
  const from = Buffer.isBuffer(input) ? ["-i", "pipe:0"] : ["-i", input];
  const convert = Buffer.isBuffer(input) ? "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p," : "";
  return execFileSync("ffmpeg", ["-v", "error", ...from, "-vf", `${convert}extractplanes=y`, "-f", "rawvideo", "-"],
    { input: Buffer.isBuffer(input) ? input : undefined, maxBuffer: 2 ** 31, ...options });
}
