const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  process.env.CC98_GRADIENT_SOURCE || path.join(__dirname, "../src/content.js"),
  "utf8"
);

function sourceBetween(start, end) {
  const from = source.indexOf(`function ${start}(`);
  assert.ok(from >= 0, `Missing ${start}`);
  const to = source.indexOf(`function ${end}(`, from + 1);
  assert.ok(to > from, `Missing ${end}`);
  return source.slice(from, to);
}

const fragment = process.env.CC98_GRADIENT_FRAGMENT;
const interpolation = fragment
  ? fs.readFileSync(fragment, "utf8")
  : sourceBetween("getEditorGradientLinearRgb", "getEditorGradientColorAt");
const { interpolate, grayscale, oklch } = vm.runInNewContext(
  sourceBetween("normalizeHexColor", "createEditorGradientStop") +
    interpolation +
    "\n({ interpolate: interpolateEditorGradientColor, grayscale: getEditorGradientGrayHex, oklch: getEditorGradientOklch })"
);

const spaces = ["rgb", "hue-short", "hue-long"];
const violet = "#6d28d9";
const paleYellow = "#fef3a5";
const colors = [violet, paleYellow, "#000000", "#808080", "#ffffff", "#00ff00", "#0000ff"];
for (const space of spaces) {
  for (const first of colors) {
    for (const last of colors) {
      assert.equal(interpolate(first, last, -1, space), first);
      assert.equal(interpolate(first, last, 2, space), last);
      for (const amount of [0.01, 0.25, 0.5, 0.75, 0.99]) {
        const color = interpolate(first, last, amount, space);
        assert.match(color, /^#[0-9a-f]{6}$/);
        if (first === last) assert.equal(color, first, "No hue spin between identical colors");
      }
    }
  }
}

const direct = interpolate(violet, paleYellow, 0.5);
const warm = interpolate(violet, paleYellow, 0.5, "hue-short");
const cool = interpolate(violet, paleYellow, 0.5, "hue-long");
assert.equal(direct, "#b68ebf");
assert.equal(warm, "#fd727f");
assert.equal(cool, "#00bdc0");
assert.equal(interpolate(paleYellow, violet, 0.5, "hue-short"), warm);
assert.equal(interpolate(paleYellow, violet, 0.5, "hue-long"), cool);

const start = oklch(violet);
const end = oklch(paleYellow);
const midL = (start.lightness + end.lightness) / 2;
for (const color of [warm, cool]) {
  assert.ok(Math.abs(oklch(color).lightness - midL) < 0.003, "Gamut mapping keeps OKLab L");
}
assert.ok(
  Math.abs(Math.abs(oklch(warm).hue - oklch(cool).hue) - Math.PI) < 0.02,
  "The two midpoint hues are opposite, including after gamut mapping"
);

assert.equal(interpolate("#000000", "#ffffff", 0.5), "#808080");
for (const [startColor, endColor] of [
  ["#000000", "#ffffff"],
  ["#808080", violet],
  [violet, "#808080"],
  ["#000080", "#0000ff"]
]) {
  for (const amount of [0.25, 0.5, 0.75]) {
    assert.equal(
      interpolate(startColor, endColor, amount, "hue-short"),
      interpolate(startColor, endColor, amount, "hue-long"),
      "Achromatic or identical hue should not create an artificial rainbow"
    );
  }
}
assert.equal(interpolate("#000000", "#ffffff", 0.5, "hue-long"), "#636363");

for (const [color, gray] of [
  ["#000000", "#000000"],
  ["#808080", "#808080"],
  ["#ffffff", "#ffffff"],
  ["#ff0000", "#7f7f7f"],
  ["#00ff00", "#dcdcdc"],
  ["#0000ff", "#4c4c4c"]
]) {
  assert.equal(grayscale(color), gray, `${color} should hold its relative luminance`);
}

console.log(
  `Gradient interpolation passed: ${violet} → ${paleYellow}, middle ${direct}/${warm}/${cool}.`
);
