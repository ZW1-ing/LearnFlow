import { expect, test } from "@playwright/test";
import type { AuthContext, KnowledgeOverview, LearningConnection } from "../../src/types";

const account: AuthContext = {
  user: { id: "qr-recovery-user", name: "扫码恢复测试", email: "qr-recovery@example.com" },
  workspace: { id: "qr-recovery-workspace", name: "测试知识空间", role: "owner" },
};
const overview: KnowledgeOverview = {
  courseCount: 0, assetCount: 0, knowledgeCount: 0, pendingCount: 0,
  recentAssets: [], courses: [], topTags: [],
};
const connection: LearningConnection = {
  id: "qr-recovery-connection", provider: "chaoxing", remoteNickname: "扫码已确认",
  status: "connected", expiresAt: "2026-12-08T08:00:00Z", lastSyncedAt: null,
  createdAt: "2026-12-07T08:00:00Z", updatedAt: "2026-12-07T08:00:00Z",
};

for (const viewport of [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }]) {
  test(`a consumed QR ticket recovers without rescanning on ${viewport.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    let connected = false;
    let loginStarts = 0;
    let polls = 0;
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const bodies: Record<string, unknown> = {
        "/api/auth/me": account,
        "/api/health": { status: "ok", model_mode: "mock" },
        "/api/learners/current": { learner: null, latestRun: null },
        "/api/knowledge/overview": overview,
        "/api/courses": { items: [] },
      };
      if (path in bodies) return route.fulfill({ json: bodies[path] });
      if (path.endsWith("/chaoxing/status")) {
        return route.fulfill({ json: { enabled: true, connection: connected ? connection : null } });
      }
      if (path.endsWith("/chaoxing/login") && request.method() === "POST") {
        loginStarts += 1;
        return route.fulfill({ status: 201, json: {
          id: "consumed-ticket", status: "pending", revision: 0,
          expiresAt: new Date(Date.now() + 300_000).toISOString(), message: null,
        } });
      }
      if (path.endsWith("/login/consumed-ticket/qr")) {
        return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="white"/></svg>' });
      }
      if (path.endsWith("/login/consumed-ticket")) {
        polls += 1;
        if (polls === 1) {
          // The server has persisted the successful login, but its one-time
          // response is lost. The next poll can only see a consumed ticket.
          connected = true;
          return route.abort("failed");
        }
        return route.fulfill({ status: 404, json: { detail: "login_not_found" } });
      }
      return route.fulfill({ status: 404, json: { detail: "not_found" } });
    });

    await page.goto("/#courses");
    const openConnector = () => page.getByRole("button", { name: "连接学习通", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "从学习通导入课程资料" });
    const readCourses = () => dialog.getByRole("button", { name: "读取课程资料", exact: true });
    const generateQr = () => dialog.getByRole("button", { name: "生成学习通二维码", exact: true });
    await openConnector();
    await generateQr().click();
    await expect(readCourses()).toBeEnabled({ timeout: 10_000 });
    await expect(dialog.getByText("扫码已确认", { exact: false })).toBeVisible();
    await expect(dialog.getByAltText("学习通扫码登录二维码")).toHaveCount(0);
    await expect(generateQr()).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await openConnector();
    await expect(readCourses()).toBeEnabled();
    await expect(generateQr()).toHaveCount(0);

    await page.reload();
    await openConnector();
    await expect(readCourses()).toBeEnabled();
    await expect(generateQr()).toHaveCount(0);
    expect(loginStarts).toBe(1);
    await page.screenshot({ path: testInfo.outputPath(`connector-recovered-${viewport.name}.png`) });
  });
}
