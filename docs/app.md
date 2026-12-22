# Writing an app for a film

An app is a script and a stylesheet next to the story file, `app.js` and `app.css` unless the story names others. [examples/starter](../examples/starter) is 50 lines. [examples/tracker](../examples/tracker) is the issue tracker from the demo.

The script calls `continuum` once.

```js
continuum({ initial, on, render });
```

## `initial`

The state the app starts from, as a flat object of strings. Use `/` in keys to group what belongs together.

```js
const initial = {
  "view/page": "list",
  "issue/21/title": "Offline sync",
  "issue/21/status": "Open",
};
```

Two parts of a key have a meaning.

**`view/` at the start.** What is on screen right now, such as the open page, a search or a half-written comment. When a viewer rejoins the film, these go back to what they were when the viewer took over, so the story finds the screen it expects.

**Everything up to the last `/`.** The thing a value belongs to. `issue/21/title` and `issue/21/status` belong to `issue/21`. If the story can't go on because of something a viewer did, Continuum leaves out all of their changes to one such thing, and never half of them.

## `on(event, state, set)`

Runs for every click and every input on an element with a `data-id`.

| | |
|---|---|
| `event.type` | `"click"` or `"input"` |
| `event.id` | The `data-id` |
| `event.value` | For input, what the field now holds. A checkbox gives `"true"` or `"false"` |
| `state` | The state before the event, frozen |
| `set(key, value)` | Changes one value. `null` removes the key |

`on` runs again whenever the film needs to work out what happened, so it has to do the same thing for the same event and state. Don't read the clock, use random numbers or call the network. `set` throws once `on` has returned. If the app needs a time or a new ID, count in the state.

## `render(root, state)`

Draws the whole state into `root`. It gets called for any state, in any order, because people seek.

`continuum.morph(root, html)` changes the page to match the HTML and keeps the elements that are still there, along with the caret. You can also draw some other way, as long as the result depends only on the state.

Give an element that can move a `data-key` or a `data-id`, so `morph` recognises it. A `value` attribute works on `<select>` too.

Put a `data-id` on everything the story or a viewer can use. It should name one element on the screen and stay the same over time. The story's click needs the element to be visible inside the app's area.

The element the story used last has the attribute `data-focus`. Style it the way you style `:focus`, because the film doesn't take the real keyboard focus.

## Animations

CSS transitions and animations run in the page. The movie shows each state with its transitions over, and leaves out animations that never end.

## Fonts and pictures

`url(file)` in the stylesheet is packed into the page, relative to the stylesheet. An address on the network is an error. `@import` isn't packed. In the script, use inline SVG or `data:` URLs. The page's content security policy blocks everything else.
