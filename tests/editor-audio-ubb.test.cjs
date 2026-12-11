const assert = require("node:assert/strict");
const path = require("node:path");

const root = path.resolve(process.env.CC98_AUDIO_TEST_ROOT || path.join(__dirname, ".."));
const stagedSource = process.env.CC98_AUDIO_STAGED_SOURCE;
const { chromium } = require(path.join(root, "node_modules", "playwright"));
const { executable } = require(path.join(root, "tests", "new-topics-virtual.test.cjs"));
const origin = "http://127.0.0.1:8765";

function silentWav() {
  const sampleRate = 8000;
  const bytes = sampleRate * 2 * 8;
  const audio = Buffer.alloc(44 + bytes);
  audio.write("RIFF", 0);
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(sampleRate, 24);
  audio.writeUInt32LE(sampleRate * 2, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(bytes, 40);
  return audio;
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await executable()),
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"]
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
      if (url.origin !== origin || !file.startsWith(`${root}${path.sep}`)) return route.abort();
      if (url.pathname === "/sample.wav") {
        return route.fulfill({ contentType: "audio/wav", body: silentWav() });
      }
      if (/^\/src\/(?:content|extended-ubb)\.js$/.test(url.pathname) && stagedSource) {
        return route.fulfill({ path: path.join(stagedSource, path.basename(url.pathname)) });
      }
      try {
        await route.fulfill({ path: file });
      } catch {
        await route.fulfill({ status: 404, body: "Not found" });
      }
    });
    await page.goto(`${origin}/tests/local-ubb-editor.html`);
    await page.waitForFunction(() => Boolean(window.__ubbRegression?.state));

    const mediaUrl = `${origin}/sample.wav?start=1&z=2`;
    const samples = [
      {
        raw: `[audio,title="现场, 录音",author='编者, A',poster="https://example.invalid/a,b.png",extra=9]  ${mediaUrl}  [/audio]`,
        label: "现场, 录音 · 编者, A"
      },
      { raw: `[mp3=旧标题]${mediaUrl}[/mp3]`, label: "旧标题" },
      { raw: `[audio]${mediaUrl}[/audio]`, label: "" }
    ];

    async function state() {
      return page.evaluate(() => {
        const { editor, visual } = window.__audioUbbTest;
        return {
          lower: getProfileSignatureSourceText(
            editor.querySelector(".cc98-rebuild-dual-ubb-source")
          ),
          native: getNativeEditorTextarea(editor).value,
          serialized: serializeProfileSignatureWysiwyg(visual),
          media: visual.querySelector("audio")?.src,
          title: visual.querySelector(".cc98-rebuild-audio-title")?.textContent || ""
        };
      });
    }

    async function selectNeighbor() {
      await page.evaluate(() => {
        const { editor, visual } = window.__audioUbbTest;
        visual.focus({ preventScroll: true });
        const target = visual.lastChild;
        if (!(target instanceof Text)) throw new Error("Expected editable plain text after audio");
        const selection = window.getSelection();
        selection.setBaseAndExtent(target, 0, target, target.length);
        editor.__cc98WysiwygRememberSelection();
      });
    }

    for (const kind of ["native", "profile"]) {
      const scope = kind === "native" ? "#native-editor" : "#profile-router";
      for (const extended of [false, true]) {
        for (const { raw, label } of samples) {
          const extra = extended ? "[english]before[/english]" : "before";
          const prefix = `${extra}\n${raw}\n`;
          const original = `${prefix}adjacent`;
          await page.evaluate(
            ({ kind, original }) => {
              const editor =
                kind === "native"
                  ? window.__ubbRegression.editor
                  : document.querySelector("[data-cc98-profile-signature-editor='true']");
              const visual = editor.querySelector(".cc98-rebuild-dual-ubb-visual");
              window.__audioUbbTest = { editor, visual };
              setNativeMessageInputValue(getNativeEditorTextarea(editor), original);
            },
            { kind, original }
          );
          const initial = await state();
          assert.equal(initial.media, mediaUrl);
          if (label) assert.equal(initial.title, label);
          assert.equal(initial.serialized, original);

          const sampleAudio = page.locator(`${scope} .cc98-rebuild-dual-ubb-visual audio`);
          const atom = sampleAudio.locator(
            "xpath=ancestor-or-self::*[@data-cc98-local-ubb-source][1]"
          );
          assert.equal(await atom.getAttribute("data-cc98-local-ubb-source"), raw);
          if (raw === samples[0].raw && kind === "native") {
            if (extended) {
              assert.equal(await sampleAudio.evaluate((node) => node.controls), true);
              assert(
                (await sampleAudio.boundingBox())?.height > 0,
                "native audio controls must be visible"
              );
              await sampleAudio.evaluate((node) => node.play());
            } else {
              await atom.locator(".cc98-rebuild-audio-play").click();
              await page.waitForFunction(
                () => !window.__audioUbbTest.visual.querySelector("audio").paused
              );
            }
            await sampleAudio.evaluate((node) => node.pause());
          }

          await selectNeighbor();
          await page.keyboard.insertText("edited");
          const afterInput = await state();
          assert.equal(afterInput.lower, `${prefix}edited`);
          assert.equal(afterInput.native, afterInput.lower);

          await selectNeighbor();
          await page.locator(`${scope} .cc98-rebuild-color-apply`).click();
          const formatted = await state();
          assert.ok(formatted.lower.startsWith(prefix), `${kind}: ${formatted.lower}`);
          assert.match(formatted.lower.slice(prefix.length), /^\[color=[^\]]+\]edited\[\/color\]$/);
          assert.equal(formatted.native, formatted.lower);
        }
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      "Audio UBB: native/profile, standalone/mixed, playback, and exact raw after typing/color passed."
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
