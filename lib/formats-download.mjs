import { randomUUID } from "node:crypto";
import { link, open, rename, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

// Chromium throttles repeated automatic downloads from one page. Capture the original file URL at
// the point the native exporter activates its link, before it can revoke the Blob URL.
export async function captureFile(page, action, { out, force = false }, timeout = 120000) {
  if (!out) throw new Error("File output requires --out");
  const path = resolve(out);
  const temporary = join(dirname(path), "." + basename(path) + "." + randomUUID() + ".tmp");
  const slot = await page.evaluateHandle(() => {
    const nativeClick = HTMLAnchorElement.prototype.click;
    let resolveFile;
    const ready = new Promise((resolve) => {
      resolveFile = resolve;
    });
    const collect = (anchor) => {
      if (!anchor.hasAttribute("download") || !anchor.href) return false;
      // Begin reading immediately: some native exporters revoke the URL in the same stack.
      resolveFile({ filename: anchor.download, data: fetch(anchor.href).then((response) => response.blob()) });
      return true;
    };
    const clicked = function () {
      if (!collect(this)) return nativeClick.call(this);
    };
    HTMLAnchorElement.prototype.click = clicked;
    const clickListener = (event) => {
      const anchor = event.target.closest?.("a[download]");
      if (anchor && collect(anchor)) event.preventDefault();
    };
    document.addEventListener("click", clickListener, true);
    return {
      ready,
      restore() {
        HTMLAnchorElement.prototype.click = nativeClick;
        document.removeEventListener("click", clickListener, true);
      },
    };
  });

  let file;
  try {
    await action();
    const info = await slot.evaluate(async (slot, timeout) => {
      let handle;
      try {
        const { filename, data } = await Promise.race([
          slot.ready,
          new Promise((_, reject) => {
            handle = setTimeout(() => {
              const detail = document.querySelector("#tooltip")?.textContent || "";
              reject(new Error("Azgaar did not produce a file: " + detail));
            }, timeout);
          }),
        ]);
        const blob = await data;
        return { filename, bytes: blob.size };
      } finally {
        clearTimeout(handle);
      }
    }, timeout);
    file = await open(temporary, "wx");
    const block = 1024 * 1024;
    for (let from = 0; from < info.bytes; from += block) {
      const data = await slot.evaluate(
        async (slot, { from, block }) => {
          const blob = await (await slot.ready).data;
          const reader = new FileReader();
          return await new Promise((resolve, reject) => {
            reader.onload = () => resolve(reader.result.split(",", 2)[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob.slice(from, from + block));
          });
        },
        { from, block },
      );
      await file.writeFile(Buffer.from(data, "base64"));
    }
    await file.close();
    if (force) await rename(temporary, path);
    else await link(temporary, path);
    return { path, ...info };
  } finally {
    if (file) {
      await file.close();
      await unlink(temporary).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    }
    await slot.evaluate((slot) => slot.restore());
    await slot.dispose();
  }
}
