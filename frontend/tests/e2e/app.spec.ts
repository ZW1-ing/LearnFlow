import { expect, test } from "@playwright/test";

let userSequence = 0;

async function registerAccount(page: import("@playwright/test").Page) {
  userSequence += 1;
  const email = `e2e-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}-${userSequence}@example.com`;
  await page.goto("/");
  await page.getByText("登录你的知识空间").waitFor();
  await page.getByRole("button", { name: "创建账号" }).click();
  await page.getByLabel("姓名").fill("测试同学");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码", { exact: true }).fill("EnterprisePass123!");
  await page
    .getByLabel("确认密码", { exact: true })
    .fill("EnterprisePass123!");
  await page.getByRole("button", { name: "注册并进入" }).click();
  await page.getByText("个人知识工作台").waitFor();
  return { email, password: "EnterprisePass123!" };
}

async function navigate(page: import("@playwright/test").Page, name: string) {
  await expect(page.getByRole("navigation", { name: "主要导航", exact: true })).toBeVisible();
  const button = page.getByRole("button", { name, exact: true });
  if (!(await button.isVisible())) {
    await page.getByRole("button", { name: "更多页面" }).click();
  }
  await page.getByRole("button", { name, exact: true }).click();
}

async function createFolder(page: import("@playwright/test").Page, title: string) {
  await navigate(page, "知识文件夹");
  await page.getByRole("button", { name: "创建文件夹", exact: true }).click();
  await page.getByLabel("文件夹名称").fill(title);
  await page.getByRole("button", { name: "保存文件夹" }).click();
  await expect(page.getByRole("status")).toContainText("已创建");
}

async function addNote(
  page: import("@playwright/test").Page,
  folder: string,
  title: string,
  content: string,
) {
  await page.getByRole("button", { name: "打开添加知识" }).click();
  const capture = page.getByRole("dialog", { name: "添加知识" });
  await capture.getByRole("tab", { name: "快速笔记" }).click();
  await capture.getByRole("combobox").selectOption({ label: folder });
  await capture.getByLabel("资料标题", { exact: true }).fill(title);
  await capture.getByLabel("资料内容", { exact: true }).fill(content);
  await capture.getByLabel("标签", { exact: true }).fill("复习");
  await capture.getByRole("button", { name: "保存笔记" }).click();
  await expect(capture.getByRole("status")).toContainText("已入库");
  await capture.getByRole("button", { name: "关闭添加知识" }).click();
}

test("home page loads without missing static resources", async ({ page }) => {
  const failures: string[] = [];
  page.on("response", (response) => {
    if (
      !response.url().includes("/api/") &&
      response.status() >= 400
    ) {
      failures.push(`${response.status()} ${response.url()}`);
    }
  });

  await page.goto("/");
  await page.waitForLoadState("networkidle");

  expect(failures).toEqual([]);
});

test("personal knowledge main flow", async ({ page }) => {
  await registerAccount(page);

  await page.getByRole("button", { name: "打开添加知识" }).click();
  const dialog = page.getByRole("dialog", { name: "添加知识" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "快速笔记" }).click();
  const folderSelect = dialog.getByRole("combobox");
  const folderName = await folderSelect.locator("option").first().innerText();
  await folderSelect.selectOption({ index: 0 });
  await page.getByLabel("资料标题", { exact: true }).fill("监督学习课堂笔记");
  await page.getByLabel("资料内容", { exact: true }).fill(
    "监督学习使用带标签数据训练模型，目标是学习输入到标签的映射。",
  );
  await page.getByLabel("标签", { exact: true }).fill("机器学习,监督学习");
  await page.getByRole("button", { name: "保存笔记" }).click();
  await expect(page.getByRole("status")).toContainText("已入库");
  await page.getByRole("button", { name: "关闭添加知识" }).click();

  await page
    .getByRole("button", { name: "知识文件夹", exact: true })
    .click();
  await page.getByRole("button", { name: "打开文件夹" }).first().click();
  await expect(page.getByText("文件夹知识点")).toBeVisible();
  await expect(page.getByText("监督学习课堂笔记").first()).toBeVisible();
  await page.getByRole("button", { name: "返回知识文件夹" }).click();

  await page.getByRole("button", { name: "知识库", exact: true }).click();
  await page
    .getByPlaceholder("搜索文件夹、资料、标签或正文")
    .fill("带标签数据");
  await page.getByRole("button", { name: "搜索" }).click();
  await expect(
    page.getByText(`${folderName} · 监督学习课堂笔记`).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开来源" }).first().click();
  await expect(
    page.getByRole("heading", { name: "监督学习课堂笔记" }),
  ).toBeVisible();
  await expect(
    page.getByText(/监督学习使用带标签数据训练模型/).first(),
  ).toBeVisible();
});

test("personal sources drive generation, tutoring, plans and account recovery", async ({
  page,
}) => {
  const account = await registerAccount(page);
  const folder = "数据结构复习";
  await createFolder(page, folder);
  await addNote(page, folder, "链表",
    "链表通过指针连接节点，插入和删除不需要移动所有元素。链表适合频繁插入删除的情况。");
  await addNote(page, folder, "广度优先搜索",
    "广度优先搜索使用队列逐层遍历图，适合求无权图中的最短路径。");

  await page.getByRole("button", { name: "学习画像", exact: true }).click();
  await page.getByRole("button", { name: "建立我的学习画像" }).click();
  await expect(page.getByText("让系统先认识你")).toBeVisible();

  await page
    .getByPlaceholder("描述你的学习情况")
    .fill(
      "我零基础刚接触，大一，想完成项目，喜欢视频动画和图解，链表比较弱，每周学习6小时，希望做机器人项目。",
    );
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText("8 / 8 维画像")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "用画像生成资源" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "用画像生成资源" }).click();
  await page.getByLabel("知识来源").selectOption({ label: folder });
  await page.getByLabel("学习主题").fill("链表");
  await page.getByRole("button", { name: "生成六类资源" }).click();
  await expect(page.getByRole("tab", { name: "动画微课" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("学习资源 4/6 · 部分完成")).toBeVisible();
  await expect(page.getByText("资料摘录整理")).toBeVisible();
  await expect(page.getByText(/本次暂缺：练习题目、代码实验/)).toBeVisible();
  await expect(page.locator(".agent-timeline .spin")).toHaveCount(0);
  await page.locator(".agent-history summary").click();
  await expect(page.getByRole("list", { name: "全部智能体事件" })).toBeVisible();
  await page.locator(".agent-history summary").click();
  await expect(page.getByRole("list", { name: "全部智能体事件" })).not.toBeVisible();
  await expect(
    page.getByText("知识来源", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/数据结构复习 · 链表/).first(),
  ).toBeVisible();

  const downloadResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/resources/") &&
      response.url().endsWith("/download"),
  );
  await page.getByRole("button", { name: "下载", exact: true }).click();
  expect((await downloadResponse).status()).toBe(200);
  await expect(page.getByText("已开始下载")).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "智能生成", exact: true }).click();
  await expect(page.getByRole("tab", { name: "动画微课" })).toBeVisible();

  await page.getByRole("button", { name: "智能辅导", exact: true }).click();
  await page.getByPlaceholder("向课程知识库提问").fill("链表适合什么情况？");
  await page.getByRole("button", { name: "提问" }).click();
  await expect(page.getByText(/^根据课程资料：.*链表适合频繁插入删除/)).toBeVisible();
  await page.getByPlaceholder("向课程知识库提问").fill("量子隧穿概率怎么计算？");
  await page.getByRole("button", { name: "提问" }).click();
  await expect(page.getByText(/当前课程知识库没有足够依据/)).toBeVisible();

  await page.getByRole("button", { name: "学习计划", exact: true }).click();
  await expect(page.locator(".path-list h3", { hasText: "链表" })).toBeVisible();
  await expect(page.locator(".path-list h3", { hasText: "广度优先搜索" })).toBeVisible();
  await expect(page.locator(".path-list > li")).toHaveCount(2);
  await expect(page.getByText("当前节点")).toBeVisible();
  await page.getByRole("button", { name: "标记为完成", exact: true }).first().click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "学习计划", exact: true }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");

  await page.getByRole("button", { name: "进入学习评估" }).click();
  await expect(page.getByText("还没有可用的学习测验")).toBeVisible();
  await page.getByRole("button", { name: "生成学习测验" }).click();
  await expect(page.getByLabel("学习主题")).toHaveValue("链表");

  await navigate(page, "学习计划");
  const nextNode = page.locator(".path-list > li").filter({
    has: page.getByRole("heading", { name: /^广度优先搜索/ }),
  });
  const nextTopic = await nextNode.locator(".topic-pill").innerText();
  await nextNode.getByRole("button", { name: "查看匹配资源" }).click();
  await expect(page.getByLabel("学习主题")).toHaveValue(nextTopic);
  await expect(page.getByRole("tab", { name: "讲解文档" })).not.toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await navigate(page, "智能生成");
  await expect(page.getByLabel("学习主题")).toHaveValue(nextTopic);

  await page.getByRole("button", { name: "退出登录" }).click();
  await page.getByLabel("邮箱").fill(account.email);
  await page.getByLabel("密码", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await navigate(page, "学习画像");
  await expect(page.getByText("8 / 8 维画像")).toBeVisible();
  await navigate(page, "智能生成");
  await expect(page.getByLabel("知识来源")).toHaveValue(
    await page.getByLabel("知识来源").locator("option").filter({ hasText: folder }).getAttribute("value") ?? "",
  );
  await expect(page.getByLabel("学习主题")).toHaveValue(nextTopic);
});

test("mobile folders, uploads, tag search, deletion and learning menu work", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await registerAccount(page);
  const folder = "移动端课堂知识整理与考试复习资料文件夹";
  await createFolder(page, folder);
  await page.getByRole("button", { name: `重命名 ${folder}`, exact: true }).click();
  const renamed = `${folder}（已整理）`;
  await page.getByLabel("文件夹名称").fill(renamed);
  await page.getByRole("button", { name: "保存重命名" }).click();
  await expect(page.getByRole("status")).toContainText("已重命名");

  await page.getByRole("button", { name: "打开添加知识" }).click();
  const capture = page.getByRole("dialog", { name: "添加知识" });
  await capture.getByRole("combobox").selectOption({ label: renamed });
  await capture.getByLabel("选择资料文件").setInputFiles("tests/e2e/fixtures/network-notes.md");
  await capture.getByLabel("资料标题", { exact: true }).fill("TCP 可靠传输");
  await capture.getByLabel("标签", { exact: true }).fill("网络复习");
  await capture.getByRole("button", { name: "开始上传" }).click();
  await expect(capture.getByRole("status")).toContainText("已入库");
  await capture.getByRole("button", { name: "关闭添加知识" }).click();
  await navigate(page, "知识首页");
  await page.getByRole("button", { name: "网络复习", exact: true }).click();
  await expect(page.getByRole("button", { name: "网络复习", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "打开来源" }).first().click();
  await expect(page.getByRole("heading", { name: "TCP 可靠传输", exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "返回个人知识库" }).click();
  await navigate(page, "知识文件夹");
  await page.locator(".course-card").filter({ has: page.getByRole("heading", { name: renamed, exact: true }) })
    .getByRole("button", { name: "打开文件夹" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "删除资料 TCP 可靠传输" }).click();
  await expect(page.getByText("这个文件夹还没有资料")).toBeVisible();
  await expect(page.locator(".course-detail-meta")).toContainText("0 份资料");

  await page.getByRole("button", { name: "更多页面" }).click();
  await expect(page.getByRole("dialog", { name: "学习与工具" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "更多页面" })).toBeFocused();
  for (const name of ["学习画像", "智能生成", "学习计划", "智能辅导", "效果评估", "知识首页"]) {
    await navigate(page, name);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
  }
  expect(errors).toEqual([]);
});

for (const viewport of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
]) {
  test(`learning connector wizard works on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await registerAccount(page);
    let loginPolls = 0;
    await page.route("**/api/learning/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const fulfill = (body: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify(body),
        });

      if (path.endsWith("/learning/chaoxing/status")) {
        return fulfill({ enabled: true, connection: null });
      }
      if (path.endsWith("/learning/chaoxing/login") && request.method() === "POST") {
        return fulfill(
          {
            id: "login-e2e",
            status: "pending",
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            revision: 0,
          },
          201,
        );
      }
      if (path.endsWith("/learning/chaoxing/login/login-e2e/qr")) {
        return route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#fff"/></svg>',
        });
      }
      if (path.endsWith("/learning/chaoxing/login/login-e2e")) {
        loginPolls += 1;
        if (loginPolls === 1) {
          return fulfill({
            status: "pending",
            remoteNickname: null,
            message: null,
          });
        }
        return fulfill({
          status: "connected",
          remoteNickname: "林同学",
          message: null,
        });
      }
      if (path.endsWith("/learning/chaoxing/previews") && request.method() === "POST") {
        return fulfill(
          {
            id: "preview-e2e",
            courses: [
              {
                id: "course-e2e",
                title: "高等数学",
                teacher: "张老师",
                documents: [
                  {
                    id: "file-e2e",
                    name: "第一章.pdf",
                    extension: ".pdf",
                    sizeBytes: 2048,
                    supported: true,
                    excludedReason: null,
                  },
                ],
                videoLinks: ["https://mooc1.chaoxing.com/video/1.mp4"],
              },
            ],
            totalDocuments: 1,
            totalVideoLinks: 1,
            totalBytes: 2048,
            generatedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          },
          201,
        );
      }
      if (path.endsWith("/learning/imports") && request.method() === "POST") {
        return fulfill(
          {
            id: "job-e2e",
            previewId: "preview-e2e",
            status: "queued",
            progress: 0,
            totalItems: 2,
            completedItems: 0,
            failedItems: 0,
            skippedItems: 0,
            cancelRequested: false,
            createdAt: new Date().toISOString(),
            startedAt: null,
            finishedAt: null,
            errorCode: null,
            errorMessage: null,
          },
          201,
        );
      }
      if (path.endsWith("/learning/imports/job-e2e")) {
        return fulfill({
          job: {
            id: "job-e2e",
            previewId: "preview-e2e",
            status: "completed",
            progress: 100,
            totalItems: 2,
            completedItems: 2,
            failedItems: 0,
            skippedItems: 0,
            cancelRequested: false,
            createdAt: new Date().toISOString(),
            startedAt: new Date().toISOString(),
            finishedAt: new Date().toISOString(),
            errorCode: null,
            errorMessage: null,
          },
          items: [
            {
              id: "job-item-e2e",
              jobId: "job-e2e",
              kind: "file",
              title: "第一章.pdf",
              externalCourseId: "course-e2e",
              externalFileId: "file-e2e",
              targetCourseId: "target-e2e",
              status: "completed",
              attempts: 1,
              checksum: "abc",
              assetId: "asset-e2e",
              errorCode: null,
              errorMessage: null,
              sizeBytes: 2048,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        });
      }
      return fulfill({ detail: "not_found" }, 404);
    });

    await page
      .getByRole("button", { name: "知识文件夹", exact: true })
      .click();
    await page.getByRole("button", { name: "连接学习通" }).click();
    const dialog = page.getByRole("dialog", { name: "从学习通导入课程资料" });
    await dialog.getByRole("button", { name: "生成学习通二维码" }).click();
    await expect(dialog.getByAltText("学习通扫码登录二维码")).toBeVisible();
    await expect(dialog.getByText("选择要导入的课程")).toBeVisible({
      timeout: 10_000,
    });
    await dialog.getByRole("checkbox", { name: /高等数学/ }).check();
    await dialog.getByRole("button", { name: "下一步：设置文件夹" }).click();
    await dialog.getByRole("button", { name: "确认导入" }).click();
    await expect(
      dialog.getByRole("heading", { name: "导入完成" }),
    ).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole("button", { name: "查看导入资料" }).click();
    await expect(dialog).not.toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);
  });
}
