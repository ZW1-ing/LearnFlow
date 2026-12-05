import { expect, test, type Page } from "@playwright/test";
import type { AuthContext, Course, KnowledgeOverview } from "../../src/types";

const auth: AuthContext = {
  user: { id: "folder-return-user", name: "测试同学", email: "folder-return@example.com" },
  workspace: { id: "folder-return-workspace", name: "本地测试空间", role: "owner" },
};
const emptyKnowledge: KnowledgeOverview = {
  courseCount: 0,
  assetCount: 0,
  knowledgeCount: 0,
  pendingCount: 0,
  recentAssets: [],
  courses: [],
  topTags: [],
};

test.beforeEach(async ({ page }) => {
  const courses: Course[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    switch (`${route.request().method()} ${path}`) {
      case "GET /api/auth/me":
        await route.fulfill({ json: auth });
        break;
      case "GET /api/health":
        await route.fulfill({ json: { status: "ok", model_mode: "mock" } });
        break;
      case "GET /api/learners/current":
        await route.fulfill({ json: { learner: null, latestRun: null } });
        break;
      case "GET /api/knowledge/overview":
        await route.fulfill({ json: { ...emptyKnowledge, courseCount: courses.length, courses } });
        break;
      case "GET /api/courses":
        await route.fulfill({ json: { items: courses } });
        break;
      case "POST /api/courses": {
        const { title, description, color } = route.request().postDataJSON();
        const course: Course = {
          id: `folder-${courses.length + 1}`,
          title, description, color,
          assetCount: 0, knowledgeCount: 0,
          updatedAt: "2026-12-05T00:00:00Z",
        };
        courses.push(course);
        await route.fulfill({ json: course });
        break;
      }
      default:
        await route.fulfill({ status: 404 });
    }
  });

  await page.goto("/");
  await expect(homeHeading(page)).toBeVisible();
});

const homeHeading = (page: Page) =>
  page.getByRole("heading", { name: "个人知识工作台", exact: true });
const foldersHeading = (page: Page) =>
  page.getByRole("heading", { name: "知识文件夹", exact: true });
const editorHeading = (page: Page) =>
  page.getByRole("heading", { name: "创建知识文件夹", exact: true });

async function folderEditor(page: Page) {
  await expect(editorHeading(page)).toBeVisible();
  const editor = page.locator("form").filter({ has: editorHeading(page) });
  await expect(editor.getByRole("button", { name: "取消", exact: true })).toBeVisible();
  return editor;
}

test("returning from folder creation in the list leaves the list open", async ({ page }) => {
  await page.getByRole("navigation", { name: "主要导航", exact: true })
    .getByRole("button", { name: "知识文件夹", exact: true }).click();
  const opener = page.getByRole("button", { name: "创建文件夹", exact: true });
  await opener.click();

  const editor = await folderEditor(page);
  const goBack = editor.getByRole("button", { name: "返回", exact: true });
  await expect(goBack).toBeVisible();
  await goBack.click();

  await expect(editorHeading(page)).toBeHidden();
  await expect(foldersHeading(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "建立自己的知识文件夹" })).toBeVisible();
  await expect(opener).toBeFocused();
});

test("returning from folder creation started on the dashboard restores the dashboard", async ({ page }) => {
  const opener = page.getByRole("button", { name: "创建第一个文件夹", exact: true });
  await opener.click();
  const editor = await folderEditor(page);
  const goBack = editor.getByRole("button", { name: "返回", exact: true });
  await expect(goBack).toBeVisible();
  await goBack.click();

  await expect(editorHeading(page)).toBeHidden();
  await expect(homeHeading(page)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "搜索个人资料" })).toBeVisible();
  await expect(opener).toBeFocused();
});

test("returning from folder creation started in capture reopens capture", async ({ page }) => {
  await page.getByRole("button", { name: "打开添加知识" }).click();
  const capture = page.getByRole("dialog", { name: "添加知识", exact: true });
  await capture.getByRole("button", { name: "新建知识文件夹", exact: true }).click();
  await expect(capture).toBeHidden();

  const editor = await folderEditor(page);
  const goBack = editor.getByRole("button", { name: "返回添加知识", exact: true });
  await expect(goBack).toBeVisible();
  await goBack.click();

  await expect(editorHeading(page)).toBeHidden();
  await expect(homeHeading(page)).toBeVisible();
  await expect(capture).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(capture).toBeHidden();
  await expect(page.getByRole("button", { name: "打开添加知识" })).toBeFocused();
});

test("cancelling folder creation returns to the unfinished note on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "打开添加知识" }).click();
  const capture = page.getByRole("dialog", { name: "添加知识", exact: true });
  const noteMode = capture.getByRole("tab", { name: "快速笔记", exact: true });
  await noteMode.click();
  const noteTitle = capture.getByLabel("资料标题", { exact: true });
  const noteContent = capture.getByRole("textbox", { name: "资料内容", exact: true });
  await noteTitle.fill("不能丢掉的笔记");
  await noteContent.fill("我先写了待保存的内容。");

  // A confirmation, if shown, permits the navigation; the draft itself should survive it.
  page.on("dialog", (dialog) => void dialog.accept());
  await capture.getByRole("button", { name: "新建知识文件夹", exact: true }).click();
  await expect(capture).toBeHidden();
  const editor = await folderEditor(page);
  await editor.getByLabel("文件夹名称", { exact: true }).fill("尚未保存的文件夹");
  await editor.getByRole("button", { name: "取消", exact: true }).click();

  await expect(editorHeading(page)).toBeHidden();
  await expect(homeHeading(page)).toBeVisible();
  await expect(capture).toBeVisible();
  await expect(noteMode).toHaveAttribute("aria-selected", "true");
  await expect(noteTitle).toHaveValue("不能丢掉的笔记");
  await expect(noteContent).toHaveValue("我先写了待保存的内容。");
});

test("saving a folder from capture resumes the note with the new destination selected", async ({ page }) => {
  await page.getByRole("button", { name: "打开添加知识" }).click();
  const capture = page.getByRole("dialog", { name: "添加知识", exact: true });
  await capture.getByRole("tab", { name: "快速笔记", exact: true }).click();
  const noteTitle = capture.getByRole("textbox", { name: "资料标题", exact: true });
  const noteContent = capture.getByRole("textbox", { name: "资料内容", exact: true });
  await noteTitle.fill("等待归档的笔记");
  await noteContent.fill("创建文件夹后继续这一条。");
  page.on("dialog", (dialog) => void dialog.accept());
  await capture.getByRole("button", { name: "新建知识文件夹", exact: true }).click();
  const editor = await folderEditor(page);
  await editor.getByRole("textbox", { name: "文件夹名称", exact: true }).fill("课堂复习");
  await editor.getByRole("button", { name: "保存文件夹", exact: true }).click();

  await expect(editorHeading(page)).toBeHidden();
  await expect(capture).toBeVisible();
  const destination = capture.getByRole("combobox", { name: "存放文件夹" });
  await expect(destination.locator("option:checked")).toHaveText("课堂复习");
  await expect(noteTitle).toHaveValue("等待归档的笔记");
  await expect(noteContent).toHaveValue("创建文件夹后继续这一条。");
  await expect(capture.getByRole("button", { name: "保存笔记", exact: true })).toBeEnabled();
});
