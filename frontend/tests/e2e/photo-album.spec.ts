import { expect, test } from "@playwright/test";

test("mobile album selection saves multiple originals into a persistent personal knowledge folder", async ({ page, context }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await page.getByLabel("姓名", { exact: true }).fill("相册测试同学");
  await page.getByLabel("邮箱", { exact: true }).fill(`album-${Date.now()}@example.com`);
  await page.getByLabel("密码", { exact: true }).fill("AlbumFixture123!");
  await page.getByLabel("确认密码", { exact: true }).fill("AlbumFixture123!");
  await page.getByRole("button", { name: "注册并进入", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "知识文件夹", exact: true }).click();
  await page.getByRole("button", { name: "创建文件夹", exact: true }).click();
  await page.getByLabel("文件夹名称", { exact: true }).fill("我的手机相册知识库");
  await page.getByRole("button", { name: "保存文件夹", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已创建");
  await page.getByRole("button", { name: "打开添加知识", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "添加知识", exact: true });
  await dialog.getByRole("tab", { name: "拍照/图片", exact: true }).click();
  await dialog.getByRole("combobox", { name: "存放文件夹", exact: true })
    .selectOption({ label: "我的手机相册知识库" });
  const picker = dialog.getByLabel("从相册选择图片", { exact: true });
  await expect(picker).not.toHaveAttribute("capture");
  await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.dataset.albumFixture = "true";
    canvas.style.cssText = "position:fixed;top:0;left:0;z-index:1000";
    canvas.width = 160;
    canvas.height = 100;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#c3e8d4";
    ctx.fillRect(0, 0, 160, 100);
    ctx.fillStyle = "#14664a";
    ctx.fillRect(20, 20, 70, 30);
    document.body.appendChild(canvas);
  });
  const imageFixture = page.locator("canvas[data-album-fixture]");
  const buffer = await imageFixture.screenshot();
  await imageFixture.evaluate(node => node.remove());
  const files = ["手机课堂照片一.png", "手机课堂照片二.png"].map(name => ({
    name, mimeType: "image/png", buffer,
  }));
  const choosing = page.waitForEvent("filechooser");
  await dialog.getByText("从手机相册选择", { exact: true }).click();
  const chooser = await choosing;
  expect(chooser.isMultiple()).toBe(true);
  await chooser.setFiles(files);
  const selected = dialog.getByRole("list", { name: "已选择的照片", exact: true });
  await expect(selected.getByRole("listitem")).toHaveCount(2);
  for (const image of await selected.locator("img").all()) {
    await expect(image).toHaveJSProperty("naturalWidth", 160);
  }
  await dialog.getByLabel("图片名称 1", { exact: true }).fill("手机课堂板书一");
  await dialog.getByLabel("图片名称 2", { exact: true }).fill("手机课堂板书二");
  const screenshot = info.outputPath("mobile-album-selected.png");
  await page.screenshot({ path: screenshot, fullPage: true });
  await info.attach("手机相册选择", { path: screenshot, contentType: "image/png" });
  const saved: {
    id: string; courseId: string; title: string; originalName: string; fileAvailable: boolean;
  }[] = [];
  page.on("response", async response => {
    if (response.request().method() === "POST" && /\/courses\/[^/]+\/assets$/.test(response.url())) {
      expect(response.status()).toBe(201);
      saved.push(await response.json());
    }
  });
  await dialog.getByRole("button", { name: "保存图片（2 张）", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("2 张图片已保存", { timeout: 30_000 });
  await expect.poll(() => saved.length).toBe(2);
  expect(saved.map(asset => asset.originalName)).toEqual(files.map(file => file.name));
  expect(saved.map(asset => asset.title)).toEqual([
    "手机课堂板书一", "手机课堂板书二",
  ]);
  expect(saved.every(asset => asset.fileAvailable)).toBe(true);
  await dialog.getByRole("button", { name: "查看 手机课堂板书二", exact: true }).click();
  await expect(page.getByRole("heading", { name: "手机课堂板书二", exact: true })).toBeVisible();
  await expect(page.locator(".asset-source-image")).toHaveJSProperty("naturalWidth", 160);
  await page.reload();
  for (const asset of saved) {
    const detail = await context.request.get(`/api/assets/${asset.id}`);
    expect(detail.ok()).toBe(true);
    expect(await detail.json()).toMatchObject({ originalName: asset.originalName, fileAvailable: true });
    const original = await context.request.get(`/api/assets/${asset.id}/file`);
    expect(original.ok()).toBe(true);
    expect(await original.body()).toEqual(files[0].buffer);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
});
