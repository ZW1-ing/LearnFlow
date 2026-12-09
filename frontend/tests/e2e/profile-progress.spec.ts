import { expect, test } from "@playwright/test";

test("a partial learner profile does not pin the workspace to profile completion", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建账号", exact: true }).click();
  await page.getByLabel("姓名", { exact: true }).fill("画像进度测试");
  await page.getByLabel("邮箱", { exact: true }).fill(
    `profile-progress-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
  );
  await page.getByLabel("密码", { exact: true }).fill("ProfileProgress123!");
  await page.getByLabel("确认密码", { exact: true }).fill("ProfileProgress123!");
  await page.getByRole("button", { name: "注册并进入", exact: true }).click();
  await expect(page.getByRole("heading", { name: "个人知识工作台", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "学习画像", exact: true }).click();
  await page.getByRole("button", { name: "建立我的学习画像", exact: true }).click();
  const input = page.getByPlaceholder("直接输入你的课程、目标、基础、薄弱点和学习偏好");
  await input.fill("没有学习目标");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.getByText("1 / 8 维画像")).toBeVisible();

  await expect(page.getByRole("button", { name: "学习画像 1/8 项", exact: true })).toBeVisible();
  await expect(page.getByText("画像待完善")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /下一步：生成个性化资源/ })).toBeVisible();
  await expect(page.getByText("完善学习画像")).toHaveCount(0);

  const values = page.getByRole("list", { name: "画像维度明细" });
  await expect(values).toContainText("暂无明确目标");
  await input.fill("先修知识很差");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.getByText("2 / 8 维画像")).toBeVisible();
  await expect(values).toContainText("基础较弱");
  await expect(values.locator('[data-known="false"]').filter({ hasText: "当前薄弱点" }))
    .toBeVisible();
});
