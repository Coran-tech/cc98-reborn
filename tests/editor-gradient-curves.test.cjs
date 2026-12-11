const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  process.env.CC98_GRADIENT_SOURCE || path.join(__dirname, "../src/content.js"),
  "utf8"
);
function between(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Missing gradient helpers: ${start} … ${end}`);
  return source.slice(from, to);
}
const wheelStart = "const EDITOR_GRADIENT_WHEEL_GEOMETRY";
const wheel = process.env.CC98_GRADIENT_WHEEL_FRAGMENT;
const curves = process.env.CC98_GRADIENT_CURVE_FRAGMENT;
const api = vm.runInNewContext(
  between("function normalizeHexColor(", "function createEditorGradientStop(") +
    between("function getEditorGradientLinearRgb(", wheelStart) +
    (wheel
      ? fs.readFileSync(wheel, "utf8")
      : between(wheelStart, "function getEditorGradientColorAt(")) +
    (curves ? fs.readFileSync(curves, "utf8") : "") +
    `\n({
      stop: getEditorGradientStopPoint,
      clamp: clampEditorGradientWheelPoint,
      pair: getEditorGradientCurveForPair,
      controls: getEditorGradientCurveControls,
      point: getEditorGradientCurvePoint,
      color: getEditorGradientSegmentColor,
      split: splitEditorGradientCurve,
      wheel: getEditorGradientWheelPoint,
      pick: getEditorGradientWheelHex,
      oklch: getEditorGradientOklch,
      interpolate: interpolateEditorGradientColor
    })`
);

function near(actual, expected, label) {
  assert.ok(
    Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-10,
    `${label}: ${JSON.stringify(actual)} versus ${JSON.stringify(expected)}`
  );
}
function stop(id, point, position) {
  return { id, color: api.pick(point.x, point.y, 0.65), position, wheelPoint: point };
}
function curve(first, last, c1, c2) {
  return { startId: first.id, endId: last.id, c1, c2 };
}
function inside(point) {
  return Math.hypot(point.x - 100, point.y - 100) <= 88 + 1e-10;
}

const first = stop("first", { x: 130, y: 75 }, 0);
const last = stop("last", { x: 130, y: 125 }, 100);
const inward = curve(first, last, { x: 100, y: 100 }, { x: 100, y: 100 });
const outward = curve(first, last, { x: 178, y: 75 }, { x: 178, y: 125 });
near(api.stop(first), first.wheelPoint, "Explicit geometry is not reprojected through hex");
near(api.stop({ color: "#6d28d9" }), api.wheel("#6d28d9"), "Legacy stops project their hex");
near(api.clamp({ x: 100, y: 100 }), { x: 100, y: 100 }, "Center is fixed");
near(api.clamp({ x: 188, y: 100 }), { x: 188, y: 100 }, "Boundary is fixed");
near(api.clamp({ x: 276, y: 100 }), { x: 188, y: 100 }, "Drag outside clamps to the rim");
near(api.clamp({ x: 100, y: -100 }), { x: 100, y: 12 }, "Upper rim is constrained");
assert.equal(api.pair([inward, outward], first, last), inward);
assert.equal(api.pair([inward], last, first), null, "Pair identity is directed");
assert.equal(api.pair([], first, last), null);

near(api.point(first, last, inward, 0.5), { x: 107.5, y: 100 }, "Inward midpoint");
near(api.point(first, last, outward, 0.5), { x: 166, y: 100 }, "Outward midpoint");
assert.notEqual(
  api.color(first, last, 0.5, "rgb", inward),
  api.color(first, last, 0.5, "rgb", outward)
);

const sFirst = stop("s-first", { x: 60, y: 100 }, 0);
const sLast = stop("s-last", { x: 140, y: 100 }, 100);
const sCurve = curve(sFirst, sLast, { x: 70, y: 40 }, { x: 130, y: 160 });
assert.ok(api.point(sFirst, sLast, sCurve, 0.25).y < 100, "S path first bends upward");
assert.ok(api.point(sFirst, sLast, sCurve, 0.75).y > 100, "S path then bends downward");
near(api.point(sFirst, sLast, sCurve, 0.5), { x: 100, y: 100 }, "S path crosses its axis");

for (const [a, b, custom] of [
  [first, last, inward],
  [first, last, outward],
  [sFirst, sLast, sCurve]
]) {
  for (const mode of ["rgb", "hue-short", "hue-long"]) {
    assert.equal(api.color(a, b, 0, mode, custom), a.color, "Exact original start color");
    assert.equal(api.color(a, b, 1, mode, custom), b.color, "Exact original end color");
    for (let i = 0; i <= 100; i += 1) {
      const t = i / 100;
      assert.ok(inside(api.point(a, b, custom, t)), "A valid cubic stays in the wheel");
      assert.match(api.color(a, b, t, mode, custom), /^#[0-9a-f]{6}$/);
      if (t > 0 && t < 1) {
        const p = api.point(a, b, custom, t);
        const lightness = api.oklch(a.color).lightness * (1 - t) + api.oklch(b.color).lightness * t;
        assert.equal(
          api.color(a, b, t, mode, custom),
          api.pick(p.x, p.y, lightness),
          "Curve color follows its planar position at linearly interpolated OKLab lightness"
        );
      }
      assert.equal(
        api.color(a, b, t, mode),
        api.interpolate(a.color, b.color, t, mode),
        "No custom curve preserves automatic interpolation"
      );
    }
  }
}

// For an unclamped seed, the closed-form cubic must pass through both automatic samples.
const seedFirst = { id: "seed-first", color: "#607080", position: 0 };
const seedLast = { id: "seed-last", color: "#807060", position: 100 };
const seeded = {
  ...api.controls(seedFirst, seedLast, "rgb"),
  startId: seedFirst.id,
  endId: seedLast.id
};
assert.ok(inside(seeded.c1) && inside(seeded.c2));
for (const t of [1 / 3, 2 / 3]) {
  near(
    api.point(seedFirst, seedLast, seeded, t),
    api.wheel(api.interpolate(seedFirst.color, seedLast.color, t, "rgb")),
    "Seed fits the actual automatic path"
  );
}
for (const mode of ["rgb", "hue-short", "hue-long"]) {
  const handles = api.controls({ color: "#6d28d9" }, { color: "#fef3a5" }, mode);
  assert.ok(inside(handles.c1) && inside(handles.c2), "Seed handles are clamped after fitting");
}

for (const [a, b, custom] of [
  [first, last, inward],
  [first, last, outward],
  [sFirst, sLast, sCurve]
]) {
  const original = JSON.stringify({ a, b, custom });
  for (const t of [0, 0.03, 0.37, 0.5, 0.9, 1]) {
    const inserted = {
      id: "inserted",
      position: t * 100,
      color: api.color(a, b, t, "rgb", custom)
    };
    const split = api.split(a, b, custom, t, inserted);
    assert.equal(inserted.wheelPoint, undefined, "Split does not mutate the supplied stop");
    near(split.point, api.point(a, b, custom, t), "Exact split point");
    const middle = { ...inserted, wheelPoint: split.point };
    assert.equal(split.left.startId, a.id);
    assert.equal(split.left.endId, middle.id);
    assert.equal(split.right.startId, middle.id);
    assert.equal(split.right.endId, b.id);
    for (let i = 0; i <= 100; i += 1) {
      const u = i / 100;
      near(
        api.point(a, middle, split.left, u),
        api.point(a, b, custom, t * u),
        "Left shape preserved"
      );
      near(
        api.point(middle, b, split.right, u),
        api.point(a, b, custom, t + (1 - t) * u),
        "Right shape preserved"
      );
    }
    for (const part of [split.left, split.right]) {
      assert.ok(inside(part.c1) && inside(part.c2), "Split controls stay within the wheel");
    }
  }
  assert.equal(JSON.stringify({ a, b, custom }), original, "Evaluation and splitting are pure");
}
console.log(
  "Gradient curves: endpoints, automatic modes, fitted handles, inward/outward/S paths, and exact De Casteljau splits passed."
);
