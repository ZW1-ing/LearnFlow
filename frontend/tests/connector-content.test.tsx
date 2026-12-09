import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import LearningConnectorDialog from "../src/components/LearningConnectorDialog";
import type { LearningImportPreview, LearningPreviewCourse, LearningPreviewFile } from "../src/types";

const baseCourse: LearningPreviewCourse = {
  id: "100:200", title: "内容恢复课程", teacher: "示例教师", documents: [], videoLinks: [], contentsLoaded: false,
};
const file = (id: string): LearningPreviewFile => ({
  id, name: `${id}.pdf`, extension: ".pdf", sizeBytes: 1024, supported: true, excludedReason: null,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json" },
});
const deferred = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((finish) => { resolve = finish; });
  return { promise, resolve };
};
const article = (title = baseCourse.title) => screen.getByText(title, { selector: "strong" }).closest("article")!;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function install(
  read: (url: string, original: LearningImportPreview, init?: RequestInit) => Promise<Response>,
  courses = [baseCourse],
) {
  const now = new Date().toISOString();
  const original: LearningImportPreview = {
    id: "content-preview", courses, totalDocuments: 0, totalVideoLinks: 0, totalBytes: 0,
    generatedAt: now, expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/chaoxing/status")) return json({ enabled: true, connection: {
      id: "connection", provider: "chaoxing", status: "connected", remoteNickname: "示例账号",
      expiresAt: original.expiresAt, lastSyncedAt: null, createdAt: now, updatedAt: now,
    } });
    if (url.endsWith("/chaoxing/previews")) return json(original);
    return read(url, original, init);
  }));
  const props = { courses: [], onClose: vi.fn(), onImported: vi.fn() };
  return { original, props };
}

async function open(
  read: (url: string, original: LearningImportPreview, init?: RequestInit) => Promise<Response>,
  courses = [baseCourse],
) {
  const installed = install(read, courses);
  const view = render(<LearningConnectorDialog open {...installed.props} />);
  fireEvent.click(await screen.findByRole("button", { name: "读取课程资料" }));
  await screen.findByText("选择要导入的课程");
  return { ...view, ...installed };
}

function progress(original: LearningImportPreview, read: number, total: number, documents = [file("资料菜单")]) {
  return {
    ...original, totalDocuments: documents.length,
    courses: [{ ...baseCourse, documents, contentsLoaded: true,
      chaptersRead: read, chaptersTotal: total, chaptersNextOffset: read < total ? read : null }],
  };
}

test("one chapter action reads batches serially to completion and shows saved progress", async () => {
  const finalBatch = deferred();
  let chapterCalls = 0;
  let materialSignal: AbortSignal | undefined;
  await open(async (url, original, init) => {
    if (url.endsWith("/documents")) {
      materialSignal = init?.signal as AbortSignal;
      return json(progress(original, 0, 8));
    }
    chapterCalls++;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    return chapterCalls === 1
      ? json(progress(original, 5, 8, [file("资料菜单"), file("章节一")] ))
      : finalBatch.promise;
  });
  fireEvent.click(await within(article()).findByRole("button", { name: "读取章节附件" }));
  await waitFor(() => expect(chapterCalls).toBe(2));
  expect(materialSignal).toBeInstanceOf(AbortSignal);
  expect(article()).toHaveTextContent("已读取 5 / 8 章");
  expect(within(article()).getByRole("button", { name: "刷新资料" })).toBeDisabled();
  await act(async () => finalBatch.resolve(json(progress({
    id: "content-preview", courses: [], totalDocuments: 0, totalVideoLinks: 0, totalBytes: 0,
    generatedAt: "", expiresAt: "",
  }, 8, 8, [file("资料菜单"), file("章节一"), file("章节二")]))));
  expect(await within(article()).findByText("章节附件已读取完整")).toBeInTheDocument();
  expect(article()).toHaveTextContent("已读取 8 / 8 章");
  expect(article()).toHaveTextContent("章节一.pdf");
  expect(article()).toHaveTextContent("章节二.pdf");
  expect(chapterCalls).toBe(2);
});

test("a failed later chapter batch retains files and can resume from saved progress", async () => {
  let calls = 0;
  await open(async (url, original) => {
    if (url.endsWith("/documents")) return json(progress(original, 0, 8));
    calls++;
    if (calls === 2) return json({ detail: "upstream_timeout" }, 504);
    return json(progress(original, calls === 1 ? 5 : 8, 8, [file("资料菜单"), file("已读章节")]));
  });
  fireEvent.click(await within(article()).findByRole("button", { name: "读取章节附件" }));
  expect(await within(article()).findByRole("alert")).toHaveTextContent("读取学习通资料超时");
  expect(article()).toHaveTextContent("已读取 5 / 8 章");
  expect(article()).toHaveTextContent("已读章节.pdf");
  fireEvent.click(within(article()).getByRole("button", { name: "继续读取章节附件" }));
  expect(await within(article()).findByText("章节附件已读取完整")).toBeInTheDocument();
  expect(calls).toBe(3);
  expect(article()).toHaveTextContent("已读章节.pdf");
});

test("pausing aborts a chapter request and ignores a late response from a fetch that ignores abort", async () => {
  const stale = deferred();
  let signal: AbortSignal | undefined;
  const { original } = await open(async (url, original, init) => {
    if (url.endsWith("/documents")) return json(progress(original, 0, 8));
    signal = init?.signal as AbortSignal;
    return stale.promise;
  });
  fireEvent.click(await within(article()).findByRole("button", { name: "读取章节附件" }));
  fireEvent.click(await within(article()).findByRole("button", { name: "暂停章节读取" }));
  expect(signal?.aborted).toBe(true);
  expect(within(article()).getByRole("button", { name: "继续读取章节附件" })).toBeEnabled();
  await act(async () => stale.resolve(json(progress(original, 8, 8, [file("过时响应")]))));
  expect(article()).not.toHaveTextContent("过时响应.pdf");
  expect(article()).not.toHaveTextContent("章节附件已读取完整");
});

test("closing aborts chapters and a reopened preview cannot be overwritten by the old result", async () => {
  const stale = deferred();
  let signal: AbortSignal | undefined;
  let docs = 0;
  const view = await open(async (url, original, init) => {
    if (url.endsWith("/documents")) return json(progress(original, 0, 8, [file(docs++ ? "新窗口" : "旧窗口")]));
    signal = init?.signal as AbortSignal;
    return stale.promise;
  });
  fireEvent.click(await within(article()).findByRole("button", { name: "读取章节附件" }));
  await within(article()).findByRole("button", { name: "暂停章节读取" });
  fireEvent.click(screen.getByRole("button", { name: "关闭学习通导入" }));
  expect(signal?.aborted).toBe(true);
  view.rerender(<LearningConnectorDialog open={false} {...view.props} />);
  view.rerender(<LearningConnectorDialog open {...view.props} />);
  fireEvent.click(await screen.findByRole("button", { name: "读取课程资料" }));
  await waitFor(() => expect(article()).toHaveTextContent("新窗口.pdf"));
  await act(async () => stale.resolve(json(progress(view.original, 8, 8, [file("过时章节")]))));
  expect(article()).not.toHaveTextContent("过时章节.pdf");
  expect(article()).toHaveTextContent("新窗口.pdf");
});

test("an explicitly incomplete documents200 does not become an empty successful read", async () => {
  await open(async (_url, original) => json(original));

  expect(await within(article()).findByRole("alert")).toHaveTextContent("资料尚未读取完整");
  expect(article()).not.toHaveTextContent("资料目录为空");
  expect(screen.getByText(/门资料已读取/)).toHaveTextContent("0 / 1");
  expect(within(article()).getByRole("button", { name: "重试读取" })).toBeEnabled();
});

test.each([[502, "upstream_changed"], [429, "rate_limited"]])(
  "a global documents%s pauses the queue and permits one explicit course retry", async (status, code) => {
    const second = { ...baseCourse, id: "101:201", title: "等待手动重试课程" };
    const calls: string[] = [];
    await open(async (url, original) => {
      const id = decodeURIComponent(url.split("/courses/")[1].split("/")[0]);
      calls.push(id);
      if (id === baseCourse.id) return json({ detail: code }, status);
      return json({ ...original, courses: [baseCourse, { ...second, contentsLoaded: true }] });
    }, [baseCourse, second]);
    expect(await screen.findByText(/读取已暂停/)).toBeInTheDocument();
    expect(calls).toEqual([baseCourse.id]);
    const button = within(article(second.title)).getByRole("button", { name: "重试读取" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(calls).toEqual([baseCourse.id, second.id]));
    expect(await within(article(second.title)).findByText("此课程的资料目录为空")).toBeInTheDocument();
  },
);

test("a documents fetch that never settles times out, aborts and releases the next course", async () => {
  vi.useFakeTimers();
  const second = { ...baseCourse, id: "101:201", title: "后续课程" };
  let signal: AbortSignal | undefined;
  const calls: string[] = [];
  const installed = install(async (url, original, init) => {
    const id = decodeURIComponent(url.split("/courses/")[1].split("/")[0]);
    calls.push(id);
    if (id === baseCourse.id) {
      signal = init?.signal as AbortSignal;
      return new Promise<Response>(() => {});
    }
    return json({ ...original, courses: [baseCourse, { ...second, contentsLoaded: true }] });
  }, [baseCourse, second]);
  render(<LearningConnectorDialog open {...installed.props} />);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(screen.getByRole("button", { name: "读取课程资料" }));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(calls).toEqual([baseCourse.id]);
  await act(async () => vi.advanceTimersByTimeAsync(100_001));
  expect(signal?.aborted).toBe(true);
  expect(calls).toEqual([baseCourse.id, second.id]);
  expect(within(article()).getByRole("button", { name: "重试读取" })).toBeEnabled();
});

test("a chapter fetch that ignores abort times out and leaves a continue action", async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;
  const installed = install(async (url, original, init) => {
    if (url.endsWith("/documents")) return json(progress(original, 0, 8));
    signal = init?.signal as AbortSignal;
    return new Promise<Response>(() => {});
  });
  render(<LearningConnectorDialog open {...installed.props} />);
  await act(async () => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(screen.getByRole("button", { name: "读取课程资料" }));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(within(article()).getByRole("button", { name: "读取章节附件" }));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  await act(async () => vi.advanceTimersByTimeAsync(100_001));
  expect(signal?.aborted).toBe(true);
  expect(within(article()).getByRole("button", { name: "继续读取章节附件" })).toBeEnabled();
  expect(within(article()).getByRole("alert")).toHaveTextContent("读取学习通资料超时");
});

test("empty chapter totals and unavailable originals are explained explicitly", async () => {
  await open(async (url, original) => json(progress(original, 0, url.endsWith("/chapters") ? 0 : 1, [
    { ...file("未取得原件"), supported: false, excludedReason: "source_unavailable" },
  ])));
  fireEvent.click(await within(article()).findByRole("button", { name: "读取章节附件" }));

  expect(await within(article()).findByText("暂无章节，章节附件已读取完整")).toBeInTheDocument();
  expect(article()).toHaveTextContent("未取得可下载原件");
});

test("a batch with no progress stops automatically and permits a later explicit probe", async () => {
  let calls = 0;
  await open(async (url, original) => {
    if (url.endsWith("/documents")) return json(progress(original, 0, 8));
    calls++;
    return json(progress(original, 5, 8, [file("已读附件")]));
  });
  fireEvent.click(await within(article()).findByRole("button", { name: "读取章节附件" }));

  expect(await within(article()).findByRole("alert")).toHaveTextContent("学习通页面结构发生变化");
  expect(calls).toBe(2);
  expect(article()).toHaveTextContent("已读取 5 / 8 章");
  expect(article()).toHaveTextContent("已读附件.pdf");
  expect(within(article()).getByRole("button", { name: "继续读取章节附件" })).toBeEnabled();
});

test("chapter reads wait for the materials queue and expose imported chapter files for explicit selection", async () => {
  const material = deferred();
  let submitted: unknown;
  const view = await open(async (url, original, init) => {
    if (url.endsWith("/documents")) return material.promise;
    if (url.endsWith("/chapters")) return json(progress(original, 1, 1, [
      file("资料目录"), { ...file("章节附件"), source: "chapter" },
    ]));
    submitted = JSON.parse(String(init?.body));
    return json({ detail: "stop_after_payload" }, 422);
  });
  expect(within(article()).getByRole("button", { name: "读取章节附件" })).toBeDisabled();
  await act(async () => material.resolve(json(progress(view.original, 0, 1, [file("资料目录")]))));
  fireEvent.click(within(article()).getByRole("button", { name: "读取章节附件" }));
  await within(article()).findByText("章节附件已读取完整");
  fireEvent.click(within(article()).getByRole("checkbox", { name: `选择课程 ${baseCourse.title}` }));
  const details = article().querySelector("details")!;
  await act(async () => {
    details.open = true;
    fireEvent(details, new Event("toggle"));
  });
  fireEvent.click(within(article()).getByRole("checkbox", { name: "导入文件 资料目录.pdf" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));

  await waitFor(() => expect(submitted).toEqual({
    previewId: "content-preview", mappings: [{
      previewCourseId: baseCourse.id, mode: "new", folderTitle: baseCourse.title,
      selectedDocumentIds: ["章节附件"],
    }],
  }));
});
