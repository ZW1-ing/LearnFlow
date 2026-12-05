import { expect, test, type Locator, type Page } from "@playwright/test";
import type { AssetDetail } from "../../src/types";

async function registerAccount(page: Page) {
  const email = `material-upload-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await page.getByLabel("姓名", { exact: true }).fill("上传测试同学");
  await page.getByLabel("邮箱", { exact: true }).fill(email);
  await page.getByLabel("密码", { exact: true }).fill("MaterialUploadFixture123!");
  await page.getByLabel("确认密码", { exact: true }).fill("MaterialUploadFixture123!");
  await page.getByRole("button", { name: "注册并进入", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
}

async function chooseTestImage(picker: Locator, name: string, mimeType: string) {
  await picker.evaluate(async (element, format) => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 80;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#edf5ec";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#175739";
    ctx.fillRect(12, 12, 56, 24);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format.mimeType));
    if (!blob || blob.type !== format.mimeType) throw new Error(`Could not create ${format.mimeType} fixture`);
    const chosen = new DataTransfer();
    chosen.items.add(new File([blob], format.name, { type: blob.type }));
    (element as HTMLInputElement).files = chosen.files;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, { name, mimeType });
}

test("default materials picker accepts PNG, JPEG and WebP alongside documents", async ({ page }) => {
  await registerAccount(page);
  await page.getByRole("navigation", { name: "主要导航", exact: true })
    .getByRole("button", { name: "知识文件夹", exact: true }).click();
  await page.getByRole("button", { name: "创建文件夹", exact: true }).click();
  const folder = "同一入口上传的资料";
  await page.getByLabel("文件夹名称", { exact: true }).fill(folder);
  await page.getByRole("button", { name: "保存文件夹", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已创建");

  const capture = page.getByRole("dialog", { name: "添加知识", exact: true });
  const picker = capture.getByLabel("选择资料文件", { exact: true });
  const openDefaultPicker = async () => {
    await page.getByRole("button", { name: "打开添加知识" }).click();
    await expect(picker).toBeVisible();
  };
  await openDefaultPicker();

  // Synthetic file selection bypasses the native picker filter; assert the filter as well.
  const accept = await picker.evaluate((element) => (element as HTMLInputElement).accept);
  const accepted = accept.toLowerCase().split(",").map((value) => value.trim());
  for (const [ext, mime] of [
    [".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".webp", "image/webp"],
  ]) {
    expect(accepted.some((value) => [ext, mime, "image/*"].includes(value)),
      `${ext} must be selectable in the default picker (accept=${accept})`).toBe(true);
  }
  expect(accepted.some((value) => [".md", "text/markdown", "text/*"].includes(value))).toBe(true);

  const fixtures = [
    { name: "study-note.png", mimeType: "image/png", title: "课堂照片 PNG", kind: "image" },
    { name: "study-note.jpg", mimeType: "image/jpeg", title: "课堂照片 JPEG", kind: "image" },
    { name: "study-note.webp", mimeType: "image/webp", title: "课堂照片 WebP", kind: "image" },
    { name: "network-notes.md", title: "课堂文字笔记", kind: "file" },
  ] as const;

  for (const [index, fixture] of fixtures.entries()) {
    const { name, title, kind } = fixture;
    if (index > 0) await openDefaultPicker();
    await capture.getByRole("combobox", { name: "存放文件夹" }).selectOption({ label: folder });
    if (kind === "image") await chooseTestImage(picker, name, fixture.mimeType);
    else await picker.setInputFiles(`tests/e2e/fixtures/${name}`);
    await capture.getByLabel("资料标题", { exact: true }).fill(title);
    const upload = page.waitForResponse((response) =>
      response.request().method() === "POST" && /\/courses\/[^/]+\/assets$/.test(response.url()),
    );
    await capture.getByRole("button", { name: /^(开始上传|保存图片)$/ }).click();
    const response = await upload;
    expect(response.status()).toBe(201);
    const saved = await response.json() as AssetDetail;
    expect(saved).toMatchObject({ kind, title, originalName: name, fileAvailable: true });

    const detail = page.waitForResponse((value) =>
      value.request().method() === "GET" && new URL(value.url()).pathname === `/api/assets/${saved.id}`,
    );
    await capture.getByRole("button", { name: "查看资料", exact: true }).click();
    const reopened = await detail;
    expect(reopened.ok()).toBe(true);
    expect(await reopened.json()).toMatchObject({ kind, originalName: name });
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    if (kind === "image") {
      await page.getByRole("button", { name: "查看原图", exact: true }).click();
      const preview = page.getByRole("dialog", { name: "照片预览", exact: true });
      await expect(preview.getByRole("img", { name: title, exact: true }))
        .toHaveJSProperty("naturalWidth", 120);
      await preview.getByRole("button", { name: "返回资料", exact: true }).click();
    } else {
      await expect(page.getByText(/TCP/, { exact: false }).first()).toBeVisible();
    }
    await page.getByRole("button", { name: "返回上一页", exact: true }).click();
  }
});
