import { expect, test, type Page } from "@playwright/test";
import type { AuthContext, KnowledgeOverview } from "../../src/types";

const account: AuthContext = {
  user: { id: "theme-test-user", name: "测试同学", email: "theme-test@example.com" },
  workspace: { id: "theme-test-workspace", name: "本地测试空间", role: "owner" },
};

const knowledge: KnowledgeOverview = {
  courseCount: 0,
  assetCount: 0,
  knowledgeCount: 0,
  pendingCount: 0,
  recentAssets: [],
  courses: [],
  topTags: [],
};

test.beforeEach(async ({ page }) => {
  let signedIn = false;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    switch (`${route.request().method()} ${path}`) {
      case "GET /api/auth/me":
        await route.fulfill(signedIn ? { json: account } : { status: 401 });
        break;
      case "POST /api/auth/login":
        signedIn = true;
        await route.fulfill({ json: account });
        break;
      case "POST /api/auth/logout":
        signedIn = false;
        await route.fulfill({ status: 204 });
        break;
      case "GET /api/health":
        await route.fulfill({ json: { status: "ok", model_mode: "mock" } });
        break;
      case "GET /api/learners/current":
        await route.fulfill({ json: { learner: null, latestRun: null } });
        break;
      case "GET /api/knowledge/overview":
        await route.fulfill({ json: knowledge });
        break;
      case "GET /api/courses":
        await route.fulfill({ json: { items: [] } });
        break;
      default:
        await route.fulfill({ status: 404 });
    }
  });
});

const themeButton = (page: Page) =>
  page.getByRole("button", { name: "主题设置", exact: true });
const themeDialog = (page: Page) =>
  page.getByRole("dialog", { name: "主题设置", exact: true });
const themeOption = (page: Page, name: string) =>
  themeDialog(page).getByRole("radio", { name, exact: true });

async function openThemeSettings(page: Page) {
  const trigger = themeButton(page);
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  const dialog = themeDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeThemeSettings(page: Page) {
  await page.keyboard.press("Escape");
  await expect(themeDialog(page)).toBeHidden();
  await expect(themeButton(page)).toBeFocused();
}

test("explicit theme applies across authentication and reload", async ({ page }) => {
  // Verify a light OS preference does not change the default.
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  await openThemeSettings(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(themeOption(page, "深色")).toBeChecked();
  await themeOption(page, "浅色").click();
  await expect(themeOption(page, "浅色")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await closeThemeSettings(page);

  await page.reload();
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByLabel("邮箱", { exact: true }).fill(account.user.email);
  await page.getByLabel("密码", { exact: true }).fill("LocalThemeFixture123!");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const workspace = page.locator(".app-shell");
  const lightBackground = await workspace.evaluate((node) => getComputedStyle(node).backgroundColor);
  await openThemeSettings(page);
  await expect(themeOption(page, "浅色")).toBeChecked();
  await themeOption(page, "深色").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => workspace.evaluate((node) => getComputedStyle(node).backgroundColor))
    .not.toBe(lightBackground);
  await closeThemeSettings(page);

  await page.reload();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await openThemeSettings(page);
  await expect(themeOption(page, "深色")).toBeChecked();
});

test("system theme follows live preference changes and keeps its selection", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  await openThemeSettings(page);
  await themeOption(page, "跟随系统").click();
  await expect(themeOption(page, "跟随系统")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await closeThemeSettings(page);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await openThemeSettings(page);
  await expect(themeOption(page, "跟随系统")).toBeChecked();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(themeOption(page, "跟随系统")).toBeChecked();
});

test("the saved palette applies before the application module runs", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  await openThemeSettings(page);
  await themeOption(page, "浅色").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const entryPoints = await page.locator('script[type="module"][src]').evaluateAll((scripts) =>
    scripts.map((script) => (script as HTMLScriptElement).src),
  );
  expect(entryPoints.length).toBeGreaterThan(0);
  await page.route((url) => entryPoints.includes(url.href), (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("theme settings fit the login and workspace at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();

  const assertFits = async () => {
    await expect(themeButton(page)).toHaveCount(1);
    const control = await themeButton(page).boundingBox();
    expect(control).not.toBeNull();
    expect(control!.x).toBeGreaterThanOrEqual(0);
    expect(control!.x + control!.width).toBeLessThanOrEqual(320);
    const dialog = await openThemeSettings(page);
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(320);
    for (const name of ["浅色", "深色", "跟随系统"]) {
      await expect(themeOption(page, name)).toBeVisible();
    }
    await closeThemeSettings(page);
  };

  await assertFits();
  await page.getByLabel("邮箱", { exact: true }).fill(account.user.email);
  await page.getByLabel("密码", { exact: true }).fill("LocalThemeFixture123!");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
  await assertFits();
});
