import { expect, test } from "@playwright/test";

test("home page loads without missing static resources", async ({ page }) => {
  const failures: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failures.push(`${response.status()} ${response.url()}`);
    }
  });

  await page.goto("/");
  await page.waitForLoadState("networkidle");

  expect(failures).toEqual([]);
});

test("complete core learner journey", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("知序 LearnFlow")).toBeVisible();
  await page.getByRole("button", { name: "以入门型学生开始" }).click();
  await expect(page.getByText(/人工智能导论 · 神经网络/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "生成个性化资源" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "首页", exact: true }).click();
  await expect(page.getByText("继续你的学习")).toBeVisible();
  await page.getByRole("button", { name: "学习画像", exact: true }).click();

  await page
    .getByPlaceholder("描述你的学习情况")
    .fill("我零基础，想完成项目，喜欢视频，每周学6小时。");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText(/已更新/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "用画像生成资源" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "用画像生成资源" }).click();

  await page.getByRole("button", { name: "生成六类资源" }).click();
  await expect(page.getByRole("tab", { name: "动画微课" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("学习资源 6/6")).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "资源工作室", exact: true }).click();
  await expect(page.getByRole("tab", { name: "动画微课" })).toBeVisible();

  await page.getByRole("button", { name: "智能辅导", exact: true }).click();
  await expect(page.getByText("当前主题：神经网络")).toBeVisible();
  await page.getByPlaceholder("向课程知识库提问").fill("什么是监督学习？");
  await page.getByRole("button", { name: "提问" }).click();
  await expect(page.getByText(/^根据课程资料：监督学习/)).toBeVisible();

  await page.getByRole("button", { name: "学习路径", exact: true }).click();
  await expect(page.getByText("建立人工智能的基本坐标系")).toBeVisible();
  await expect(page.getByText("当前节点")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "学习路径 已生成" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "进入学习评估" }).click();
  await expect(
    page.getByText("监督学习与无监督学习最关键的差别是什么？"),
  ).toBeVisible();
  await page.getByRole("button", { name: /是否使用带标签数据/ }).click();
  await page.getByRole("button", { name: /估计剩余代价以引导搜索/ }).click();
  await page.getByRole("button", { name: /^A 0$/ }).click();
  await page.getByRole("button", { name: /训练集很好但验证集明显较差/ }).click();
  await page
    .getByRole("button", { name: /配合权限控制、日志脱敏和最小数据原则/ })
    .click();
  await page.getByRole("button", { name: "提交并更新画像" }).click();
  await expect(page.getByText("掌握正在成形")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "学习评估 最近 100 分" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "返回学习工作台" }).click();
  await expect(page.getByText("继续你的学习")).toBeVisible();
  await expect(page.getByText("100 分", { exact: true })).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByText("继续你的学习")).toBeVisible();
  await expect(page.getByText("100 分", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: /林小满.*切换演示学生/ }).click();
  await expect(page.getByText("选择一位演示学生")).toBeVisible();
  await expect(page.getByText(/人工智能导论 · 神经网络/)).toHaveCount(0);
});
