import { expect, test } from "@playwright/test";
import { showPanel } from "./studio-panels";

test.beforeEach(async ({ page }) => {
  await page.route("https://static-res.makextool.com/**", (route) => route.abort());
  await page.route("**/v1/**", (route) => route.abort("internetdisconnected"));
  await page.route("https://tiles.openfreemap.org/styles/**", (route) => route.fulfill({ json: {
    version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": "#2468ac" } }],
  } }));
  await page.goto("/studio");
  await showPanel(page, "Place");
  await page.getByRole("radio", { name: "Custom", exact: true }).click();
});

test("draw, adjust and undo a custom cut as a single project edit", async ({ page }) => {
  const editor = page.getByRole("dialog", { name: "Custom shape" });
  const board = editor.locator(".crop-board");
  const use = editor.getByRole("button", { name: "Use shape" });
  await board.click({ position: { x: 40, y: 40 } });
  await board.click({ position: { x: 300, y: 200 } });
  await expect(use).toBeDisabled();
  await board.click({ position: { x: 300, y: 40 } });
  await board.click({ position: { x: 40, y: 200 } });
  await expect(editor.getByRole("alert")).toContainText("crossing");
  await expect(use).toBeDisabled();
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await board.dragTo(board, { sourcePosition: { x: 300, y: 40 }, targetPosition: { x: 280, y: 80 } });
  const boardHeight = (await board.boundingBox())!.height;
  expect(Number(await board.locator("circle").last().getAttribute("cy"))).toBeCloseTo(80 * 320 / boardHeight, -1);
  await editor.getByRole("checkbox").uncheck();
  await use.click();
  await expect(page.getByRole("radio", { name: "Custom", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "Map", exact: true }).click();
  await expect(page.locator(".crop-guide .custom-outline")).toBeVisible();
  await page.getByRole("button", { name: "Edit shape" }).click();
  await expect(board.locator("circle")).toHaveCount(3);
  await editor.getByRole("button", { name: "Clear drawing" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".custom-outline")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Rectangle" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".custom-outline")).toHaveCount(0);
});

test("preview a single SVG outline, keep it after a failed import and engrave it", async ({ page }) => {
  const editor = page.getByRole("dialog", { name: "Custom shape" });
  const upload = (d: string) => editor.locator('input[type="file"]').setInputFiles({
    name: "outline.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="red" d="${d}"/></svg>`),
  });
  await upload("M0 0H100V50L50 35L0 50Z");
  await expect(editor.locator("strong")).toContainText("300 × 150 mm");
  await upload("M0 0L1 1");
  await expect(editor.getByRole("alert")).toContainText("closed SVG");
  await page.setViewportSize({ width: 375, height: 780 });
  await expect(page.locator(".settings-rail[data-sheet]")).toBeAttached();
  await expect(editor.locator(".crop-board circle")).toHaveCount(5);
  expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await editor.getByRole("button", { name: "Use shape" }).click();
  await expect(page.getByRole("spinbutton", { name: "Height", exact: true })).toHaveValue("150");
  await page.getByRole("radio", { name: "Flat engraving" }).click();
  await expect(page.locator("path.engraving-surface")).toBeVisible({ timeout: 20_000 });
  const border = await page.locator("path.engraving-border").getAttribute("d");
  expect(Number(border?.match(/L0 ([\d.]+)/)?.[1])).toBeCloseTo(30);
  await page.reload();
  await expect(page.getByRole("radio", { name: "Custom", exact: true })).toHaveAttribute("aria-checked", "true", { timeout: 20_000 });
});
