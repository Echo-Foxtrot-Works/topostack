import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";

test("production generates export-ready real terrain", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/studio", { waitUntil: "domcontentloaded" });
  // A fresh browser is a first visit, so the start guide covers the settings.
  await page.locator(".start-guide").getByRole("button", { name: "Skip guide" }).click();
  await expect(page.getByRole("heading", { name: "Build the landscape." })).toBeVisible();
  await page.getByRole("button", { name: /Generate terrain/ }).click();
  await expect(page.locator(".status-line")).toContainText("Real terrain ready", { timeout: 120_000 });
  await expect(page.getByText("Ready to export")).toBeVisible();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  // Export is a series of steps that depends on the output; the files are on Download.
  await page.getByRole("navigation", { name: "Export steps" }).getByRole("button", { name: /: Download$/ }).click();
  const button = page.getByRole("button", { name: /Complete project/ });
  await expect(button).toBeEnabled();
  const downloadReady = page.waitForEvent("download");
  await button.click();
  const download = await downloadReady;
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const files = unzipSync(Buffer.concat(chunks));
  expect(Object.keys(files)).toContain("README.txt");
  const master = Object.keys(files).find((name) => name.endsWith("-master.svg"));
  expect(master).toBeTruthy();
  expect(errors).toEqual([]);
  expect(Buffer.from(files[master!]!).toString("utf8")).toContain('data-operation="CUT"');
});
