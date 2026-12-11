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

const { point, pick, oklch } = vm.runInNewContext(
  sourceBetween("function normalizeHexColor(", "function createEditorGradientStop(") +
    sourceBetween(
      "function getEditorGradientLinearRgb(",
      "function getEditorGradientWheelSegments("
    ) +
    `\n({ point: getEditorGradientWheelPoint, pick: getEditorGradientWheelHex, oklch: getEditorGradientOklch })`
);

const center = 100;
const radius = 88;
const directions = 8;
const radii = [0.25, 0.5, 0.75, 1];

// Pale colors are the important regression: at high L, a fixed 0.36 cap used to
// collapse most of the wheel to the same clipped color in every direction.
for (const stop of ["#6d28d9", "#fef3a5", "#0000ff"]) {
  const { lightness } = oklch(stop);
  let worstError = 0;
  for (let index = 0; index < directions; index += 1) {
    const hue = (2 * Math.PI * index) / directions;
    const selected = new Set();
    for (const fraction of radii) {
      const x = center + radius * fraction * Math.cos(hue);
      const y = center + radius * fraction * Math.sin(hue);
      const hex = pick(x, y, lightness);
      const projected = point(hex);
      selected.add(hex);
      worstError = Math.max(worstError, Math.hypot(projected.x - x, projected.y - y));
      if (fraction === 1) {
        const projectedRadius = Math.hypot(projected.x - center, projected.y - center);
        assert.ok(
          radius - projectedRadius < 0.25,
          `Rim is reachable at ${stop} / direction ${index}`
        );
      }
    }
    assert.equal(selected.size, radii.length, `Four distinct radial colors at ${stop} / ${index}`);
  }
  // Hex is quantized to 8 bits. Near white there are fewer possible colors in the slice.
  assert.ok(worstError < 4, `Projection error at ${stop}: ${worstError.toFixed(2)} / ${radius}`);
  const { x, y } = point(stop);
  assert.equal(pick(x, y, lightness), stop);
  console.log(
    `Gradient wheel ${stop}: 8 directions, worst pick/project ${worstError.toFixed(2)} SVG units.`
  );
}
