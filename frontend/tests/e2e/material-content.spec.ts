import { expect, test, type Page, type TestInfo } from "@playwright/test";

const fixtures = decodeURIComponent(new URL(
  "../../../.superpowers/sdd/2026-12-09-material-fetch/browser-fixtures/",
  import.meta.url,
).pathname);

const viewports = [
  { name: "desktop", width: 1440, height: 1050 },
  { name: "mobile", width: 390, height: 844 },
];

async function registerAndCreateFolder(page: Page, folder: string) {
  await page.goto("/");
  await page.getByText("登录你的知识空间").waitFor();
  await page.getByRole("button", { name: "创建账号" }).click();
  await page.getByLabel("姓名").fill("原内容验证");
  await page.getByLabel("邮箱").fill(`material-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`);
  await page.getByLabel("密码", { exact: true }).fill("SyntheticMaterial123!");
  await page.getByLabel("确认密码", { exact: true }).fill("SyntheticMaterial123!");
  await page.getByRole("button", { name: "注册并进入" }).click();
  await page.getByText("个人知识工作台").waitFor();
  await page.getByRole("button", { name: "知识文件夹", exact: true }).click();
  await page.getByRole("button", { name: "创建文件夹", exact: true }).click();
  await page.getByLabel("文件夹名称").fill(folder);
  await page.getByRole("button", { name: "保存文件夹", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已创建");
}

async function uploadAndOpen(page: Page, folder: string, name: string, title: string, image = false) {
  await page.getByRole("button", { name: "打开添加知识" }).click();
  const dialog = page.getByRole("dialog", { name: "添加知识" });
  await dialog.getByRole("tab", { name: image ? "拍照/图片" : "上传文件", exact: true }).click();
  await dialog.getByRole("combobox").selectOption({ label: folder });
  await dialog.getByLabel(image ? "从相册选择图片" : "选择资料文件", { exact: true }).setInputFiles(`${fixtures}/${name}`);
  await dialog.getByLabel(image ? "图片名称 1" : "资料标题", { exact: true }).fill(title);
  const uploaded = page.waitForResponse((response) =>
    response.request().method() === "POST" && /\/courses\/[^/]+\/assets$/.test(response.url()),
  );
  await dialog.getByRole("button", { name: image ? "保存图片" : "开始上传", exact: true }).click();
  const response = await uploaded;
  expect(response.status()).toBe(201);
  const asset = await response.json() as { id: string; content: string; error: string | null; fileAvailable: boolean };
  expect(asset.fileAvailable).toBe(true);
  await dialog.getByRole("button", { name: "查看资料", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".asset-detail-hero").getByRole("heading", { name: title, exact: true })).toBeVisible();
  return asset;
}

async function assertNoPageOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport + 2);
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await info.attach(name, { path, contentType: "image/png" });
}

for (const viewport of viewports) {
  test(`DOCX and PPTX show original paragraphs tables and loaded images on ${viewport.name}`, async ({ page, context }, info) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const folder = `原始办公文档-${viewport.name}`;
    await registerAndCreateFolder(page, folder);

    for (const kind of ["DOCX", "PPTX"] as const) {
      const extension = kind.toLowerCase();
      const asset = await uploadAndOpen(page, folder, `rich-material.${extension}`, `${kind} 完整原内容`);
      const preview = page.getByRole("region", { name: "原内容预览", exact: true });
      await expect(preview.getByText(kind === "DOCX" ? "DOCX 原文段落：图片与表格应显示在正文预览中。" : "PPTX 原始课件正文", { exact: true })).toBeVisible();
      await expect(preview.locator("table").getByText(`${kind} 原始表格`, { exact: true })).toBeVisible();
      const image = preview.locator("img").first();
      await image.scrollIntoViewIfNeeded();
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const imageUrl = await image.getAttribute("src");
      expect(imageUrl).toContain(`/api/assets/${asset.id}/file/preview/media/`);
      const media = await context.request.get(imageUrl!);
      expect(media.status()).toBe(200);
      expect(media.headers()["content-type"]).toContain("image/png");
      expect(media.headers()["x-content-type-options"]).toBe("nosniff");
      await assertNoPageOverflow(page);
      await capture(page, info, `${extension}-${viewport.name}`);
      await page.getByRole("button", { name: "返回上一页", exact: true }).click();
    }
    expect(errors).toEqual([]);
  });

  test(`scanned PDF and standalone image retain usable originals on ${viewport.name}`, async ({ page, context }, info) => {
    await page.setViewportSize(viewport);
    const folder = `扫描与图片-${viewport.name}`;
    await registerAndCreateFolder(page, folder);
    const asset = await uploadAndOpen(page, folder, "scanned-material.pdf", "扫描 PDF 完整原页");
    expect(asset.content.trim()).toBe("");
    expect(asset.error).toBe("no_extractable_text");
    const frame = page.getByTitle("原始 PDF 预览", { exact: true });
    await expect(frame).toBeVisible();
    const source = new URL((await frame.getAttribute("src"))!, page.url());
    expect(source.pathname).toBe(`/api/assets/${asset.id}/file`);
    expect(source.searchParams.get("inline")).toBe("true");
    const inline = await context.request.get(source.href);
    expect(inline.status()).toBe(200);
    expect(inline.headers()["content-type"]).toContain("application/pdf");
    expect(inline.headers()["content-disposition"]).toMatch(/^inline\b/);
    expect((await inline.body()).subarray(0, 5).toString()).toBe("%PDF-");
    const download = await context.request.get(`/api/assets/${asset.id}/file`);
    expect(download.status()).toBe(200);
    expect(download.headers()["content-disposition"]).toMatch(/^attachment\b/);
    expect(await download.body()).toEqual(await inline.body());
    await assertNoPageOverflow(page);
    await capture(page, info, `scanned-pdf-${viewport.name}`);
    await page.getByRole("button", { name: "返回上一页", exact: true }).click();

    await uploadAndOpen(page, folder, "source-diagram.png", "完整示意图片", true);
    const picture = page.locator(".asset-source-image");
    await picture.scrollIntoViewIfNeeded();
    await expect(picture).toBeVisible();
    await expect(picture).toHaveJSProperty("naturalWidth", 960);
    await page.getByRole("button", { name: "查看原图", exact: true }).click();
    const viewer = page.getByRole("dialog", { name: "照片预览", exact: true });
    await expect(viewer.getByRole("img", { name: "完整示意图片", exact: true })).toHaveJSProperty("naturalWidth", 960);
    await expect(viewer.getByRole("button", { name: "返回资料", exact: true })).toBeVisible();
    await assertNoPageOverflow(page);
    await capture(page, info, `source-image-${viewport.name}`);
    await viewer.getByRole("button", { name: "返回资料", exact: true }).click();
    await expect(viewer).not.toBeVisible();
  });
}
