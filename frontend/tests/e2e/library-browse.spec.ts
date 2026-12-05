import { expect, test } from "@playwright/test";
import type { AssetDetail } from "../../src/types";

const folderTitle = "知识库浏览测试文件夹";
const oldPdf = "最早归档的课堂 PDF";
const oldText = "早期字符串专题讲义";
const oldNote = "早期课堂笔记";
const photo = "没有文字的课堂照片";
const tag = "字符串专题";
const keyword = "前缀数组";
const extraTitles = ["最近归档一", "最近归档二", "最近归档三", "最近归档四"];
const titles = [oldPdf, oldText, oldNote, photo, ...extraTitles];

test("knowledge library browses all stored materials before searching and after clearing filters", async ({ page }) => {
  await page.goto("/");
  const signup = await page.request.post("/api/auth/register", {
    data: {
      name: "知识库测试同学",
      email: `browse-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      password: "LibraryBrowseFixture123!",
    },
  });
  expect(signup.ok()).toBe(true);
  const created = await page.request.post("/api/courses", { data: { title: folderTitle } });
  expect(created.ok()).toBe(true);
  const { id: courseId } = await created.json() as { id: string };

  const uploads = await page.evaluate(async (fixture) => {
    async function upload(title: string, file: File, tags = "") {
      const body = new FormData();
      body.set("file", file);
      body.set("title", title);
      body.set("tags", tags);
      const response = await fetch(`/api/courses/${fixture.courseId}/assets`, { method: "POST", body });
      if (!response.ok) throw new Error(`Fixture upload ${title} returned ${response.status}`);
      return response.json() as Promise<AssetDetail>;
    }

    // Minimal, valid one-page PDF containing selectable text.
    const stream = "BT /F1 12 Tf 25 100 Td (Early course material) Tj ET";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 220 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ];
    let pdf = "%PDF-1.4\n";
    const offsets = [0];
    for (const [index, object] of objects.entries()) {
      offsets.push(pdf.length);
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = pdf.length;
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
    pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const pdfAsset = await upload(fixture.oldPdf, new File([pdf], "old-lesson.pdf", { type: "application/pdf" }));
    await upload(fixture.oldText, new File([`这是讲义中的${fixture.keyword}示例。`], "earlier.txt", { type: "text/plain" }), fixture.tag);

    async function note(title: string, content: string) {
      const response = await fetch(`/api/courses/${fixture.courseId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, content }),
      });
      if (!response.ok) throw new Error(`Fixture note ${title} returned ${response.status}`);
    }
    await note(fixture.oldNote, `另一份笔记也提到${fixture.keyword}，但没有专题标签。`);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#edf5f1";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not generate the blank PNG fixture");
    const pngAsset = await upload(fixture.photo, new File([png], "no-text.png", { type: "image/png" }));
    for (const [index, title] of fixture.extraTitles.entries()) await note(title, `普通课程记录 ${index + 1}。`);
    return { pdfAsset, pngAsset };
  }, { courseId, oldPdf, oldText, oldNote, keyword, tag, photo, extraTitles });
  expect(uploads.pdfAsset).toMatchObject({ kind: "file", status: "ready" });
  expect(uploads.pngAsset).toMatchObject({ kind: "image", status: "ready_image_only", knowledgeCount: 0 });

  await page.reload();
  await page.getByRole("navigation", { name: "主要导航", exact: true })
    .getByRole("button", { name: "知识库", exact: true }).click();
  const browse = page.getByRole("region", { name: "全部资料", exact: true });
  const asset = (title: string) => browse.getByRole("button", { name: `打开资料：${title}`, exact: true });
  await expect(browse).toBeVisible();
  for (const title of titles) await expect(asset(title)).toBeVisible();

  await asset(oldPdf).click();
  await expect(page.getByRole("heading", { name: oldPdf, exact: true })).toBeVisible();
  await expect(page.getByText("Early course material", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "返回上一页", exact: true }).click();
  for (const title of titles) await expect(asset(title)).toBeVisible();
  await expect(asset(oldPdf)).toBeFocused();

  const query = page.getByRole("textbox", { name: "搜索知识库", exact: true });
  await query.fill(keyword);
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  const results = page.getByRole("region", { name: "搜索结果", exact: true });
  await expect(results.getByText(`${folderTitle} · ${oldText}`, { exact: true })).toBeVisible();
  await expect(results.getByText(`${folderTitle} · ${oldNote}`, { exact: true })).toBeVisible();
  const tagButton = page.getByRole("button", { name: tag, exact: true });
  await tagButton.click();
  await expect(tagButton).toHaveAttribute("aria-pressed", "true");
  await expect(results.getByText(`${folderTitle} · ${oldText}`, { exact: true })).toBeVisible();
  await expect(results.getByText(`${folderTitle} · ${oldNote}`, { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: /^(查看全部资料|清除筛选)$/ }).first().click();
  await expect(query).toHaveValue("");
  await expect(tagButton).toHaveAttribute("aria-pressed", "false");
  for (const title of titles) await expect(asset(title)).toBeVisible();
});
