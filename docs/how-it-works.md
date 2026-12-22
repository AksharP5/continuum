# How it works

```
engine/   what happens when: state, takeovers, the cursor's path       Blood, to WebAssembly
web/      the engine's exports                                         Blood, to WebAssembly
player/   the page: drawing, input, controls                           JavaScript and CSS
cli/      the command: packing the page, painting and encoding a film  Blood, native
```

## State

Every action, by the story or by a viewer, makes a revision. For each key the engine keeps the values it has had and the revision that wrote each one. Reading the app's state at a revision is a binary search per key. A checkpoint is just a revision's number. Going back to one drops the newer values and copies nothing.

## The story runs once

When a page opens, the engine asks it for one thing at a time. Find this element, click it, tell me what changed. The page draws the app off screen and answers. After that the engine knows where every target is and what every action wrote. The state, cursor, ring, fades and caption at any time are then a calculation with no history in it. That is why seeking to a moment and playing up to it look the same.

## Taking over

The engine notes the revision and the time, and what the viewer does becomes new revisions on top. On rejoining:

1. The engine goes back to the noted revision.
2. It runs the viewer's actions as part of the film.
3. It returns every `view/` key to its value from before.
4. It runs the rest of the story through the app again.

In step 4 the story's next target may be gone. The engine then tries the film without one of the viewer's changes at a time, newest first. If no single one helps, it leaves out all that came before that point. What it leaves out goes in the take's `held` list and in the message under the film.

The film's clock stands still while the cursor goes from the viewer's hand to where the story left it. It starts with the speed the hand had and follows a spring. Then the clock eases back up to full speed.

## Filming

`continuum film` opens the page in a headless Chromium that it talks to over the DevTools protocol, and gets three things from it:

- every frame's cursor position, fades and caption, from the engine
- one picture of the app for each state it is in
- one picture of each caption, and of the cursor

Blood does the rest. It starts from the last frame, blends states and captions, paints the cursor and ring, converts the rows that changed to BT.709 YUV, and writes the frame to ffmpeg. Chromium drawing, PNG decoding and painting all run at the same time. The 11 second example has 660 frames and 12 pictures.

`blood bench` times each painting step by itself. The film is checked against Chromium's own drawing in [test/command.test.mjs](../test/command.test.mjs). Differences are limited to the soft edge of the cursor.
