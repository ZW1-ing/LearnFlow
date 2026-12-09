import { expect, test } from "@playwright/test";

async function registerAccount(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await page.getByLabel("姓名", { exact: true }).fill("移动端适配测试");
  await page.getByLabel("邮箱", { exact: true }).fill(
    `mobile-layout-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
  );
  await page.getByLabel("密码", { exact: true }).fill("MobileLayout123!");
  await page.getByLabel("确认密码", { exact: true }).fill("MobileLayout123!");
  await page.getByRole("button", { name: "注册并进入", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
}

test("mobile capture uses the full visible screen with a fixed action bar and scrollable body", async ({
  page,
}, info) => {
  const viewport = { width: 412, height: 635 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerAccount(page);
  await page.getByRole("button", { name: "打开添加知识", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "添加知识", exact: true });
  const save = dialog.getByRole("button", { name: "开始上传", exact: true });
  const body = dialog.locator(".capture-body");

  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeLessThanOrEqual(1);
  expect(box!.y).toBeLessThanOrEqual(1);
  expect(box!.width).toBeGreaterThanOrEqual(viewport.width - 2);
  expect(box!.y + box!.height).toBeGreaterThanOrEqual(viewport.height - 2);

  await expect(save).toBeVisible();
  const saveBox = await save.boundingBox();
  expect(saveBox).not.toBeNull();
  expect(saveBox!.y + saveBox!.height).toBeLessThanOrEqual(viewport.height);

  await expect(body).toHaveCSS("overflow-y", "auto");
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(dialog.getByLabel("标签", { exact: true })).toBeVisible();
  await expect(save).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  const screenshot = info.outputPath("mobile-capture-adapted.png");
  await page.screenshot({ path: screenshot });
  await info.attach("移动端添加知识", { path: screenshot, contentType: "image/png" });
});
