<h1><img src="assets/icon.svg" alt="" width="36" align="center"> Continuum</h1>

Product films people can take over.

[![An 18 second film. A cursor opens an issue in a tracker, a viewer stops the film, renames the issue, makes it urgent and leaves a comment, and the story carries on with those changes in it.](demo/demo.gif)](demo/demo.mp4)

A Continuum film runs a real app. Anyone watching can stop it, click into the app and use it. When they let go, the cursor glides back to where the story was and the film goes on, with their changes in it.

The same story file makes two things:

- **An interactive page.** One HTML file, 219 KB for the tracker above with its app, font and engine. It works offline and asks the network for nothing.
- **A movie.** MP4, WebM or GIF. It can show what a viewer did in the page, as the one above does.

To try the first one, download [demo/demo.html](demo/demo.html) and open it. The movie is that page plus [one saved takeover](demo/take.json).

![The page while someone is using the app. The timeline has an orange branch where they left the story, and a button to rejoin the film.](demo/player.png)

## Make one

Continuum is written in [Blood](https://github.com/anomalyco/blood). To build it you need:

- Blood 0.0.19
- Clang 19 or newer with `wasm-ld`, which Linux distributions ship in their `lld` package. Blood itself takes Clang 16, but [not yet for WebAssembly](https://github.com/anomalyco/blood/issues/307)
- Chromium or Chrome, for `check` and `film`. On Ubuntu, use the packaged Chrome, because Ubuntu stops a downloaded Chromium from starting its sandbox
- ffmpeg, for `film`

```sh
git clone https://github.com/AksharP5/continuum
cd continuum
./build.sh
```

That makes one file, `dist/continuum`. Put it on your `PATH`, then:

```sh
continuum new hello              # a small app and a story about it
continuum check hello/story.json # run the story through the app
continuum build hello/story.json # hello/story.html, the page people take over
continuum film hello/story.json  # hello/story.mp4
```

A story says what the cursor does and when. Positions aren't in it, because Continuum finds each element in the running app.

```json
{
  "version": 1,
  "width": 960,
  "height": 600,
  "durationMs": 9000,
  "steps": [
    { "tMs": 1200, "input": "draft", "value": "Water the plants", "overMs": 1300 },
    { "tMs": 3300, "click": "add" }
  ],
  "captions": [{ "tMs": 400, "endMs": 3000, "text": "Write it down." }]
}
```

You don't have to write the steps. `continuum record hello/story.json` makes a page that turns what you do in the app into a story file.

To put a takeover in a movie, use the app in the page, press Save take, and pass the file along:

```sh
continuum film hello/story.json --take take.json
```

## The app

An app is a plain script that calls `continuum` once.

```js
continuum({
  initial: { "view/page": "list", "issue/21/status": "Open" },

  on({ type, id, value }, state, set) {
    if (id === "status") set("issue/21/status", value);
  },

  render(root, state) {
    continuum.morph(root, `<select data-id="status">…</select>`);
  },
});
```

The state is a flat object of strings. `on` gets every click and input on an element that has a `data-id`, whether the story or a viewer did it. Continuum remembers everything `on` writes, and that is how it can seek, branch and rejoin.

Keys that start with `view/` say what is on screen, such as the open page or a search. When a viewer rejoins, those go back to what the story needs. Everything else they changed stays.

[docs/app.md](docs/app.md) has the full contract. [docs/files.md](docs/files.md) describes the story, take and capture files.

## Watching

| Key | |
|---|---|
| <kbd>Space</kbd> or <kbd>K</kbd> | Play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | One second back or on, five with <kbd>Shift</kbd> |
| <kbd>,</kbd> <kbd>.</kbd> | One frame back or on |
| <kbd>Home</kbd> <kbd>End</kbd> | First or last frame |
| <kbd>T</kbd> | Take over |
| <kbd>Esc</kbd> | Rejoin the film |
| <kbd>F</kbd> | Full screen |

A click or a keystroke in the app takes over too. Changes survive a reload. Undo takes back one click or one run of typing. Reset gives back the original film, and "Bring them back" undoes the reset.

Sometimes a change breaks the rest of the story. Someone archives the issue the film is about to click, for example. Continuum finds the change responsible, leaves it out of the film, and says so. The change stays in the saved take.

For viewers who ask their system for reduced motion, the film doesn't start by itself and the cursor doesn't glide.

## Speed

Measured on an Intel Core i5-14400F with 16 threads, median of three rounds. Other work was running on the machine, with a load average between 12 and 18.

| | |
|---|---|
| Film 11 s at 1920x1080, 60 fps | 3.2 s |
| The same film, one screenshot per frame | 35.7 s |
| Speedup | 11.3x |
| Build the interactive page | 2 ms |
| Interactive page, everything included | 219 KB |
| Work out where everything is at one moment | 0.9 µs |
| Seek anywhere, layout included | 1.10 ms, 99th percentile 4.50 ms |
| Rejoin after 100 changes | 18.8 ms |

`node bench/speed.mjs` measures all of it again. The screenshot row is the usual way to film a web page. It uses the same page, the same Chromium and the same ffmpeg settings.

Continuum is faster because an app has only a few dozen different pictures in a film. Chromium draws each one once, and compiled Blood code paints the cursor, the fades and the captions over them for each frame. That means a story where the screen changes on every frame gains less.

## How it works

The part that decides what happens is one Blood package, [engine](engine). Compiled to WebAssembly, it runs in the page. The command films through the same module, so the two agree on every position and every fade.

Every value an app writes is kept with the number of the action that wrote it. A checkpoint is one of those numbers, and nothing is copied. To rejoin, the engine drops what came after the viewer took over, adds what they did, and runs the rest of the story again through the app. [docs/how-it-works.md](docs/how-it-works.md) has the details.

## Limits

- Your app has to follow the contract above. Continuum can't take over a website it knows nothing about.
- `on` has to give the same result every time, and finish before it returns. No clocks, random numbers or requests.
- Stories can click, type and choose from menus. They can't drag, scroll, hover or press shortcuts.
- CSS animations and transitions inside the app don't make it into the movie, which shows each state once it has settled.
- There is no sound.
- The page fits a phone, but the app is drawn at its full layout and scaled down, so its text gets small.
- A viewer's changes stay in their browser, and belong to one exact version of the story and app. Rebuild with a change and viewers start fresh.
- Tested on x86-64 Linux with Chromium only. Nobody has tried Firefox or Safari yet.
- Blood itself is an early pre-alpha, and Continuum is built against one version of it.

## Tests

```sh
blood test                   # the engine
node --test test/*.test.mjs  # the page and the command, in a real browser
```

One engine test has a viewer do random things at random times, and checks that the film still runs and nothing they did is lost. The browser tests use real pointer and key events. One of them films the tracker and compares frames with what Chromium draws at the same moments.

Run `./build.sh` first. The browser tests need Node 22 or newer. If Chromium isn't on your `PATH`, set `CONTINUUM_CHROMIUM` to it.

## License

[MIT](LICENSE). The tracker example contains [Instrument Sans](https://github.com/Instrument/instrument-sans) under the [SIL Open Font License](examples/tracker/OFL.txt).
