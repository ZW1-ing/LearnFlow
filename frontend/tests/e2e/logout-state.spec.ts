import { expect, test } from "@playwright/test";

for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`logout hides private information and clears the other tab on ${viewport.name}`, async ({ context, page }) => {
    await page.setViewportSize(viewport);
    let signedIn = true;
    let finishLogout!: () => void;
    const logoutResponse = new Promise<void>((resolve) => { finishLogout = resolve; });
    const identity = {
      user: { id: "logout-user", name: "退出验证同学", email: "logout@example.test" },
      workspace: { id: "logout-workspace", name: "退出验证的个人空间", role: "owner" },
    };
    const folder = {
      id: "logout-folder", title: "退出前的私有文件夹", description: "测试资料",
      color: "#14634b", assetCount: 0, knowledgeCount: 0, updatedAt: "2026-12-08T00:00:00Z",
    };
    const learner = {
      id: "logout-learner", name: identity.user.name, course_id: "ai-intro", persona_id: null,
      profile: { dimensions: {}, mastery: {} },
    };
    await context.route("**/api/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/api/auth/logout" && route.request().method() === "POST") {
        await logoutResponse;
        signedIn = false;
        await route.fulfill({ status: 204 });
        return;
      }
      if (pathname === "/api/auth/me") {
        await route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? identity : { detail: "authentication_required" } });
        return;
      }
      const fixtures: Record<string, unknown> = {
        "/api/health": { status: "ok", model_mode: "mock" },
        "/api/learners/current": { learner, latestRun: null },
        "/api/knowledge/overview": {
          courseCount: 1, assetCount: 0, knowledgeCount: 0, pendingCount: 0,
          recentAssets: [], courses: [folder], topTags: [],
        },
        "/api/courses": { items: [folder] },
      };
      if (pathname in fixtures) await route.fulfill({ json: fixtures[pathname] });
      else await route.fulfill({ status: 404, json: { detail: "not_found" } });
    });

    await page.goto("/");
    const otherTab = await context.newPage();
    await otherTab.setViewportSize(viewport);
    await otherTab.goto("/");
    for (const tab of [page, otherTab]) {
      await expect(tab.getByRole("button", { name: "退出验证同学 我的学习画像" })).toBeVisible();
      await expect(tab.getByRole("button", { name: /退出前的私有文件夹/ })).toBeVisible();
    }
    const learningBeforeLogout = await page.evaluate(() => {
      localStorage.setItem("learnflow_profile_chat:logout-learner", JSON.stringify([{ role: "student", text: "私有学习目标" }]));
      localStorage.setItem("learnflow_tutor:logout-learner:sample:default", JSON.stringify({ turns: [], question: "私有提问" }));
      localStorage.setItem("learnflow_assessment:logout-learner:sample", JSON.stringify({ answers: { q1: 1 }, result: null }));
      localStorage.setItem("learnflow.theme", "light");
      localStorage.setItem("learnflow.dashboard.motion", "paused");
      localStorage.setItem("unrelated.keep", "preserved");
      return [
        "learnflow_workspace:logout-user",
        "learnflow_profile_chat:logout-learner",
        "learnflow_tutor:logout-learner:sample:default",
        "learnflow_assessment:logout-learner:sample",
      ].map((key) => localStorage.getItem(key));
    });
    expect(learningBeforeLogout.every((value) => value !== null)).toBe(true);

    try {
      await page.getByRole("button", { name: "退出登录", exact: true }).click();
      await expect(page.getByRole("button", { name: "退出验证同学 我的学习画像" })).toBeHidden();
      await expect(page.getByRole("button", { name: /退出前的私有文件夹/ })).toBeHidden();
    } finally {
      finishLogout();
    }
    for (const tab of [page, otherTab]) {
      await expect(tab.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
      await expect(tab.getByText(identity.user.name, { exact: true })).toBeHidden();
      await expect(tab.getByRole("button", { name: /退出前的私有文件夹/ })).toBeHidden();
    }
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => (
      /^learnflow_learner(:|$)/.test(key)
    )))).toEqual([]);
    expect(await page.evaluate(() => [
      "learnflow_workspace:logout-user",
      "learnflow_profile_chat:logout-learner",
      "learnflow_tutor:logout-learner:sample:default",
      "learnflow_assessment:logout-learner:sample",
    ].map((key) => localStorage.getItem(key)))).toEqual(learningBeforeLogout);
    expect(await page.evaluate(() => [
      localStorage.getItem("learnflow.theme"),
      localStorage.getItem("learnflow.dashboard.motion"),
      localStorage.getItem("unrelated.keep"),
    ])).toEqual(["light", "paused", "preserved"]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
    await expect(page.getByRole("button", { name: "退出登录", exact: true })).toBeHidden();
  });
}

test("logout revokes the real browser session and reload keeps the login page", async ({ page, context }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await page.getByLabel("姓名", { exact: true }).fill("退出流程验证");
  await page.getByLabel("邮箱", { exact: true }).fill(`logout-${Date.now()}@example.test`);
  await page.getByLabel("密码", { exact: true }).fill("LogoutTestPass123!");
  await page.getByLabel("确认密码", { exact: true }).fill("LogoutTestPass123!");
  await page.getByRole("button", { name: "注册并进入", exact: true }).click();
  await expect(page.getByRole("button", { name: "退出流程验证 我的学习画像" })).toBeVisible();
  expect((await context.request.get("/api/auth/me")).status()).toBe(200);
  const oldSession = (await context.cookies()).find((cookie) => cookie.name === "learnflow_session");
  expect(Boolean(oldSession)).toBe(true);

  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === "learnflow_session")).toBe(false);
  expect((await context.request.get("/api/auth/me")).status()).toBe(401);
  expect((await context.request.get("/api/auth/me", {
    headers: { Cookie: `learnflow_session=${oldSession!.value}` },
  })).status()).toBe(401);
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录你的知识空间" })).toBeVisible();
  await expect(page.getByText("退出流程验证", { exact: true })).toBeHidden();
});
