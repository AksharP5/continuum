// Drives a real Chromium over the DevTools protocol, with real pointer and keyboard events.
// Needs only Node 22 or newer and Chromium.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROMIUM = process.env.CONTINUUM_CHROMIUM ?? "chromium";

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), "continuum-test-"));
  const child = spawn(CHROMIUM, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--mute-audio",
    "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const endpoint = await new Promise((resolve, reject) => {
    let log = "";
    child.stderr.on("data", (chunk) => {
      log += chunk;
      const found = log.match(/ws:\/\/\S+/);
      if (found) resolve(found[0]);
    });
    child.on("exit", () => reject(new Error(`Chromium didn't start:\n${log}`)));
  });
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));

  let next = 0;
  const waiting = new Map();
  const listeners = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject, method } = waiting.get(message.id);
      waiting.delete(message.id);
      message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result);
    } else for (const listen of listeners) listen(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++next, { resolve, reject, method });
    socket.send(JSON.stringify({ id: next, method, params, sessionId }));
  });

  /** Opens a page and waits for its film. */
  async function open(url, { width = 1280, height = 800, reducedMotion = false } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page((method, params) => send(method, params, sessionId));
    listeners.push((message) => {
      if (message.sessionId !== sessionId) return;
      if (message.method === "Runtime.exceptionThrown") page.errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") page.errors.push(message.params.args.map((a) => a.description ?? a.value).join(" "));
      if (message.method === "Network.requestWillBeSent") page.requests.push(message.params.request.url);
    });
    await Promise.all([page.send("Page.enable"), page.send("Runtime.enable"), page.send("Network.enable")]);
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }] });
    await page.send("Page.navigate", { url });
    await page.ready();
    return page;
  }

  async function close() {
    await send("Browser.close").catch(() => {});
    await new Promise((resolve) => (child.exitCode === null ? child.on("exit", resolve) : resolve()));
    rmSync(profile, { recursive: true, force: true });
  }

  return { open, close };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Page {
  errors = [];
  requests = [];
  mouse = { x: 0, y: 0 };

  constructor(send) { this.send = send; }

  /** Waits until the film can play, or fails with its reason. */
  async ready() {
    await this.until("!!window.continuumReady");
    return this.eval("continuumReady.then(() => {})");
  }

  async reload() {
    await this.send("Page.reload");
    await sleep(50);
    await this.ready();
  }

  close() { return this.send("Page.close"); }

  async eval(expression) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  async until(expression, ms = 8000) {
    const end = Date.now() + ms;
    while (!(await this.eval(expression))) {
      if (Date.now() > end) throw new Error(`Timed out waiting for ${expression}`);
      await sleep(15);
    }
  }

  /** The middle of an element in the app (`data-id`) or, with a leading dot, of the player's own. */
  async spot(target) {
    const spot = await this.eval(`(() => {
      const root = document.querySelector("continuum-film");
      const element = ${JSON.stringify(target)}.startsWith(".") ? root.shadowRoot.querySelector(${JSON.stringify(target)})
        : root.querySelector('[slot="app"] [data-id="${target}"]');
      const box = element?.getBoundingClientRect();
      return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    if (!spot) throw new Error(`${target} isn't on the page`);
    return spot;
  }

  async move(x, y, steps = 6) {
    const from = this.mouse;
    for (let i = 1; i <= steps; i++) {
      const at = { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps };
      await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
      this.mouse = at;
    }
  }

  async click(target) {
    const { x, y } = typeof target === "string" ? await this.spot(target) : target;
    await this.move(x, y);
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }

  async press(key, modifiers = 0) {
    const text = key.length === 1 ? key : key === "Enter" ? "\r" : undefined;
    const code = { Enter: 13, Escape: 27, Tab: 9, " ": 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, Backspace: 8 }[key] ?? (/^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0);
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", key, text, windowsVirtualKeyCode: code, modifiers });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, modifiers });
  }

  async type(text) { for (const letter of text) await this.press(letter); }

  /** Picks an option the way the keyboard does. */
  async choose(target, value) {
    await this.eval(`document.querySelector('continuum-film [slot="app"] [data-id="${target}"]').focus()`);
    for (const letter of value) await this.press(letter);
  }

  async shot() { return Buffer.from((await this.send("Page.captureScreenshot", { format: "png" })).data, "base64"); }
}
