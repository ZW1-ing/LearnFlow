import { expect, test } from "@playwright/test";

test("an empty profile can learn directly from an owned knowledge folder", async ({ page }) => {
  test.setTimeout(60_000);
  const email = `knowledge-first-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const registered = await page.request.post("/api/auth/register", {
    data: { name: "知识库优先测试", email, password: "KnowledgeFirst123!" },
  });
  expect(registered.status()).toBe(201);
  const created = await page.request.post("/api/courses", { data: { title: "Python" } });
  expect(created.status()).toBe(201);
  const course = await created.json() as { id: string };
  for (const note of [
    { title: "列表推导式", content: "列表推导式使用 [x * 2 for x in range(3)] 生成 [0, 2, 4]。" },
    { title: "字典", content: "字典使用键值对保存内容，可以通过键读取对应的值。" },
  ]) {
    const saved = await page.request.post(`/api/courses/${course.id}/notes`, { data: note });
    expect(saved.status()).toBe(201);
  }

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "智能生成", exact: true }).click();
  await page.getByRole("button", { name: "使用知识库开始", exact: true }).click();
  await expect(page.getByLabel("知识来源")).toBeVisible();
  await page.getByLabel("知识来源").selectOption(course.id);
  await expect(page.getByLabel("学习主题")).toHaveValue("Python");
  await expect(page.getByRole("button", { name: "学习画像 可选补充", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "按整个文件夹生成", exact: true }).click();
  await expect(page.getByText("学习资源 4/6 · 部分完成", { exact: true })).toBeVisible({ timeout: 30_000 });
  const document = page.locator(".resource-panel");
  await expect(document).toContainText("资料摘录整理");
  await expect(document).toContainText("[0, 2, 4]");
  await expect(document).toContainText("字典使用键值对保存内容");
  await expect(page.getByRole("button", { name: "建立我的学习画像", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "学习计划", exact: true }).click();
  await expect(page.locator(".path-list > li")).toHaveCount(2);
  await expect(page.locator(".path-list h3", { hasText: "列表推导式" })).toBeVisible();
  await expect(page.locator(".path-list h3", { hasText: "字典" })).toBeVisible();

  await page.getByRole("button", { name: "智能辅导", exact: true }).click();
  await page.getByPlaceholder("向课程知识库提问").fill("列表推导式生成什么结果？");
  await page.getByRole("button", { name: "提问", exact: true }).click();
  await expect(page.getByText(/^根据课程资料：.*\[0, 2, 4\]/)).toBeVisible();

  await page.getByRole("button", { name: "效果评估", exact: true }).click();
  await expect(page.getByRole("heading", { name: "还没有可用的学习测验", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "生成学习测验", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "建立我的学习画像", exact: true })).toHaveCount(0);

  const state = await page.request.get("/api/learners/current");
  expect(state.ok()).toBe(true);
  const current = await state.json() as { learner: { profile: { dimensions: Record<string, unknown> } } };
  expect(current.learner.profile.dimensions).toEqual({});
});
