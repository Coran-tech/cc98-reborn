const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  process.env.CC98_GRADIENT_SOURCE || path.join(__dirname, "../src/content.js"),
  "utf8"
);

function sourceBetween(start, end) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `Missing ${start}`);
  const to = source.indexOf(end, from + 1);
  assert.ok(to > from, `Missing ${end}`);
  return source.slice(from, to);
}

const wheelStart = "const EDITOR_GRADIENT_WHEEL_GEOMETRY";
const wheelFragment = process.env.CC98_GRADIENT_WHEEL_FRAGMENT;
const { point, pick, paint, pathSegments, interpolate, oklch } = vm.runInNewContext(
  sourceBetween("function normalizeHexColor(", "function createEditorGradientStop(") +
    sourceBetween(
      "function getEditorGradientLinearRgb(",
      source.includes(wheelStart) ? wheelStart : "function getEditorGradientColorAt("
    ) +
    (wheelFragment
      ? fs.readFileSync(wheelFragment, "utf8")
      : sourceBetween(wheelStart, "function getEditorGradientColorAt(")) +
    `\n({
      point: getEditorGradientWheelPoint,
      pick: getEditorGradientWheelHex,
      paint: getEditorGradientWheelPaint,
      pathSegments: getEditorGradientWheelSegments,
      interpolate: interpolateEditorGradientColor,
      oklch: getEditorGradientOklch
    })`
);

const center = { x: 100, y: 100 };
const violet = "#6d28d9";
const yellow = "#fef3a5";
const lightness = 0.62;
for (const color of [violet, yellow, "#ff0000", "#0000ff", "#00ff00", "#0ab8ff", "#808080"]) {
  const p = point(color);
  assert.ok(Math.hypot(p.x - center.x, p.y - center.y) <= 88);
  assert.equal(pick(p.x, p.y, oklch(color).lightness), color, `OKLCH round trip of ${color}`);
}
for (const color of ["#000000", "#808080", "#ffffff"]) {
  assert.deepEqual({ ...point(color) }, center, "A neutral belongs at the center");
  assert.equal(pick(center.x, center.y, oklch(color).lightness), color);
}
assert.equal(pick(300, 100, lightness), pick(188, 100, lightness), "Clamped outside the disc");
assert.equal(pick(100, 300, lightness), pick(100, 188, lightness), "Clamped vertically");
assert.ok(Math.abs(oklch(pick(188, 100, lightness)).hue) < 0.01, "Hue 0 points east");
assert.ok(
  Math.abs(oklch(pick(100, 188, lightness)).hue - Math.PI / 2) < 0.01,
  "Hue increases clockwise"
);

const first = { color: violet, position: 0 };
const last = { color: yellow, position: 100 };
const modes = ["rgb", "hue-short", "hue-long"];
const midpoints = {};
for (const mode of modes) {
  const segments = pathSegments([first, last], mode);
  const middle = point(interpolate(violet, yellow, 0.5, mode));
  const start = point(violet);
  const end = point(yellow);
  assert.deepEqual({ x: segments[0].x1, y: segments[0].y1 }, { ...start });
  assert.deepEqual({ x: segments.at(-1).x2, y: segments.at(-1).y2 }, { ...end });
  assert.ok(segments.some(({ x2, y2 }) => x2 === middle.x && y2 === middle.y));
  assert.ok(segments.length <= 24, "Each distinct stop transition uses bounded samples");
  assert.ok(segments.every(({ color }) => /^#[0-9a-f]{6}$/.test(color)));
  midpoints[mode] = middle;
}
assert.notDeepEqual(midpoints.rgb, midpoints["hue-short"]);
assert.notDeepEqual(midpoints["hue-short"], midpoints["hue-long"]);

const beforeCut = { color: "#ff0000", position: 40 };
const afterCut = { color: "#00ff00", position: 40 };
assert.deepEqual(Array.from(pathSegments([beforeCut, afterCut], "rgb")), []);
assert.deepEqual(Array.from(pathSegments([first, { ...last, color: violet }], "hue-long")), []);
assert.deepEqual(
  Array.from(
    pathSegments(
      [
        { color: "#ffffff", position: 0 },
        { color: "#000000", position: 100 }
      ],
      "hue-long"
    )
  ),
  []
);
const left = pathSegments([first, beforeCut], "hue-long");
const right = pathSegments([afterCut, last], "hue-long");
assert.deepEqual(
  pathSegments([first, beforeCut, afterCut, last], "hue-long"),
  left.concat(right),
  "No path segment spans a hard cut"
);

const css = paint(lightness);
const neutral = pick(100, 100, lightness);
const east = pick(188, 100, lightness);
const south = pick(100, 188, lightness);
assert.ok(css.startsWith(`radial-gradient(circle closest-side, ${neutral}, ${neutral}00)`));
assert.ok(css.includes(`conic-gradient(from 90deg, ${east} 0deg`));
assert.ok(css.includes(`${south} 90deg`));
assert.ok(css.endsWith(`${east} 360deg)`), "The paint closes without a visible seam");
assert.notEqual(css, paint(0.8), "Both hue paint and neutral center follow lightness");

console.log(
  "Gradient wheel: sRGB round trips, arc paths, hard cuts, and aligned CSS paint passed."
);
