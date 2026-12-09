import { test, expect } from "@playwright/test";

test("invalid account email appears in a dismissible top-right error block", async ({ page }) => {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  const email = page.getByPlaceholder("you@example.com");
  await email.fill("invalid");
  await page.getByPlaceholder("Your password").fill("Example123!");
  const submit = page.getByRole("button", { name: "Log In", exact: true });
  const notification = page.getByRole("alert").filter({ hasText: "Enter a valid email address." });
  await expect(async () => {
    await submit.click();
    await expect(notification).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await expect(email).toBeFocused();
  const bounds = await notification.boundingBox();
  expect(bounds!.y).toBeLessThan(90);
  expect(bounds!.x + bounds!.width).toBeGreaterThan(page.viewportSize()!.width - 100);

  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(notification).toHaveCount(0);
  await submit.click();
  await expect(notification).toBeVisible();
});

test("a custom form error uses the same notification on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  const notification = page.getByRole("alert").filter({ hasText: "Enter your email above first." });
  await expect(async () => {
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(notification).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  const dismiss = page.getByRole("button", { name: "Dismiss notification" });
  const bounds = await dismiss.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await dismiss.click();
  await expect(notification).toHaveCount(0);
});
