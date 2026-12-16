import { test } from "@playwright/test";
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const wide = await page
    .evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        if (r.right > 391 && r.width > 0)
          out.push(
            `${el.tagName}.${String(el.className).slice(0, 50)} r=${Math.round(r.right)} w=${Math.round(r.width)} ${(el.textContent || "").slice(0, 60)}`,
          );
      }
      return {
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        vv: window.visualViewport?.width,
        out: out.slice(0, 25),
      };
    })
    .catch((e) => String(e));
  console.log("WIDEDIAG " + JSON.stringify(wide));
});
