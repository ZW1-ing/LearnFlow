import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import LearningConnectorDialog from "../src/components/LearningConnectorDialog";
import type { Course, LearningImportPreview, LearningPreviewCourse } from "../src/types";

const existingCourse: Course = {
  id: "existing-course",
  title: "高等数学",
  description: "已有高数资料",
  color: "#e25d3f",
  assetCount: 2,
  knowledgeCount: 9,
  updatedAt: "2026-11-22T10:00:00Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openMaterialsPreview(
  courses: LearningPreviewCourse[],
  read: (url: string, preview: LearningImportPreview, init?: RequestInit) => Promise<Response>,
  localCourses: Course[] = [],
) {
  const now = new Date().toISOString();
  const preview = {
    id: "queued-preview", courses, totalDocuments: 0, totalVideoLinks: 0, totalBytes: 0,
    generatedAt: now, expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/chaoxing/status")) return json({
      enabled: true, connection: {
        id: "sample-connection", provider: "chaoxing", status: "connected",
        remoteNickname: "示例账号", expiresAt: preview.expiresAt, lastSyncedAt: null,
        createdAt: now, updatedAt: now,
      },
    });
    if (url.endsWith("/chaoxing/previews")) return json(preview);
    return read(url, preview, init);
  }));
  const onClose = vi.fn();
  const onImported = vi.fn();
  const props = { courses: localCourses, onClose, onImported };
  const view = render(<LearningConnectorDialog open {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "读取课程资料" }));
  await screen.findByText("选择要导入的课程");
  return { ...view, preview, props };
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((finish) => { resolve = finish; });
  return { promise, resolve };
}

function articleFor(title: string) {
  return screen.getByText(title, { selector: "strong" }).closest("article")!;
}

function mappingFor(title: string) {
  return screen.getByRole("combobox", { name: `${title} 导入方式` }).closest<HTMLElement>(".learning-mapping-row")!;
}

async function expandCourse(article: HTMLElement) {
  const details = article.querySelector("details")!;
  await act(async () => {
    const toggled = new Promise((resolve) => details.addEventListener("toggle", resolve, { once: true }));
    details.open = true;
    await toggled;
  });
}

test("import submits only the files and link note the user selected", async () => {
  const document = { id: "one", name: "复习资料.pdf", extension: ".pdf", sizeBytes: 2048, supported: true, excludedReason: null };
  const course: LearningPreviewCourse = {
    id: "selective", title: "附件选择课程", teacher: "",
    documents: [
      document,
      { ...document, id: "two", name: "不需要的讲义.pdf" },
      { ...document, id: "unavailable", name: "未开放下载.docx", extension: ".docx", supported: false, excludedReason: "download_not_allowed" },
    ],
    videoLinks: ["https://mooc1.chaoxing.com/course/1"],
  };
  let submitted: unknown;
  await openMaterialsPreview([course], async (url, preview, init) => {
    if (url.endsWith("/documents")) return json({ ...preview, totalDocuments: 3, totalVideoLinks: 1, totalBytes: 4096 });
    if (url.endsWith("/learning/imports")) {
      submitted = JSON.parse(String(init?.body));
      return json({ detail: "stop_after_payload" }, 422);
    }
    return json({ detail: "not_found" }, 404);
  });
  const article = articleFor(course.title);
  expect(await screen.findByText(/1 \/ 1 门资料已读取 · 2 份可导入文档/)).toBeVisible();
  fireEvent.click(within(article).getByRole("checkbox", { name: `选择课程 ${course.title}` }));
  await expandCourse(article);
  expect(within(article).getByRole("checkbox", { name: "导入文件 复习资料.pdf" })).toBeChecked();
  expect(within(article).queryByRole("checkbox", { name: /未开放下载/ })).not.toBeInTheDocument();
  fireEvent.click(within(article).getByRole("checkbox", { name: "导入文件 复习资料.pdf" }));
  fireEvent.click(within(article).getByRole("checkbox", { name: "导入文件 不需要的讲义.pdf" }));
  fireEvent.click(within(article).getByRole("checkbox", { name: "保留视频链接笔记" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  expect(screen.getByText(/没有选中可导入的文档或视频链接/)).toBeVisible();
  expect(submitted).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  const returnedArticle = articleFor(course.title);
  await expandCourse(returnedArticle);
  fireEvent.click(within(returnedArticle).getByRole("checkbox", { name: "导入文件 复习资料.pdf" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  await waitFor(() => expect(submitted).toEqual({
    previewId: "queued-preview",
    mappings: [{
      previewCourseId: course.id, mode: "new", folderTitle: course.title,
      selectedDocumentIds: ["one"], includeVideoLinks: false,
    }],
  }));
});

test("an expired preview at import prompts the user to read the current account's courses", async () => {
  const course: LearningPreviewCourse = {
    id: "old-course", title: "旧会话课程", teacher: "", videoLinks: [],
    documents: [{ id: "handout", name: "讲义.pdf", extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null }],
  };
  await openMaterialsPreview([course], async (url, preview) => {
    if (url.endsWith("/documents")) return json(preview);
    return json({ detail: "session_expired" }, 403);
  });
  await screen.findByText(/1 \/ 1 门资料已读取/);
  fireEvent.click(screen.getByRole("checkbox", { name: `选择课程 ${course.title}` }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  expect(await screen.findByText(/学习通会话已过期/)).toBeVisible();
  expect(await screen.findByRole("button", { name: "读取课程资料" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "确认导入" })).not.toBeInTheDocument();
});

test("automatically reads every course sequentially, keeps failures visible, and retries only failed courses on request", async () => {
  const empty: LearningPreviewCourse = { id: "empty", title: "空目录课程", teacher: "", documents: [], videoLinks: [], contentsLoaded: false };
  const failed: LearningPreviewCourse = { ...empty, id: "failed", title: "暂时失败课程" };
  const populated: LearningPreviewCourse = { ...empty, id: "populated", title: "有资料课程" };
  const document = { id: "pdf", name: "第三门课资料.pdf", extension: ".pdf", sizeBytes: 2048, supported: true, excludedReason: null };
  const requested: string[] = [];
  const firstRead = deferredResponse();
  const lastRead = deferredResponse();
  const { preview, props } = await openMaterialsPreview([empty, failed, populated], async (url, original) => {
    const id = url.split("/courses/")[1].split("/")[0];
    requested.push(id);
    if (id === "empty") return firstRead.promise;
    if (id === "populated") return lastRead.promise;
    if (requested.filter((course) => course === "failed").length === 1) {
      return json({ detail: "upstream_timeout" }, 504);
    }
    return json({
      ...original, totalDocuments: 1,
      courses: [{ ...empty, contentsLoaded: true }, { ...failed, contentsLoaded: true }, { ...populated, contentsLoaded: true, documents: [document] }],
    });
  });
  await waitFor(() => expect(requested).toEqual(["empty"]));
  expect(articleFor(empty.title)).toHaveTextContent("正在读取课程资料");
  expect(articleFor(failed.title)).toHaveTextContent("等待读取");
  expect(within(articleFor(empty.title)).getByRole("checkbox", { name: /^选择课程 / })).toBeDisabled();

  await act(async () => {
    firstRead.resolve(json({ ...preview, courses: [{ ...empty, contentsLoaded: true }, failed, populated] }));
  });
  await waitFor(() => expect(requested).toEqual(["empty", "failed", "populated"]));
  expect(articleFor(empty.title)).toHaveTextContent("资料目录为空");
  expect(within(articleFor(failed.title)).getByRole("alert")).toHaveTextContent("读取学习通资料超时");
  expect(within(articleFor(failed.title)).getByRole("button", { name: "重试读取" })).toBeEnabled();
  expect(articleFor(populated.title)).toHaveTextContent("正在读取课程资料");

  await act(async () => {
    lastRead.resolve(json({
      ...preview, totalDocuments: 1,
      courses: [{ ...empty, contentsLoaded: true }, failed, { ...populated, contentsLoaded: true, documents: [document] }],
    }));
  });
  await expandCourse(articleFor(populated.title));
  expect(within(articleFor(populated.title)).getByText(document.name)).toBeVisible();
  expect(screen.getByText(/已处理 3 \/ 3 门/)).toHaveTextContent("失败 1 门");
  expect(within(articleFor(populated.title)).getByRole("checkbox", { name: /^选择课程 / })).not.toBeChecked();
  await expandCourse(articleFor(failed.title));
  expect(requested).toEqual(["empty", "failed", "populated"]);
  expect(within(articleFor(failed.title)).getByRole("alert")).toBeVisible();
  expect(props.onImported).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "重试失败课程" }));
  await waitFor(() => expect(requested).toEqual(["empty", "failed", "populated", "failed"]));
  await waitFor(() => expect(within(articleFor(failed.title)).queryByRole("alert")).not.toBeInTheDocument());
  expect(articleFor(failed.title)).toHaveTextContent("资料目录为空");
  expect(screen.queryByRole("button", { name: "重试失败课程" })).not.toBeInTheDocument();
});

test("expansion does not duplicate the automatic queue and manual refreshes wait behind active reads", async () => {
  const first: LearningPreviewCourse = { id: "100:200", title: "课程 A", teacher: "甲老师", documents: [], videoLinks: [], contentsLoaded: false };
  const second: LearningPreviewCourse = { id: "101:201", title: "课程 B", teacher: "乙老师", documents: [], videoLinks: [], contentsLoaded: false };
  const requested: string[] = [];
  const firstRead = deferredResponse();
  const secondRead = deferredResponse();
  const { preview } = await openMaterialsPreview([first, second], async (url, original) => {
    if (url.includes("/100%3A200/")) {
      requested.push("A");
      return requested.length === 1 ? firstRead.promise : json({
        ...original, courses: [{ ...first, contentsLoaded: true }, { ...second, contentsLoaded: true }],
      });
    }
    requested.push("B");
    return secondRead.promise;
  });
  await waitFor(() => expect(requested).toEqual(["A"]));
  await expandCourse(articleFor(first.title));
  await expandCourse(articleFor(second.title));
  expect(requested).toEqual(["A"]);
  await act(async () => {
    firstRead.resolve(json({ ...preview, courses: [{ ...first, contentsLoaded: true }, second] }));
  });
  await waitFor(() => expect(requested).toEqual(["A", "B"]));
  fireEvent.click(within(articleFor(first.title)).getByRole("button", { name: "刷新资料" }));
  expect(requested).toEqual(["A", "B"]);
  expect(articleFor(first.title)).toHaveTextContent("等待读取");
  await act(async () => {
    secondRead.resolve(json({ ...preview, courses: [{ ...first, contentsLoaded: true }, { ...second, contentsLoaded: true }] }));
  });
  await waitFor(() => expect(requested).toEqual(["A", "B", "A"]));
  expect(await within(articleFor(second.title)).findByText("此课程的资料目录为空")).toBeVisible();
  expect(articleFor(second.title)).not.toHaveTextContent("资料尚未读取");
});

test("a successful empty response from a legacy backend is marked loaded and is not automatically read twice", async () => {
  const course: LearningPreviewCourse = { id: "100:200", title: "空目录课程", teacher: "老师", documents: [], videoLinks: [], contentsLoaded: false };
  let calls = 0;
  await openMaterialsPreview([course], async (_url, preview) => {
    calls++;
    return json({ ...preview, courses: [{ id: course.id, title: course.title, teacher: course.teacher, documents: [], videoLinks: [] }] });
  });
  const article = articleFor(course.title);
  await waitFor(() => expect(calls).toBe(1));
  expect(await within(article).findByText("此课程的资料目录为空")).toBeInTheDocument();
  expect(article.textContent).not.toContain("资料尚未读取");
  await expandCourse(article);
  await waitFor(() => expect(within(article).getByRole("button", { name: "刷新资料" })).toBeEnabled());
  expect(calls).toBe(1);
});

test("automatically refreshes cached Materials and preserves selections and edited folder mappings", async () => {
  const previous = {
    id: "remote-existing", title: "高等数学", teacher: "张老师", contentsLoaded: true,
    documents: [{ id: "known", name: "高数.pdf", extension: ".pdf", sizeBytes: 1024,
      supported: true, excludedReason: null }], videoLinks: [],
  };
  const unread = {
    id: "100:200", title: "C++程序设计", teacher: "袁老师", contentsLoaded: false,
    documents: [], videoLinks: [],
  };
  const cachedRead = deferredResponse();
  const unreadRead = deferredResponse();
  const requested: string[] = [];
  const { preview } = await openMaterialsPreview([previous, unread], async (url) => {
    requested.push(url);
    return url.includes("/remote-existing/") ? cachedRead.promise : unreadRead.promise;
  }, [existingCourse]);
  const oldCourse = articleFor(previous.title);
  const newCourse = articleFor(unread.title);
  await waitFor(() => expect(requested).toHaveLength(1));
  expect(requested[0]).toContain("/remote-existing/documents");
  fireEvent.click(within(oldCourse).getByRole("checkbox", { name: /^选择课程 / }));
  expect(within(newCourse).getByText(/资料尚未读取/)).toBeInTheDocument();
  expect(newCourse.textContent).not.toMatch(/0\s*份可导入文档/);
  expect(within(oldCourse).getByRole("checkbox", { name: /^选择课程 / })).toBeChecked();
  await expandCourse(newCourse);
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  fireEvent.change(screen.getByRole("combobox", { name: "高等数学 导入方式" }), { target: { value: "new" } });
  fireEvent.change(screen.getByRole("textbox", { name: "高等数学 新文件夹名称" }), { target: { value: "我的最新高数资料" } });
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  const refreshed = {
    ...previous, documents: [{ ...previous.documents[0], id: "new", name: "最新高数.pdf" }],
  };
  await act(async () => { cachedRead.resolve(json({ ...preview, courses: [refreshed, unread] })); });
  await waitFor(() => expect(requested).toHaveLength(2));
  expect(requested[1]).toContain("/100%3A200/documents");
  await act(async () => { unreadRead.resolve(json({
    ...preview, totalDocuments: 2, totalVideoLinks: 1,
    courses: [refreshed, { ...unread, contentsLoaded: true, videoLinks: ["https://example.com/lecture.mp4"], documents: [
      { id: "link", name: "C++在线编译器", extension: ".url", sizeBytes: 0, supported: false, excludedReason: "external_link" },
      { id: "installer", name: "Dev-Cpp Setup.exe", extension: ".exe", sizeBytes: 50_436_505, supported: false, excludedReason: "unsupported_file_type" },
      { id: "pdf", name: "教师课件/第一讲.pdf", extension: ".pdf", sizeBytes: 2048, supported: true, excludedReason: null },
    ] }],
  })); });
  await waitFor(() => expect(screen.getByRole("button", { name: "确认导入" })).toBeEnabled());
  expect(screen.getByRole("textbox", { name: "高等数学 新文件夹名称" })).toHaveValue("我的最新高数资料");
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  await expandCourse(articleFor(unread.title));
  const updatedCourse = articleFor(unread.title);
  expect(within(updatedCourse).getByText("教师课件/第一讲.pdf")).toBeVisible();
  expect(within(updatedCourse).getByText("C++在线编译器")).toBeVisible();
  expect(within(updatedCourse).getByText("Dev-Cpp Setup.exe")).toBeVisible();
  expect(within(updatedCourse).getByText("https://example.com/lecture.mp4")).toBeVisible();
  expect(updatedCourse).toHaveTextContent("4 项资料 · 1 份可导入文档");
  expect(updatedCourse).not.toHaveTextContent("unsupported_file_type");
  await expandCourse(articleFor(previous.title));
  expect(within(articleFor(previous.title)).getByText("最新高数.pdf")).toBeVisible();
  expect(within(articleFor(previous.title)).queryByText("高数.pdf")).not.toBeInTheDocument();
  expect(within(articleFor(previous.title)).getByRole("checkbox", { name: /^选择课程 / })).toBeChecked();
  expect(within(updatedCourse).getByRole("checkbox", { name: /^选择课程 / })).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  expect(screen.getByRole("textbox", { name: "高等数学 新文件夹名称" })).toHaveValue("我的最新高数资料");
  expect(requested).toHaveLength(2);
});

test.each(["success", "failure"])("closing and reopening rejects a stale course %s even when preview and course IDs are reused", async (outcome) => {
  const first: LearningPreviewCourse = { id: "first", title: "课程 A", teacher: "", documents: [], videoLinks: [], contentsLoaded: false };
  const second: LearningPreviewCourse = { ...first, id: "second", title: "课程 B" };
  const staleRead = deferredResponse();
  const currentRead = deferredResponse();
  const requested: string[] = [];
  const { preview, props, rerender } = await openMaterialsPreview([first, second], async (url, original) => {
    const id = url.split("/courses/")[1].split("/")[0];
    requested.push(id);
    if (requested.length === 1) return staleRead.promise;
    if (requested.length === 2) return currentRead.promise;
    return json({ ...original, courses: [{ ...first, contentsLoaded: true }, { ...second, contentsLoaded: true }] });
  });
  await waitFor(() => expect(requested).toEqual(["first"]));
  fireEvent.click(screen.getByRole("button", { name: "关闭学习通导入" }));
  expect(props.onClose).toHaveBeenCalledOnce();
  rerender(<LearningConnectorDialog open={false} {...props} />);
  rerender(<LearningConnectorDialog open {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "读取课程资料" }));
  await waitFor(() => expect(requested).toEqual(["first", "first"]));
  await act(async () => {
    staleRead.resolve(outcome === "failure" ? json({ detail: "session_expired" }, 403) : json({
      ...preview,
      courses: [{ ...first, title: "不应显示的旧课程", contentsLoaded: true }, second],
    }));
  });
  expect(screen.queryByText("不应显示的旧课程")).not.toBeInTheDocument();
  expect(screen.queryByText(/学习通会话已过期/)).not.toBeInTheDocument();
  expect(articleFor(first.title)).toHaveTextContent("正在读取课程资料");
  expect(requested).toEqual(["first", "first"]);
  await act(async () => {
    currentRead.resolve(json({ ...preview, courses: [{ ...first, contentsLoaded: true }, second] }));
  });
  await waitFor(() => expect(requested).toEqual(["first", "first", "second"]));
  expect(articleFor(second.title)).toHaveTextContent("资料目录为空");
});

test.each([
  ["session_expired", 403, "学习通会话已过期"],
  ["verification_required", 403, "额外身份验证"],
  ["preview_not_found", 404, "课程预览已过期"],
  ["rate_limit_exceeded", 429, "读取次数已达上限"],
])("stops the remaining queue after %s instead of requesting every remaining course", async (code, status, message) => {
  const first: LearningPreviewCourse = { id: "first", title: "课程 A", teacher: "", documents: [], videoLinks: [], contentsLoaded: false };
  const second: LearningPreviewCourse = { ...first, id: "second", title: "课程 B" };
  const requested: string[] = [];
  await openMaterialsPreview([first, second], async (url) => {
    requested.push(url);
    return json({ detail: code }, status);
  });
  expect(await within(articleFor(first.title)).findByRole("alert")).toHaveTextContent(message);
  expect(screen.getByText(/读取已暂停/)).toHaveTextContent(message);
  expect(articleFor(second.title)).toHaveTextContent("等待读取");
  const retry = within(articleFor(first.title)).getByRole("button", { name: "重试读取" });
  if (status === 429) expect(retry).toBeEnabled();
  else expect(retry).toBeDisabled();
  await expandCourse(articleFor(second.title));
  expect(requested).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /^返回$/ }));
  expect(await screen.findByRole("button", { name: "读取课程资料" })).toBeEnabled();
});

test("a mismatched preview response stops the queue and cannot replace the current courses", async () => {
  const first: LearningPreviewCourse = { id: "first", title: "课程 A", teacher: "", documents: [], videoLinks: [], contentsLoaded: false };
  const second: LearningPreviewCourse = { ...first, id: "second", title: "课程 B" };
  const requested: string[] = [];
  await openMaterialsPreview([first, second], async (url, preview) => {
    requested.push(url);
    return json({ ...preview, id: "wrong-preview" });
  });
  expect(await within(articleFor(first.title)).findByRole("alert")).toHaveTextContent("读取结果与当前课程不一致");
  expect(screen.getByText(/读取已暂停/)).toBeInTheDocument();
  expect(requested).toHaveLength(1);
  expect(articleFor(second.title)).toBeInTheDocument();
});

test("a failed cached refresh keeps the original resources and selection visible as outdated until an explicit retry", async () => {
  const cached: LearningPreviewCourse = {
    id: "cached", title: "缓存课程", teacher: "", contentsLoaded: true, videoLinks: [],
    documents: [{ id: "old", name: "上次的课件.pdf", extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null }],
  };
  const next: LearningPreviewCourse = { id: "next", title: "下一门课程", teacher: "", contentsLoaded: false, videoLinks: [], documents: [] };
  const cachedRead = deferredResponse();
  const requested: string[] = [];
  const { props } = await openMaterialsPreview([cached, next], async (url, preview) => {
    const id = url.split("/courses/")[1].split("/")[0];
    requested.push(id);
    if (requested.length === 1) return cachedRead.promise;
    return json({
      ...preview,
      courses: [
        requested.length > 2
          ? { ...cached, documents: [{ ...cached.documents[0], id: "latest", name: "最新课件.pdf" }] }
          : cached,
        { ...next, contentsLoaded: true },
      ],
    });
  });
  await waitFor(() => expect(requested).toEqual(["cached"]));
  fireEvent.click(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / }));
  await act(async () => { cachedRead.resolve(json({ detail: "upstream_timeout" }, 504)); });
  await waitFor(() => expect(requested).toEqual(["cached", "next"]));
  await expandCourse(articleFor(cached.title));
  expect(articleFor(cached.title)).toHaveTextContent("刷新失败，缓存资料可能已过期");
  expect(within(articleFor(cached.title)).getByRole("alert")).toHaveTextContent("读取学习通资料超时");
  expect(within(articleFor(cached.title)).getByText("上次的课件.pdf")).toBeVisible();
  expect(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / })).toBeChecked();
  expect(props.onImported).not.toHaveBeenCalled();
  fireEvent.click(within(articleFor(cached.title)).getByRole("button", { name: "重试读取" }));
  expect(await within(articleFor(cached.title)).findByText("最新课件.pdf")).toBeVisible();
  expect(articleFor(cached.title)).not.toHaveTextContent("可能已过期");
  expect(within(articleFor(cached.title)).queryByRole("alert")).not.toBeInTheDocument();
  expect(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / })).toBeChecked();
  expect(requested).toEqual(["cached", "next", "cached"]);
});

test.each([false, true])("mapping blocks a selected failed cached refresh until its retry succeeds (another selected course: %s)", async (selectOther) => {
  const cached: LearningPreviewCourse = {
    id: "selected-cache", title: "高等数学", teacher: "", contentsLoaded: true, videoLinks: [],
    documents: [{ id: "old", name: "旧课件.pdf", extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null }],
  };
  const other: LearningPreviewCourse = { ...cached, id: "other", title: "其他课程" };
  const latest = { ...cached, documents: [{ ...cached.documents[0], id: "latest", name: "最新课件.pdf" }] };
  const firstRead = deferredResponse();
  const otherRead = deferredResponse();
  const retryRead = deferredResponse();
  const requested: string[] = [];
  const imports: Array<{ previewId: string; mappings: Array<{ previewCourseId: string; mode: string; folderTitle?: string }> }> = [];
  const { preview } = await openMaterialsPreview([cached, other], async (url, _original, init) => {
    if (url.endsWith("/learning/imports")) {
      imports.push(JSON.parse(String(init?.body)));
      return json({
        id: "mapping-job", previewId: "queued-preview", status: "completed", progress: 100,
        totalItems: 1, completedItems: 1, failedItems: 0, skippedItems: 0, cancelRequested: false,
        createdAt: new Date().toISOString(), startedAt: null, finishedAt: null, errorCode: null, errorMessage: null,
      });
    }
    const id = url.split("/courses/")[1].split("/")[0];
    requested.push(id);
    return id === "other" ? otherRead.promise : requested.length === 1 ? firstRead.promise : retryRead.promise;
  }, [existingCourse]);
  fireEvent.click(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / }));
  if (selectOther) fireEvent.click(within(articleFor(other.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  expect(mappingFor(cached.title)).toHaveTextContent("正在读取课程资料");
  if (selectOther) expect(mappingFor(other.title)).toHaveTextContent("等待读取");
  fireEvent.change(screen.getByRole("combobox", { name: "高等数学 导入方式" }), { target: { value: "new" } });
  fireEvent.change(screen.getByRole("textbox", { name: "高等数学 新文件夹名称" }), { target: { value: "最新课件归档" } });
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();

  await act(async () => { firstRead.resolve(json({ detail: "upstream_timeout" }, 504)); });
  await waitFor(() => expect(requested).toEqual(["selected-cache", "other"]));
  expect(within(mappingFor(cached.title)).getByRole("alert")).toHaveTextContent("读取学习通资料超时");
  expect(mappingFor(cached.title)).toHaveTextContent("刷新失败，缓存资料可能已过期");
  await act(async () => { otherRead.resolve(json({ ...preview, courses: [cached, other] })); });
  await screen.findByText(/已处理 2 \/ 2 门/);
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  expect(screen.getByText(/所选课程尚未取得最新资料/)).toHaveTextContent("返回上一步取消选择");
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  expect(imports).toEqual([]);
  expect(screen.getByRole("textbox", { name: "高等数学 新文件夹名称" })).toHaveValue("最新课件归档");

  fireEvent.click(within(mappingFor(cached.title)).getByRole("button", { name: "重试读取" }));
  await waitFor(() => expect(requested).toEqual(["selected-cache", "other", "selected-cache"]));
  expect(mappingFor(cached.title)).toHaveTextContent("正在读取课程资料");
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  await act(async () => { retryRead.resolve(json({ ...preview, courses: [latest, other] })); });
  expect(mappingFor(cached.title)).toHaveTextContent("1 项资料 · 1 份可导入文档");
  expect(within(mappingFor(cached.title)).queryByRole("alert")).not.toBeInTheDocument();
  expect(mappingFor(cached.title)).not.toHaveTextContent("可能已过期");
  expect(screen.getByRole("textbox", { name: "高等数学 新文件夹名称" })).toHaveValue("最新课件归档");
  expect(screen.getByRole("button", { name: "确认导入" })).toBeEnabled();
  expect(imports).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  await waitFor(() => expect(imports).toHaveLength(1));
  expect(imports[0].previewId).toBe("queued-preview");
  expect(imports[0].mappings).toHaveLength(selectOther ? 2 : 1);
  expect(imports[0].mappings[0]).toMatchObject({
    previewCourseId: "selected-cache", mode: "new", folderTitle: "最新课件归档",
  });
});

test.each([
  {
    name: "empty", documents: [], videoLinks: [], importable: false, state: "资料目录为空",
  },
  {
    name: "unsupported-only",
    documents: [{ id: "unsupported", name: "工具.exe", extension: ".exe", sizeBytes: 1024, supported: false, excludedReason: "unsupported_file_type" }],
    videoLinks: [], importable: false, state: "1 项资料 · 0 份可导入文档",
  },
  {
    name: "video-only", documents: [], videoLinks: ["https://example.com/latest.mp4"],
    importable: true, state: "1 项资料 · 0 份可导入文档",
  },
])("mapping uses the selected course's latest $name contents rather than its cache or unselected resources", async ({ documents, videoLinks, importable, state }) => {
  const cached: LearningPreviewCourse = {
    id: "selected-cache", title: "所选课程", teacher: "", contentsLoaded: true, videoLinks: [],
    documents: [{ id: "old", name: "旧课件.pdf", extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null }],
  };
  const other: LearningPreviewCourse = { ...cached, id: "other", title: "未选课程" };
  const refreshed = { ...cached, documents, videoLinks };
  const selectedRead = deferredResponse();
  const otherRead = deferredResponse();
  const imports: string[] = [];
  const { preview } = await openMaterialsPreview([cached, other], async (url) => {
    if (url.endsWith("/learning/imports")) {
      imports.push(url);
      return json({ detail: "nothing_to_import" }, 422);
    }
    return url.includes("/selected-cache/") ? selectedRead.promise : otherRead.promise;
  });
  fireEvent.click(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  fireEvent.change(screen.getByRole("textbox", { name: "所选课程 新文件夹名称" }), { target: { value: "保留的文件夹名称" } });
  await act(async () => { selectedRead.resolve(json({ ...preview, totalDocuments: 1, courses: [refreshed, other] })); });
  expect(mappingFor(cached.title)).toHaveTextContent(state);
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  await act(async () => { otherRead.resolve(json({ ...preview, totalDocuments: 1, courses: [refreshed, other] })); });
  await screen.findByText(/已处理 2 \/ 2 门/);
  const confirm = screen.getByRole("button", { name: "确认导入" });
  expect(screen.getByRole("textbox", { name: "所选课程 新文件夹名称" })).toHaveValue("保留的文件夹名称");
  if (importable) {
    expect(confirm).toBeEnabled();
    expect(screen.queryByText(/所选课程当前没有可导入的文档或视频链接/)).not.toBeInTheDocument();
  } else {
    expect(confirm).toBeDisabled();
    expect(screen.getByText(/所选课程当前没有可导入的文档或视频链接/)).toBeVisible();
    fireEvent.click(confirm);
    expect(imports).toEqual([]);
  }
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  const checkbox = within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / });
  expect(checkbox).toBeChecked();
  expect(checkbox).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  expect(screen.getByRole("textbox", { name: "所选课程 新文件夹名称" })).toHaveValue("保留的文件夹名称");
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  fireEvent.click(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / }));
  expect(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / })).not.toBeChecked();
  fireEvent.click(within(articleFor(other.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  expect(screen.queryByRole("textbox", { name: "所选课程 新文件夹名称" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "确认导入" })).toBeEnabled();
  expect(imports).toEqual([]);
});

test("mapping counts only non-skipped current importable selections before enabling confirm", async () => {
  const cached: LearningPreviewCourse = {
    id: "empty-after-refresh", title: "变空课程", teacher: "", contentsLoaded: true, videoLinks: [],
    documents: [{ id: "old", name: "旧课件.pdf", extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null }],
  };
  const other: LearningPreviewCourse = { ...cached, id: "available", title: "有效课程" };
  const emptied = { ...cached, documents: [] };
  const selectedRead = deferredResponse();
  const imports: string[] = [];
  const { preview } = await openMaterialsPreview([cached, other], async (url, original) => {
    if (url.endsWith("/learning/imports")) {
      imports.push(url);
      return json({ detail: "nothing_to_import" }, 422);
    }
    return url.includes("/empty-after-refresh/") ? selectedRead.promise : json({ ...original, courses: [emptied, other] });
  });
  fireEvent.click(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(within(articleFor(other.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  await act(async () => { selectedRead.resolve(json({ ...preview, courses: [emptied, other] })); });
  await screen.findByText(/已处理 2 \/ 2 门/);
  expect(screen.getByRole("button", { name: "确认导入" })).toBeEnabled();
  expect(mappingFor(cached.title)).toHaveTextContent("资料目录为空");
  fireEvent.change(screen.getByRole("combobox", { name: "有效课程 导入方式" }), { target: { value: "skip" } });
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  expect(screen.getByText(/所选课程当前没有可导入的文档或视频链接/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  expect(imports).toEqual([]);
  fireEvent.change(screen.getByRole("combobox", { name: "有效课程 导入方式" }), { target: { value: "new" } });
  expect(screen.getByRole("button", { name: "确认导入" })).toBeEnabled();
});

test("skipping a failed cached course allows the other freshly read course to be imported", async () => {
  const cached: LearningPreviewCourse = {
    id: "failed-cache", title: "刷新失败课程", teacher: "", contentsLoaded: true, videoLinks: [],
    documents: [{ id: "old", name: "旧课件.pdf", extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null }],
  };
  const available: LearningPreviewCourse = { ...cached, id: "available", title: "有效课程" };
  const failedRead = deferredResponse();
  await openMaterialsPreview([cached, available], async (url, original) =>
    url.includes("/failed-cache/") ? failedRead.promise : json(original)
  );
  fireEvent.click(within(articleFor(cached.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(within(articleFor(available.title)).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  await act(async () => { failedRead.resolve(json({ detail: "upstream_timeout" }, 504)); });
  await screen.findByText(/已处理 2 \/ 2 门/);
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
  fireEvent.change(screen.getByRole("combobox", { name: "刷新失败课程 导入方式" }), { target: { value: "skip" } });
  expect(screen.getByRole("button", { name: "确认导入" })).toBeEnabled();
  expect(screen.queryByText(/所选课程尚未取得最新资料/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "刷新失败课程 导入方式" }), { target: { value: "new" } });
  expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
});

test("a late QR login callback cannot start a remote preview after closing and reopening", async () => {
  const loginResult = deferredResponse();
  const requests: string[] = [];
  let statusCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("/chaoxing/status")) {
      statusCalls += 1;
      return json({
        enabled: true,
        connection: statusCalls === 1 ? null : { status: "connected", remoteNickname: "当前账号" },
      });
    }
    if (url.endsWith("/chaoxing/login")) return json({
      id: "stale-login", status: "pending", expiresAt: new Date(Date.now() + 300_000).toISOString(), revision: 0,
    });
    if (url.endsWith("/chaoxing/login/stale-login")) return loginResult.promise;
    return json({ detail: "not_found" }, 404);
  }));
  const props = { courses: [], onClose: vi.fn(), onImported: vi.fn() };
  const { rerender } = render(<LearningConnectorDialog open {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  await screen.findByAltText("学习通扫码登录二维码");
  rerender(<LearningConnectorDialog open={false} {...props} />);
  rerender(<LearningConnectorDialog open {...props} />);
  await screen.findByText("已连接：当前账号");
  await act(async () => {
    loginResult.resolve(json({ status: "connected", remoteNickname: "旧账号", message: null }));
  });
  expect(screen.getByText("已连接：当前账号")).toBeInTheDocument();
  expect(requests.filter((url) => url.endsWith("/chaoxing/previews"))).toEqual([]);
});

test("connector moves from QR to preview and starts an import", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/learning/chaoxing/status")) {
      return json({ enabled: true, connection: null });
    }
    if (
      url.endsWith("/learning/chaoxing/login") &&
      init?.method === "POST"
    ) {
      return json(
        {
          id: "login-1",
          status: "pending",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          revision: 0,
        },
        201,
      );
    }
    if (url.endsWith("/learning/chaoxing/login/login-1")) {
      return json({
        status: "connected",
        remoteNickname: "林同学",
        message: null,
      });
    }
    if (
      (url.endsWith("/learning/chaoxing/previews") ||
        url.endsWith("/courses/remote-course-1/documents")) &&
      init?.method === "POST"
    ) {
      return json(
        {
          id: "preview-1",
          courses: [
            {
              id: "remote-course-1",
              title: "高等数学",
              teacher: "张老师",
              contentsLoaded: true,
              documents: [
                {
                  id: "file-1",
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
          generatedAt: "2026-11-22T10:00:00Z",
          expiresAt: "2026-11-22T10:30:00Z",
        },
        201,
      );
    }
    if (url.endsWith("/learning/imports") && init?.method === "POST") {
      return json(
        {
          id: "job-1",
          previewId: "preview-1",
          status: "queued",
          progress: 0,
          totalItems: 2,
          completedItems: 0,
          failedItems: 0,
          skippedItems: 0,
          cancelRequested: false,
          createdAt: "2026-11-22T10:00:00Z",
          startedAt: null,
          finishedAt: null,
          errorCode: null,
          errorMessage: null,
        },
        201,
      );
    }
    if (url.endsWith("/learning/imports/job-1")) {
      return json({
        job: {
          id: "job-1",
          previewId: "preview-1",
          status: "completed",
          progress: 100,
          totalItems: 2,
          completedItems: 2,
          failedItems: 0,
          skippedItems: 0,
          cancelRequested: false,
          createdAt: "2026-11-22T10:00:00Z",
          startedAt: "2026-11-22T10:00:01Z",
          finishedAt: "2026-11-22T10:00:05Z",
          errorCode: null,
          errorMessage: null,
        },
        items: [
          {
            id: "item-1",
            jobId: "job-1",
            kind: "file",
            title: "第一章.pdf",
            externalCourseId: "remote-course-1",
            externalFileId: "file-1",
            targetCourseId: "existing-course",
            status: "completed",
            attempts: 1,
            checksum: "abc",
            assetId: "asset-1",
            errorCode: null,
            errorMessage: null,
            sizeBytes: 2048,
            createdAt: "2026-11-22T10:00:00Z",
            updatedAt: "2026-11-22T10:00:05Z",
          },
        ],
      });
    }
    return json({ detail: "not_found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  const onImported = vi.fn();
  render(
    <LearningConnectorDialog
      open
      courses={[existingCourse]}
      onClose={vi.fn()}
      onImported={onImported}
    />,
  );

  fireEvent.click(
    await screen.findByRole("button", { name: "生成学习通二维码" }),
  );

  expect(await screen.findByText("选择要导入的课程", {}, { timeout: 4000 }))
    .toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("checkbox", { name: /高等数学/ }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "下一步：设置文件夹" }),
  );

  expect(
    screen.getByRole("combobox", { name: "高等数学 导入方式" }),
  ).toHaveValue("merge");
  expect(
    screen.getByRole("combobox", { name: "高等数学 目标文件夹" }),
  ).toHaveValue(existingCourse.id);

  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));

  await waitFor(() => expect(onImported).toHaveBeenCalled());
  expect(await screen.findByText("导入完成")).toBeInTheDocument();
  expect(
    screen.getByRole("progressbar"),
  ).toHaveAttribute("aria-valuenow", "100");
});

test("connector surfaces an actionable error if login cannot start", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/learning/chaoxing/status")) {
        return json({ enabled: true, connection: null });
      }
      if (
        url.endsWith("/learning/chaoxing/login") &&
        init?.method === "POST"
      ) {
        return json({ detail: "connector_disabled" }, 503);
      }
      return json({ detail: "not_found" }, 404);
    }),
  );
  render(
    <LearningConnectorDialog
      open
      courses={[]}
      onClose={vi.fn()}
      onImported={vi.fn()}
    />,
  );

  fireEvent.click(
    await screen.findByRole("button", { name: "生成学习通二维码" }),
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "学习通连接功能尚未启用",
  );
});

test("disabled connector explains why the action is unavailable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      json({ enabled: false, connection: null }),
    ),
  );
  render(
    <LearningConnectorDialog
      open
      courses={[]}
      onClose={vi.fn()}
      onImported={vi.fn()}
    />,
  );

  expect(await screen.findByText("学习通在线连接未开启")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "生成学习通二维码" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "选择 ZIP 资料包" }),
  ).toBeInTheDocument();
});

test("ZIP fallback can import chosen files and correctly returns to the disabled state", async () => {
  const remoteReads: string[] = [];
  let submitted: unknown;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/learning/chaoxing/status")) {
        return json({ enabled: false, connection: null });
      }
      if (url.endsWith("/learning/imports/zip/previews")) {
        return json(
          {
            id: "zip-preview",
            courses: [
              {
                id: "zip-course",
                title: "离散数学",
                teacher: "",
                documents: [
                  {
                    id: "zip-file",
                    name: "集合.md",
                    extension: ".md",
                    sizeBytes: 20,
                    supported: true,
                    excludedReason: null,
                  },
                  {
                    id: "zip-notes",
                    name: "图论.md",
                    extension: ".md",
                    sizeBytes: 20,
                    supported: true,
                    excludedReason: null,
                  },
                ],
                videoLinks: [],
              },
              {
                id: "zip-empty-course",
                title: "离线空目录",
                teacher: "",
                documents: [],
                videoLinks: [],
                contentsLoaded: false,
              },
            ],
            totalDocuments: 2,
            totalVideoLinks: 0,
            totalBytes: 40,
            generatedAt: "2026-11-22T10:00:00Z",
            expiresAt: "2026-11-22T10:30:00Z",
          },
          201,
        );
      }
      if (url.endsWith("/learning/imports")) {
        submitted = JSON.parse(String(init?.body));
        return json({ detail: "stop_after_payload" }, 422);
      }
      remoteReads.push(url);
      return json({ detail: "not_found" }, 404);
    }),
  );
  render(
    <LearningConnectorDialog
      open
      courses={[]}
      onClose={vi.fn()}
      onImported={vi.fn()}
    />,
  );
  await screen.findByText("学习通在线连接未开启");
  const input = screen.getByLabelText("选择 ZIP 资料包");
  fireEvent.change(input, {
    target: {
      files: [new File(["PK"], "资料.zip", { type: "application/zip" })],
    },
  });

  expect(await screen.findByText("选择要导入的课程")).toBeInTheDocument();
  expect(screen.getByText("离散数学")).toBeInTheDocument();
  await expandCourse(articleFor("离散数学"));
  await expandCourse(articleFor("离线空目录"));
  expect(within(articleFor("离散数学")).getByText("集合.md")).toBeVisible();
  expect(within(articleFor("离线空目录")).getByText("此课程的资料目录为空")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^(读取资料|刷新资料|刷新全部资料|重试读取)$/ })).not.toBeInTheDocument();
  fireEvent.click(within(articleFor("离散数学")).getByRole("checkbox", { name: /^选择课程 / }));
  fireEvent.click(within(articleFor("离散数学")).getByRole("checkbox", { name: "导入文件 图论.md" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  expect(screen.getByRole("textbox", { name: "离散数学 新文件夹名称" })).toHaveValue("离散数学");
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  await waitFor(() => expect(submitted).toEqual({
    previewId: "zip-preview",
    mappings: [{
      previewCourseId: "zip-course", mode: "new", folderTitle: "离散数学",
      selectedDocumentIds: ["zip-file"],
    }],
  }));
  await screen.findByText(/stop_after_payload/);
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  fireEvent.click(screen.getByRole("button", { name: "返回" }));
  expect(await screen.findByText("学习通在线连接未开启")).toBeVisible();
  expect(screen.queryByRole("button", { name: "读取课程资料" })).not.toBeInTheDocument();
  expect(remoteReads).toEqual([]);
});
