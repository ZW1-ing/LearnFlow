import { expect, test, type Page } from "@playwright/test";
import type { AuthContext, Course, KnowledgeAsset, KnowledgeOverview } from "../../src/types";

const account: AuthContext = {
  user: { id: "ui-motion-user", name: "林同学", email: "ui-motion@example.com" },
  workspace: { id: "ui-motion-workspace", name: "林同学的知识空间", role: "owner" },
};

const courses: Course[] = ["人工智能基础", "设计思维与方法", "数据结构", "英语阅读笔记"].map((title, index) => ({
  id: `ui-course-${index}`, title, description: "把课堂资料和思考收在一起。", color: "mint",
  assetCount: index + 2, knowledgeCount: (index + 2) * 3, updatedAt: "2026-12-07T08:00:00Z",
}));

const assets: KnowledgeAsset[] = ["神经网络课堂笔记", "设计过程与用户研究", "二叉树遍历复习提纲"].map((title, index) => ({
  id: `ui-asset-${index}`, courseId: courses[index].id, courseTitle: courses[index].title,
  kind: index === 1 ? "file" : "note", title, originalName: null, mimeType: null, status: "ready",
  summary: "回顾课堂中的关键知识点与学习思路。", content: "课堂学习记录。", tags: ["课堂笔记"],
  knowledgeCount: 3, error: null, createdAt: "2026-12-07T08:00:00Z", updatedAt: "2026-12-07T08:00:00Z",
}));

const overview: KnowledgeOverview = {
  courseCount: courses.length, assetCount: 14, knowledgeCount: 42, pendingCount: 0,
  courses, recentAssets: assets, topTags: ["课堂笔记", "期末复习", "人工智能"],
};

declare global {
  interface Window { uiMotionStarts: string[]; uiMotionTransitions: string[]; }
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    window.uiMotionStarts = [];
    window.uiMotionTransitions = [];
    document.addEventListener("animationstart", (event) => {
      if (event.pseudoElement) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.matches(".knowledge-stats article")) window.uiMotionStarts.push("stat");
      if (target.matches(".theme-dialog[open]")) window.uiMotionStarts.push("theme");
    });
    document.addEventListener("transitionrun", (event) => {
      if (event.target instanceof Element && event.target.matches(".recent-asset-list > button")) {
        window.uiMotionTransitions.push(event.propertyName);
      }
    });
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const bodies: Record<string, unknown> = {
      "/api/auth/me": account,
      "/api/health": { status: "ok", model_mode: "mock" },
      "/api/learners/current": { learner: null, latestRun: null },
      "/api/knowledge/overview": overview,
      "/api/courses": { items: courses },
      "/api/knowledge/assets": { items: assets, total: assets.length },
    };
    await route.fulfill(path in bodies ? { json: bodies[path] } : { status: 404 });
  });
});

const starts = (page: Page, kind: string) =>
  page.evaluate((name) => window.uiMotionStarts.filter((entry) => entry === name).length, kind);

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
  await expect(page.locator(".knowledge-stats article")).toHaveCount(4);
}

test("grouped entry motion respects pause, reload and reduced motion", async ({ page }) => {
  await ready(page);
  await expect.poll(() => starts(page, "stat")).toBe(4);
  await page.getByRole("button", { name: "暂停动效", exact: true }).click();
  await expect(page.locator(".app-shell")).toHaveAttribute("data-motion", "paused");
  await expect.poll(() => page.locator(".app-shell").evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);

  await page.reload();
  await expect(page.locator(".knowledge-stats article")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "播放动效", exact: true })).toBeVisible();
  expect(await starts(page, "stat")).toBe(0);

  await page.getByRole("button", { name: "播放动效", exact: true }).click();
  await expect.poll(() => starts(page, "stat")).toBe(4);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "暂停动效", exact: true })).toBeHidden();
  await expect.poll(() => page.locator(".app-shell").evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(page.getByRole("textbox", { name: "搜索个人资料" })).toBeEditable();
  await expect(page.locator(".knowledge-course-row").first()).toBeVisible();
});

test("card hover feedback stops moving when motion is disabled", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);
  const card = page.locator(".knowledge-course-row").first();
  const position = () => card.evaluate((node) => getComputedStyle(node).translate);
  await card.hover();
  await expect.poll(position).not.toBe("none");
  await page.getByRole("button", { name: "暂停动效", exact: true }).click();
  await card.hover();
  await expect.poll(position).toBe("none");
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "播放动效", exact: true }).click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await card.hover();
  await expect.poll(position).toBe("none");
});

test("theme dialog entry honors motion preference and returns keyboard focus", async ({ page }) => {
  await ready(page);
  const trigger = page.getByRole("button", { name: "主题设置", exact: true });
  const dialog = page.getByRole("dialog", { name: "主题设置", exact: true });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect.poll(() => starts(page, "theme")).toBe(1);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.getByRole("button", { name: "暂停动效", exact: true }).click();
  await trigger.click();
  await expect(dialog).toBeVisible();
  expect(await starts(page, "theme")).toBe(1);
  expect(await dialog.evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("reduced motion prevents legacy card transitions while preserving hover feedback", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ready(page);
  const card = page.locator(".recent-asset-list > button").first();
  const background = await card.evaluate((node) => getComputedStyle(node).backgroundColor);
  await card.hover();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await page.evaluate(() => window.uiMotionTransitions)).toEqual([]);
  expect(await card.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(background);
  await expect(card).toBeVisible();
});
