# Graph renderer comparison for #6

**Recommendation** — Start with HTML cards and SVG paths for fixed stream
columns, pending owner selection. Both renderers aligned every wire in
the settled samples. HTML also aligned the filter output at the first
animation callback after each click. It needs no graph dependency. React Flow would be worth revisiting
for a movable canvas, zoom, or more complex connection interactions.

## Run the experiment

Run `pnpm compare:graph --repeat-each=3` with Chromium installed. Each
test prints the raw samples as JSON. For manual use, run
`pnpm exec vite experiments/graph` and open `/?html` and `/?flow` on the
printed origin. The normal app and required CI suites do not run these views.

Both variants use the same React cards, fixed example values, binding data
and column positions. Stations and Minimum feed Filter. Filter feeds the
filtered total (596). Adding a second consumer connects Stations directly
to the original total (855). The example also allows wire-to-wire crossings.
The test checks for a wire crossing an unrelated **card**.

## Observations

Three sequential runs per renderer in headless Chromium 160.0.8195.19 on
Windows, production preview, one Playwright 1.66.0 worker. Each run samples 18 states,
including the initial view and the extra consumer. The interaction sequence
folds the expression, hides and restores the result, expands the expression,
shrinks the viewport from 1200 to 640 CSS pixels, folds and reopens while
wrapped, then restores the original width. Repeat with the extra consumer.

| Renderer          | Largest settled endpoint error | Unrelated cards crossed | Median movement latency |     p95 |
| ----------------- | -----------------------------: | ----------------------: | ----------------------: | ------: |
| HTML and SVG      |                           0 px |                       0 |                  0.7 ms |  1.7 ms |
| React Flow 13.1.0 |                           0 px |                       0 |                 15.0 ms | 16.0 ms |

Folding moved the filter output up 45.8 px. Hiding the result moved it up
another 35.2 px. Narrowing the expanded view moved the output down 42.0 px.
The test verifies one expression line at 540 px card width, multiple lines
at 270 px and one again after restore. Button wrapping also contributes.
Both renderers returned to the original position on restore.

Both versions share fold and preview state via React context. The fixture
keeps node objects stable during those edits so React Flow can retain
measured port positions. Recreating nodes on every click in an earlier
prototype caused the output path to disappear temporarily. We excluded
those measurements.

At the first animation callback after each of 36 control clicks per
renderer, both outgoing paths were present. HTML had zero measured vertical
error. React Flow's wire start differed from its port by more than 2 px in
all 36 samples, with a maximum of 67.5 px. The median movement latency
was close to one 60 Hz frame. These DOM readings cannot establish whether
a gap was painted.

For settled geometry, a separate browser evaluation starts after the
Playwright action resolves, waits two animation frames and compares
the start and end of each SVG path in screen coordinates with the outer
edges of the expected ports. It allows 2 px error. It samples 99 interior
points at equal distances along each path for card crossings. This can miss
brief drift between frames or a shallow crossing between points.

For timing, a capture listener starts a clock on filter control clicks.
A MutationObserver records the first observed vertical shift over 2 px at
the outgoing wire's start. Across 36 clicks per renderer, the median uses
the middle two sorted values and p95 uses rank 35. Resize and keyboard
tracing are excluded. DOM observation can force layout. This is neither
paint latency nor a large-graph performance test.

## Keyboard and implementation

Tab to **Table from Stations** or **Threshold from Minimum** and press
Enter. Focus moves to the named producer with a visible outline. Both
labels remain available when the filter expression is folded. The tests
repeat the keyboard path after adding another consumer and at narrow
width. They do not test screen readers or operation by touch.

HTML measures the ports in a layout effect when the fixture rerenders and constructs cubic paths. It would need resize observation for
asynchronous content changes. React Flow manages its own edge geometry.
It required custom nodes, named handles, explicit non-interactive canvas
settings and restoring pointer events on the cards. This prototype does
not assess automatic layout, persistence, execution, or editable wires.
