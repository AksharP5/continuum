# Files

All of them are JSON. Times are whole milliseconds. Continuum ignores keys it doesn't know, so other tools can add their own.

## Story

| Key | |
|---|---|
| `version` | `1` |
| `width`, `height` | The app's size in CSS pixels |
| `durationMs` | How long the film is, up to an hour |
| `title` | The page's title. `Untitled` if left out |
| `app`, `style` | The app's script and stylesheet, next to the story. `app.js` and `app.css` if left out |
| `backdrop`, `ink`, `accent` | CSS colours of the space around the app, the captions on it, and the ring around a click |
| `steps` | What the cursor does, in order |
| `captions` | `{ "tMs", "endMs", "text" }`, one at a time |

A step is a click or an input. Its target is the `data-id` of an element.

```json
{ "tMs": 3400, "click": "issue" }
{ "tMs": 1500, "input": "search", "value": "Offline", "overMs": 800 }
{ "tMs": 5900, "input": "status", "value": "Fixed" }
```

`tMs` is the moment of the click. The cursor sets off early enough to be there. An `input` clicks the field first, then types `value` over `overMs`. Without `overMs` the value is set at once, which is right for a menu.

The movie is a little larger than the app, to leave room for the backdrop and the captions. An app of 1440 by 900 gives 1920 by 1080.

## Take

What a viewer did, as Save take writes it.

```json
{
  "version": 1,
  "detours": [
    {
      "atMs": 5000,
      "caption": "The app is yours.",
      "steps": [{ "tMs": 2032, "input": "priority", "value": "Urgent" }],
      "held": []
    }
  ]
}
```

`atMs` is where in the story they took over. The steps' times count from that moment. `caption` is what the movie shows meanwhile, and you can edit it. `held` lists what the story couldn't go on with, such as `issue/21`. Those changes are in the file but not in the film.

`build --take` starts the page with these changes already in it. `film --take` stops the story and shows them being made.

## Capture

Snapshots of a screen, from a tool that records one. Use a capture anywhere a story goes, with the app beside it.

```json
{
  "version": 1,
  "width": 1440,
  "height": 900,
  "durationMs": 12000,
  "frames": [
    {
      "tMs": 0,
      "elements": [{ "id": "search", "x": 40, "y": 60, "w": 300, "h": 44, "text": "Search" }],
      "focus": "search"
    }
  ]
}
```

Each frame is everything on screen until the next one. The first is at 0. Coordinates are CSS pixels from the top left, and elements go from back to front. `focus` is the `id` of an element in the frame.

A capture has no working app in it, so Continuum reads what the person did and does it again in yours. Focus moving to an element is a click. Text that changes while its element has the focus is input. Many changes are typing, and a single change is a choice from a menu. The IDs have to match your `data-id`s. Positions aren't used.

A capture can also have a story's `title`, colours and `captions`. [examples/tracker/capture.json](../examples/tracker/capture.json) shows the same film as the story next to it, and a test checks that.
