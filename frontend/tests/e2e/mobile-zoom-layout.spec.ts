import { expect, test } from "@playwright/test";

const longUrl =
  "https://d0.cldisk.com/download/333aec36ddb2b89ec226d8c84a47at_=1796803814209&ak=9ab352a1a2d4567fa3fd71f8dd0dd694&ad_d8b56f82bda140246ebd7d34bade4728";

test("zoomed mobile sign-in header stays inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 200, height: 568 });
  await page.goto("/");
  await expect(page.getByText("登录你的知识空间", { exact: true })).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport + 1);
  const theme = page.getByRole("button", { name: "主题设置", exact: true });
  const box = await theme.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(200 + 1);
});

async function registerAccount(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await page.getByLabel("姓名", { exact: true }).fill("缩放布局测试");
  await page.getByLabel("邮箱", { exact: true }).fill(
    `mobile-zoom-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
  );
  await page.getByLabel("密码", { exact: true }).fill("MobileZoom123!");
  await page.getByLabel("确认密码", { exact: true }).fill("MobileZoom123!");
  await page.getByRole("button", { name: "注册并进入", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
}

test("zoomed mobile folder keeps long links inside a single readable column", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await registerAccount(page);

  await page.getByRole("button", { name: "知识文件夹", exact: true }).click();
  await page.getByRole("button", { name: "创建文件夹", exact: true }).click();
  const folder = "缩放后的思政体验课";
  await page.getByLabel("文件夹名称", { exact: true }).fill(folder);
  await page.getByRole("button", { name: "保存文件夹", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已创建");

  await page.getByRole("button", { name: "打开添加知识", exact: true }).click();
  const capture = page.getByRole("dialog", { name: "添加知识", exact: true });
  await capture.getByRole("tab", { name: "快速笔记", exact: true }).click();
  await capture.getByRole("combobox", { name: "存放文件夹", exact: true })
    .selectOption({ label: folder });
  await capture.getByLabel("资料标题", { exact: true }).fill("视频资料链接");
  await capture.getByLabel("资料内容", { exact: true }).fill(
    `视频资料链接 08 ${longUrl}（${longUrl}） - [${longUrl}]`,
  );
  await capture.getByRole("button", { name: "保存笔记", exact: true }).click();
  await expect(capture.getByRole("status")).toContainText("笔记已保存");
  await capture.getByRole("button", { name: "完成", exact: true }).click();

  await page.locator(".course-card").filter({
    has: page.getByRole("heading", { name: folder, exact: true }),
  }).getByRole("button", { name: "打开文件夹", exact: true }).click();
  await expect(page.locator(".folder-knowledge-list article")).toHaveCount(1);

  await page.setViewportSize({ width: 200, height: 568 });
  const article = page.locator(".folder-knowledge-list article").first();
  const excerpt = article.locator("p");
  await expect(excerpt).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport + 1);
  const articleBox = await article.boundingBox();
  expect(articleBox).not.toBeNull();
  expect(articleBox!.x).toBeGreaterThanOrEqual(0);
  expect(articleBox!.x + articleBox!.width).toBeLessThanOrEqual(200 + 1);
  expect(await excerpt.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);

  const screenshot = info.outputPath("mobile-zoomed-folder.png");
  await page.screenshot({ path: screenshot });
  await info.attach("手机放大后的文件夹", { path: screenshot, contentType: "image/png" });
});
