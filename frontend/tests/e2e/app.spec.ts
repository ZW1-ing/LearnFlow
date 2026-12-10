import { expect, test } from "@playwright/test";
import type { LearningPreviewCourse } from "../../src/types";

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
    await page.getByRole("button", { name: "学习工具", exact: true }).click();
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
  await capture.getByRole("button", { name: "完成", exact: true }).click();
  await expect(capture).not.toBeVisible();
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

test("workspace motion follows navigation, pause and reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await registerAccount(page);
  await navigate(page, "知识首页");
  const atlas = page.locator(".knowledge-atlas");
  const animationCount = () => atlas.evaluate((svg) => svg.getAnimations({ subtree: true }).length);
  await expect.poll(animationCount).toBeGreaterThan(0);

  await page.getByRole("button", { name: "暂停动效" }).press("Space");
  await expect(page.getByRole("button", { name: "播放动效" })).toBeFocused();
  await expect.poll(animationCount).toBe(0);
  await navigate(page, "知识文件夹");
  await expect(page.getByRole("button", { name: "播放动效" })).toBeVisible();
  await expect(page.locator('.workspace-page[data-page="courses"]')).toHaveCSS("animation-name", "none");
  await page.reload();
  await expect(page).toHaveURL(/#courses$/);
  await expect(page.locator('.workspace-page[data-page="courses"]')).toBeVisible();
  const play = page.getByRole("button", { name: "播放动效" });
  await expect(play).toBeVisible();
  await navigate(page, "知识首页");
  await expect.poll(animationCount).toBe(0);
  await play.press("Enter");
  await expect.poll(animationCount).toBeGreaterThan(0);

  for (const [name, pageId] of [
    ["知识文件夹", "courses"], ["知识库", "knowledge"], ["学习画像", "profile"],
    ["智能生成", "studio"], ["学习计划", "path"], ["智能辅导", "tutor"], ["效果评估", "assessment"],
  ]) {
    await navigate(page, name);
    const view = page.locator(`.workspace-page[data-page="${pageId}"]`);
    await expect(view).toHaveCSS("animation-name", "workspace-appear");
    await expect(page.getByRole("button", { name: "暂停动效" })).toBeVisible();
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "暂停动效" })).toBeHidden();
  await expect(page.locator('.workspace-page[data-page="assessment"]')).toHaveCSS("animation-name", "none");
  await navigate(page, "知识首页");
  await expect.poll(animationCount).toBe(0);
  await expect(page.getByRole("textbox", { name: "搜索个人资料" })).toBeEditable();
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
  await dialog.getByRole("button", { name: "完成", exact: true }).click();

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

  for (const prompt of ["我想了解监督学习", "我每周只能学3小时", "我喜欢看视频"]) {
    await expect(page.getByRole("button", { name: prompt, exact: true })).toHaveCount(0);
  }
  const customAnswer = "我零基础刚接触，大一，想完成项目，喜欢视频动画和图解，链表比较弱，每周学习6小时，希望做机器人项目。";
  const profileInput = page.getByPlaceholder("直接输入你的课程、目标、基础、薄弱点和学习偏好");
  await expect(profileInput).toBeVisible();
  await profileInput.fill(customAnswer);
  await expect(profileInput).toHaveValue(customAnswer);
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText("8 / 8 维画像")).toBeVisible();
  const profileValues = page.getByRole("list", { name: "画像维度明细" });
  await expect(profileValues).toContainText("链表");
  await expect(profileValues).toContainText("每周6小时");
  await expect(profileValues).toContainText("视觉型");
  await expect(profileValues).toContainText("机器人项目");
  await expect(page.getByRole("log")).toContainText(customAnswer);
  await expect(profileInput).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "用知识库生成资源" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "用知识库生成资源" }).click();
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
  await expect(capture.getByRole("button", { name: "开始上传" })).toHaveCount(0);
  await capture.getByRole("button", { name: "完成", exact: true }).click();
  await navigate(page, "知识首页");
  await page.getByRole("button", { name: "网络复习", exact: true }).click();
  await expect(page.getByRole("button", { name: "网络复习", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "打开来源" }).first().click();
  await expect(page.getByRole("heading", { name: "TCP 可靠传输", exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "返回上一页" }).click();
  await navigate(page, "知识文件夹");
  await page.locator(".course-card").filter({ has: page.getByRole("heading", { name: renamed, exact: true }) })
    .getByRole("button", { name: "打开文件夹" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "删除资料 TCP 可靠传输" }).click();
  await expect(page.getByText("这个文件夹还没有资料")).toBeVisible();
  await expect(page.locator(".course-detail-meta")).toContainText("0 份资料");

  await page.getByRole("button", { name: "学习工具", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "学习工具" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "学习工具", exact: true })).toBeFocused();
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
  test(`an empty folder leads to real resource generation after adding a note on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await registerAccount(page);
    const folder = "智能生成启动验证";
    await createFolder(page, folder);
    await navigate(page, "智能生成");
    await page.getByRole("button", { name: "建立我的学习画像" }).click();
    await expect(page.getByText("让系统先认识你")).toBeVisible();
    await navigate(page, "智能生成");
    await page.getByLabel("知识来源").selectOption({ label: folder });
    await page.getByLabel("学习主题").fill("神经网络");
    let creationRequests = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/learners\/[^/]+\/runs$/.test(request.url())) creationRequests += 1;
    });
    await expect(page.getByLabel("生成任务状态")).toContainText("尚未启动");
    await expect(page.getByRole("button", { name: "生成六类资源" })).toBeDisabled();
    await expect(page.locator(".run-dot")).toHaveCount(0);
    await expect(page.locator(".timeline-empty .spin")).toHaveCount(0);
    expect(creationRequests).toBe(0);
    await page.getByRole("button", { name: "添加资料", exact: true }).click();
    const capture = page.getByRole("dialog", { name: "添加知识" });
    await expect(capture.getByRole("combobox").locator("option:checked")).toHaveText(folder);
    await capture.getByRole("tab", { name: "快速笔记" }).click();
    await capture.getByLabel("资料标题", { exact: true }).fill("神经网络课堂知识");
    await capture.getByLabel("资料内容").fill(
      "神经网络由输入层、隐藏层和输出层组成，神经元通过权重连接。训练神经网络时，前向传播计算预测结果，反向传播利用损失函数的梯度更新权重。\n\n神经网络通过激活函数引入非线性，可以学习复杂的输入到输出映射。使用训练集学习参数，使用验证集评估泛化，避免过拟合。",
    );
    await capture.getByRole("button", { name: "保存笔记" }).click();
    await expect(capture.getByRole("status")).toContainText("笔记已保存");
    await capture.getByRole("button", { name: "完成", exact: true }).click();
    await expect(page.getByLabel("生成任务状态")).toContainText("尚未启动");
    await expect(page.getByRole("button", { name: "生成六类资源" })).toBeEnabled();
    const accepted = page.waitForResponse((response) =>
      response.request().method() === "POST" && /\/learners\/[^/]+\/runs$/.test(response.url()),
    );
    await page.getByRole("button", { name: "生成六类资源" }).click();
    expect((await accepted).status()).toBe(202);
    await expect(page.getByText("学习资源 4/6 · 部分完成")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("tab", { name: "讲解文档" })).toBeVisible();
    await expect(page.getByRole("list", { name: "智能体运行时间线" })).toBeVisible();
    await expect(page.locator(".run-dot")).toHaveCount(0);
    await expect(page.getByRole("progressbar", { name: "学习资源生成进度" })).toHaveAttribute("aria-valuenow", "4");
    await expect(page.getByText("等待智能体启动")).toHaveCount(0);
    expect(creationRequests).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
  });

  test(`saving, continuing and retrying notes is unambiguous on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await registerAccount(page);
    const folder = "连续记录课堂笔记";
    await createFolder(page, folder);
    await page.getByRole("button", { name: "打开添加知识" }).click();
    const capture = page.getByRole("dialog", { name: "添加知识" });
    await capture.getByRole("tab", { name: "快速笔记" }).click();
    await capture.getByRole("combobox").selectOption({ label: folder });
    await capture.getByLabel("资料标题", { exact: true }).fill("第一次记录");
    await capture.getByLabel("资料内容").fill("广度优先搜索使用队列逐层遍历图。");
    await capture.getByLabel("标签", { exact: true }).fill("图论");
    await capture.getByRole("button", { name: "保存笔记" }).dblclick();
    await expect(capture.getByRole("status")).toContainText("笔记已保存");
    await expect(capture.getByRole("button", { name: "保存笔记" })).toHaveCount(0);
    await expect(capture.getByRole("button", { name: "查看资料" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false);
    await capture.getByRole("button", { name: "继续添加" }).click();
    await expect(capture.getByRole("combobox").locator("option:checked")).toHaveText(folder);
    await expect(capture.getByLabel("资料标题", { exact: true })).toHaveValue("");
    await expect(capture.getByLabel("资料内容")).toHaveValue("");
    await expect(capture.getByLabel("标签", { exact: true })).toHaveValue("");
    await expect(capture.getByRole("button", { name: "保存笔记" })).toBeDisabled();
    await capture.getByLabel("资料标题", { exact: true }).fill("第二次记录");
    await capture.getByLabel("资料内容").fill("深度优先搜索用栈或递归逐步探索图。");
    await page.route("**/api/courses/*/notes", (route) => route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "保存失败，请重试" }),
    }), { times: 1 });
    await capture.getByRole("button", { name: "保存笔记" }).click();
    await expect(capture.getByRole("alert")).toContainText("请重试");
    await expect(capture.getByLabel("资料标题", { exact: true })).toHaveValue("第二次记录");
    await capture.getByRole("button", { name: "保存笔记" }).click();
    await expect(capture.getByRole("status")).toContainText("笔记已保存");
    await capture.getByRole("button", { name: "完成", exact: true }).click();
    await expect(capture).not.toBeVisible();
    await page.locator(".course-card").filter({
      has: page.getByRole("heading", { name: folder, exact: true }),
    }).getByRole("button", { name: "打开文件夹" }).click();
    await expect(page.locator(".asset-card")).toHaveCount(2);
  });

  test(`photo preview and long content keep a return control on ${viewport.name}`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await registerAccount(page);
    const folder = "照片和长正文返回验证";
    await createFolder(page, folder);
    await page.locator(".course-card").filter({
      has: page.getByRole("heading", { name: folder, exact: true }),
    }).getByRole("button", { name: "打开文件夹" }).click();
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.dataset.photoFixture = "true";
      canvas.width = 420;
      canvas.height = 2400;
      const drawing = canvas.getContext("2d")!;
      drawing.fillStyle = "#edf5f2";
      drawing.fillRect(0, 0, 420, 2400);
      drawing.fillStyle = "#14796b";
      drawing.font = "24px sans-serif";
      for (let index = 0; index < 30; index += 1) {
        drawing.fillText(`Study note ${index + 1}`, 20, 70 + index * 75);
      }
      document.body.append(canvas);
    });
    const photoFixture = page.locator("canvas[data-photo-fixture]");
    const image = await photoFixture.screenshot();
    await photoFixture.evaluate((node) => node.remove());
    await page.getByRole("button", { name: "打开添加知识" }).click();
    const capture = page.getByRole("dialog", { name: "添加知识" });
    await capture.getByRole("tab", { name: "拍照/图片" }).click();
    await capture.getByRole("combobox").selectOption({ label: folder });
    await capture.getByLabel("从相册选择图片").setInputFiles({
      name: "long-study-photo.png",
      mimeType: "image/png",
      buffer: image,
    });
    await capture.getByLabel("图片名称 1", { exact: true }).fill("完整课堂长照片");
    const uploadResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" && /\/courses\/[^/]+\/assets$/.test(response.url()),
    );
    await capture.getByRole("button", { name: "保存图片" }).click();
    expect((await uploadResponse).status()).toBe(201);
    await expect(capture.getByRole("status")).toContainText("图片已保存");
    await expect(capture.getByRole("button", { name: "保存图片" })).toHaveCount(0);
    await expect(capture).not.toContainText(/ocr_empty|ocr_unavailable/);
    await capture.getByRole("button", { name: "查看资料" }).click();
    await expect(capture).not.toBeVisible();
    await expect(page.getByRole("heading", { name: "完整课堂长照片", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "查看原图" }).click();
    const viewer = page.getByRole("dialog", { name: "照片预览" });
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole("img", { name: "完整课堂长照片", exact: true })).toBeVisible();
    await expect(viewer.getByRole("img", { name: "完整课堂长照片", exact: true })).toHaveJSProperty("naturalWidth", 420);
    expect(context.pages()).toHaveLength(1);
    const appUrl = page.url();
    const downloadPromise = page.waitForEvent("download");
    await viewer.getByRole("button", { name: "下载图片" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("long-study-photo.png");
    expect(await download.failure()).toBeNull();
    await expect(viewer).toBeVisible();
    expect(page.url()).toBe(appUrl);
    // Scrolling the actual long image leaves its return toolbar in place.
    await viewer.locator(".asset-image-body").evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    const returnPhoto = viewer.getByRole("button", { name: "返回资料" });
    const photoBox = await returnPhoto.boundingBox();
    expect(photoBox!.y).toBeGreaterThanOrEqual(0);
    expect(photoBox!.y + photoBox!.height).toBeLessThan(viewport.height);
    await returnPhoto.click();
    await expect(viewer).not.toBeVisible();
    await expect(page.getByRole("button", { name: "查看原图" })).toBeFocused();
    await page.getByRole("button", { name: "放大查看照片" }).click();
    await page.keyboard.press("Escape");
    await expect(viewer).not.toBeVisible();
    await page.getByRole("button", { name: "返回上一页" }).click();
    await expect(page.getByRole("heading", { name: folder, exact: true })).toBeVisible();

    const longText = Array.from({ length: 90 }, (_, index) =>
      `知识段落 ${index + 1}：广度优先搜索使用队列逐层访问节点。`,
    ).join("\n\n");
    await addNote(page, folder, "长正文返回验证", longText);
    await page.locator(".asset-card").filter({
      has: page.getByRole("heading", { name: "长正文返回验证", exact: true }),
    }).getByRole("button", { name: "打开资料" }).click();
    await page.getByRole("heading", { name: "长正文返回验证", exact: true }).waitFor();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const back = page.getByRole("button", { name: "返回上一页" });
    const backBox = await back.boundingBox();
    expect(backBox!.y).toBeGreaterThanOrEqual(0);
    expect(backBox!.y + backBox!.height).toBeLessThan(viewport.height);
    await back.click();
    await expect(page.getByRole("heading", { name: folder, exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test(`course Materials automatically refresh every course and preserve all resource types on ${viewport.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await registerAccount(page);
    const oldCourse = {
      id: "old-course", title: "高等数学", teacher: "张老师", contentsLoaded: true,
      documents: [{ id: "known", name: "高数.pdf", extension: ".pdf", sizeBytes: 1024,
        supported: true, excludedReason: null }], videoLinks: [],
    };
    const unread = {
      id: "100:200", title: "C++程序设计", teacher: "袁老师", contentsLoaded: false,
      documents: [], videoLinks: [],
    };
    const empty = { ...unread, id: "empty", title: "空目录课程" };
    const failed = { ...unread, id: "failed", title: "暂时失败课程" };
    const preview = {
      id: "materials-e2e", courses: [oldCourse, empty, failed, unread], totalDocuments: 1,
      totalVideoLinks: 0, totalBytes: 1024, generatedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    };
    let remoteCourses: LearningPreviewCourse[] = preview.courses;
    let releaseCached!: () => void;
    const cachedGate = new Promise<void>((resolve) => { releaseCached = resolve; });
    const reads: string[] = [];
    let failedReads = 0;
    let importRequests = 0;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/learning/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const respond = (body: unknown, status = 200) => route.fulfill({
        status, contentType: "application/json", body: JSON.stringify(body),
      });
      if (path.endsWith("/chaoxing/status")) {
        return respond({ enabled: true, connection: { status: "connected", remoteNickname: "本地测试账号" } });
      }
      if (path.endsWith("/chaoxing/previews")) return respond(preview);
      if (path.endsWith("/documents")) {
        expect(route.request().method()).toBe("POST");
        const id = decodeURIComponent(path.split("/courses/")[1].split("/")[0]);
        reads.push(id);
        if (id === oldCourse.id) {
          await cachedGate;
          remoteCourses = remoteCourses.map((course) => course.id === id
            ? { ...oldCourse, documents: [{ ...oldCourse.documents[0], name: "高数最新课件.pdf" }] }
            : course);
        } else if (id === failed.id && failedReads++ === 0) {
          return respond({ detail: "upstream_timeout" }, 504);
        } else {
          remoteCourses = remoteCourses.map((course) => course.id !== id ? course : {
            ...course, contentsLoaded: true,
            documents: id === unread.id ? [
              { id: "link", name: "C++在线编译器", extension: ".url", sizeBytes: 0, supported: false, excludedReason: "external_link" },
              { id: "installer", name: "Dev-Cpp 5.11 TDM-GCC 4.9.2 Setup.exe", extension: ".exe", sizeBytes: 50_436_505, supported: false, excludedReason: "unsupported_file_type" },
              { id: "pdf", name: "教师课件/第一讲.pdf", extension: ".pdf", sizeBytes: 2048, supported: true, excludedReason: null },
            ] : course.documents,
          });
        }
        return respond({
          ...preview,
          totalDocuments: remoteCourses.reduce((total, course) => total + course.documents.filter((file) => file.supported).length, 0),
          courses: remoteCourses,
        });
      }
      if (path.endsWith("/learning/imports")) importRequests += 1;
      return route.fulfill({ status: 404, body: '{"detail":"not_found"}' });
    });
    await navigate(page, "知识文件夹");
    await page.getByRole("button", { name: "连接学习通" }).click();
    const dialog = page.getByRole("dialog", { name: "从学习通导入课程资料" });
    await dialog.getByRole("button", { name: "读取课程资料" }).click();
    const existing = dialog.locator(".learning-course-option").filter({ hasText: "高等数学" });
    const current = dialog.locator(".learning-course-option").filter({ hasText: "C++程序设计" });
    await existing.getByRole("checkbox", { name: "选择课程 高等数学" }).check();
    await expect.poll(() => reads).toEqual(["old-course"]);
    await expect(current).toContainText("资料尚未读取");
    await expect(current).not.toContainText("0 份可导入文档");
    await current.getByText("查看文件清单", { exact: true }).click();
    releaseCached();
    await expect.poll(() => reads).toEqual(["old-course", "empty", "failed", "100:200"]);
    await expect(current.getByText("教师课件/第一讲.pdf", { exact: true })).toBeVisible();
    await expect(current.getByText("C++在线编译器", { exact: true })).toBeVisible();
    await expect(current.getByText("Dev-Cpp 5.11 TDM-GCC 4.9.2 Setup.exe", { exact: true })).toBeVisible();
    await expect(current).toContainText("3 项资料 · 1 份可导入文档");
    await expect(current).not.toContainText("unsupported_file_type");
    await existing.getByText("查看文件清单", { exact: true }).click();
    await expect(existing.getByText("高数最新课件.pdf", { exact: true })).toBeVisible();
    await expect(existing.getByText("高数.pdf", { exact: true })).toHaveCount(0);
    const failedCourse = dialog.locator(".learning-course-option").filter({ hasText: "暂时失败课程" });
    await expect(failedCourse.getByRole("alert")).toContainText("读取学习通资料超时");
    await expect(dialog.locator(".learning-course-option").filter({ hasText: "空目录课程" })).toContainText("资料目录为空");
    await expect(dialog.getByText(/已处理 4 \/ 4 门/)).toContainText("失败 1 门");
    await dialog.getByRole("button", { name: "重试失败课程" }).click();
    await expect(failedCourse.getByRole("alert")).toHaveCount(0);
    await expect(failedCourse).toContainText("资料目录为空");
    expect(reads).toEqual(["old-course", "empty", "failed", "100:200", "failed"]);
    await expect(existing.getByRole("checkbox", { name: "选择课程 高等数学" })).toBeChecked();
    await expect(current.getByRole("checkbox", { name: "选择课程 C++程序设计" })).not.toBeChecked();
    expect(importRequests).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(await current.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`materials-${viewport.name}.png`) });
  });

  test(`learning connector wizard works on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await registerAccount(page);
    let loginPolls = 0;
    let submittedImport: unknown;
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
      if ((path.endsWith("/learning/chaoxing/previews") ||
        path.endsWith("/courses/course-e2e/documents")) && request.method() === "POST") {
        return fulfill(
          {
            id: "preview-e2e",
            courses: [
              {
                id: "course-e2e",
                title: "高等数学",
                teacher: "张老师",
                contentsLoaded: true,
                documents: [
                  {
                    id: "file-e2e",
                    name: "第一章.pdf",
                    extension: ".pdf",
                    sizeBytes: 2048,
                    supported: true,
                    excludedReason: null,
                  },
                  {
                    id: "appendix-e2e",
                    name: "附录.pdf",
                    extension: ".pdf",
                    sizeBytes: 1024,
                    supported: true,
                    excludedReason: null,
                  },
                ],
                videoLinks: ["https://mooc1.chaoxing.com/video/1.mp4"],
              },
            ],
            totalDocuments: 2,
            totalVideoLinks: 1,
            totalBytes: 3072,
            generatedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          },
          201,
        );
      }
      if (path.endsWith("/learning/imports") && request.method() === "POST") {
        submittedImport = request.postDataJSON();
        return fulfill(
          {
            id: "job-e2e",
            previewId: "preview-e2e",
            status: "queued",
            progress: 0,
            totalItems: 1,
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
            totalItems: 1,
            completedItems: 1,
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
    await dialog.getByText("查看文件清单", { exact: true }).click();
    await dialog.getByRole("checkbox", { name: "导入文件 附录.pdf" }).uncheck();
    await dialog.getByRole("checkbox", { name: "保留视频链接笔记" }).uncheck();
    await dialog.getByRole("button", { name: "下一步：设置文件夹" }).click();
    await dialog.getByRole("button", { name: "确认导入" }).click();
    await expect(
      dialog.getByRole("heading", { name: "导入完成" }),
    ).toBeVisible({ timeout: 10_000 });
    expect(submittedImport).toMatchObject({
      previewId: "preview-e2e",
      mappings: [{
        previewCourseId: "course-e2e",
        selectedDocumentIds: ["file-e2e"],
        includeVideoLinks: false,
      }],
    });
    await dialog.getByRole("button", { name: "查看导入资料" }).click();
    await expect(dialog).not.toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow).toBe(false);
  });
}
