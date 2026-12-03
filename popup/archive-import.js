(() => {
  "use strict";
  const button = document.querySelector("#archive-import");
  const input = document.querySelector("#archive-import-files");
  const report = document.querySelector("#archive-import-report");
  const errors = document.querySelector("#archive-import-errors");
  button.addEventListener("click", () => input.click());

  async function importOne(file) {
    const worker = new Worker("archive-import-worker.js");
    try {
      return await new Promise((resolve, reject) => {
        worker.onmessage = ({ data }) => (data.ok ? resolve(data) : reject(new Error(data.error)));
        worker.onerror = () => reject(new Error("无法运行本地导入工具，请重新打开存档页"));
        worker.postMessage(file);
      });
    } finally {
      worker.terminate();
    }
  }

  input.addEventListener("change", async () => {
    const files = Array.from(input.files);
    input.value = "";
    if (button.disabled || !files.length) return;
    button.disabled = true;
    report.hidden = false;
    errors.replaceChildren();
    errors.hidden = true;
    let imported = 0,
      skipped = 0;
    try {
      for (const [i, file] of files.entries()) {
        report.textContent = `正在导入 ${i + 1} / ${files.length}：${file.name}`;
        try {
          const result = await importOne(file);
          if (result.duplicate) skipped++;
          else imported++;
        } catch (error) {
          const line = document.createElement("li");
          line.textContent = file.name + "：" + error.message;
          errors.append(line);
          errors.hidden = false;
        }
      }
      report.textContent = [
        `已导入 ${imported} 份存档`,
        skipped && `${skipped} 份同编号存档已存在，未覆盖`,
        errors.children.length && `${errors.children.length} 份未导入`
      ]
        .filter(Boolean)
        .join(" · ");
      if (imported && !location.hash) document.querySelector("#archive-refresh").click();
    } finally {
      button.disabled = false;
    }
  });
})();
