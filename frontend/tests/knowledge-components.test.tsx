import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import CaptureDialog from "../src/components/CaptureDialog";
import CourseDetailPage from "../src/pages/CourseDetailPage";
import CoursesPage from "../src/pages/CoursesPage";
import type { AssetDetail, Course, KnowledgeChunk } from "../src/types";

const course: Course = {
  id: "course-1",
  title: "数据结构",
  description: "链表、树与图",
  color: "#e25d3f",
  assetCount: 3,
  knowledgeCount: 12,
  updatedAt: "2026-11-21T10:00:00Z",
};

const asset: AssetDetail = {
  id: "asset-1",
  courseId: course.id,
  courseTitle: course.title,
  kind: "note" as const,
  title: "BFS 课堂笔记",
  originalName: null,
  mimeType: null,
  status: "ready" as const,
  summary: "广度优先搜索使用队列。",
  content: "广度优先搜索使用队列。",
  tags: ["图论"],
  knowledgeCount: 1,
  error: null,
  createdAt: "2026-11-21T10:00:00Z",
  updatedAt: "2026-11-21T10:00:00Z",
  chunks: [],
  fileAvailable: false,
};

const chunk: KnowledgeChunk = {
  id: "chunk-1",
  assetId: asset.id,
  assetTitle: asset.title,
  courseId: course.id,
  courseTitle: course.title,
  title: "广度优先搜索",
  excerpt: "广度优先搜索使用队列逐层访问节点。",
  tags: ["图论", "搜索"],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("capture dialog exposes file, camera and note modes", () => {
  render(
    <CaptureDialog
      courses={[course]}
      onClose={vi.fn()}
      onCreated={vi.fn()}
    />,
  );

  expect(screen.getByRole("tab", { name: "上传文件" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "拍照/图片" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "快速笔记" })).toBeInTheDocument();
});

test("capture explains format and size problems before uploading and lets the user choose again", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<CaptureDialog courses={[course]} onClose={vi.fn()} onCreated={vi.fn()} />);
  const picker = screen.getByLabelText("选择资料文件");
  const upload = screen.getByRole("button", { name: "开始上传" });

  fireEvent.change(picker, { target: { files: [new File(["photo"], "photo.heic")] } });
  expect(screen.getByRole("alert")).toHaveTextContent("格式暂不支持");
  expect(upload).toBeDisabled();

  const oversizedPhoto = new File(["photo"], "board.JPG");
  Object.defineProperty(oversizedPhoto, "size", { value: 25 * 1024 * 1024 + 1 });
  fireEvent.change(picker, { target: { files: [oversizedPhoto] } });
  expect(screen.getByRole("alert")).toHaveTextContent("25 MB");
  expect(upload).toBeDisabled();
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.change(picker, { target: { files: [new File(["photo"], "board.JPG")] } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(upload).toBeEnabled();
});

test("quick note reports a successful knowledge extraction", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify(asset), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  const onCreated = vi.fn();
  const onClose = vi.fn();
  render(
    <CaptureDialog
      courses={[course]}
      initialCourseId={course.id}
      onClose={onClose}
      onCreated={onCreated}
    />,
  );

  fireEvent.click(screen.getByRole("tab", { name: "快速笔记" }));
  fireEvent.change(screen.getByLabelText("资料标题"), {
    target: { value: "BFS 课堂笔记" },
  });
  fireEvent.change(screen.getByLabelText("资料内容"), {
    target: { value: "广度优先搜索使用队列。" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "已入库，提取 1 个知识片段",
  );
  expect(onCreated).toHaveBeenCalledWith(asset);
  expect(screen.queryByRole("button", { name: "保存笔记" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("资料内容")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^完成$/ }));
  expect(onClose).toHaveBeenCalledOnce();
});

test.each([
  ["ocr_empty", "未识别到可提取的文字"],
  ["ocr_unavailable: /private/tesseract not installed", "文字识别暂不可用"],
  ["unexpected_ocr_failure", "暂未提取到文字"],
])("saved photos explain %s without exposing internal codes", async (error, explanation) => {
  const savedPhoto: AssetDetail = {
    ...asset,
    id: "photo-1",
    kind: "image",
    title: "课堂照片",
    courseTitle: "服务器返回的文件夹",
    originalName: "classroom.png",
    mimeType: "image/png",
    status: "ready_image_only",
    knowledgeCount: 0,
    content: "",
    summary: "",
    error,
    fileAvailable: true,
  };
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(savedPhoto), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  }));
  vi.stubGlobal("fetch", fetchMock);
  const onCreated = vi.fn();
  const onViewAsset = vi.fn();
  render(<CaptureDialog courses={[course]} onClose={vi.fn()} onCreated={onCreated} onViewAsset={onViewAsset} />);
  fireEvent.click(screen.getByRole("tab", { name: "拍照/图片" }));
  fireEvent.change(screen.getByLabelText("从相册选择图片"), {
    target: { files: [new File(["photo"], "classroom.png", { type: "image/png" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存图片" }));

  const result = await screen.findByRole("status");
  expect(result).toHaveTextContent("图片已保存");
  expect(result).toHaveTextContent("服务器返回的文件夹");
  expect(screen.getByText(new RegExp(explanation))).toBeInTheDocument();
  expect(screen.queryByText(new RegExp(error.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "保存图片" })).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(onCreated).toHaveBeenCalledExactlyOnceWith(savedPhoto);
  fireEvent.click(screen.getByRole("button", { name: "查看资料" }));
  expect(onViewAsset).toHaveBeenCalledExactlyOnceWith("photo-1");

  fireEvent.click(screen.getByRole("button", { name: "继续添加" }));
  expect(screen.getByRole("tab", { name: "拍照/图片" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("combobox")).toHaveValue(course.id);
  expect(screen.getByLabelText("标签")).toHaveValue("");
  expect(screen.getByLabelText<HTMLInputElement>("从相册选择图片").files).toHaveLength(0);
  expect(screen.getByRole("button", { name: "保存图片" })).toBeDisabled();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledOnce();
});

test.each([
  ["failed", "内容解析失败"],
  ["processing", "资料内容正在处理"],
] as const)("saved files do not claim successful extraction when %s", async (status, explanation) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    ...asset,
    kind: "file",
    status,
    knowledgeCount: 0,
    fileAvailable: true,
    error: status === "failed" ? "extract_failed: internal engine error" : null,
  }), { status: 201, headers: { "Content-Type": "application/json" } })));
  render(<CaptureDialog courses={[course]} onClose={vi.fn()} onCreated={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("选择资料文件"), {
    target: { files: [new File(["study"], "study.md", { type: "text/markdown" })] },
  });
  fireEvent.click(screen.getByRole("button", { name: "开始上传" }));
  expect(await screen.findByRole("status")).toHaveTextContent("文件已保存");
  expect(screen.getByText(new RegExp(explanation))).toBeInTheDocument();
  expect(screen.queryByText(/已入库，提取|extract_failed|internal engine error/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "开始上传" })).not.toBeInTheDocument();
});

test("a failed note keeps its draft for retry and continue adding clears the saved draft", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "网络暂不可用，请重试" }), {
      status: 503, headers: { "Content-Type": "application/json" },
    }))
    .mockResolvedValueOnce(new Response(JSON.stringify(asset), {
      status: 201, headers: { "Content-Type": "application/json" },
    }));
  vi.stubGlobal("fetch", fetchMock);
  const onCreated = vi.fn();
  render(<CaptureDialog courses={[course]} onClose={vi.fn()} onCreated={onCreated} />);
  fireEvent.click(screen.getByRole("tab", { name: "快速笔记" }));
  fireEvent.change(screen.getByLabelText("资料标题"), { target: { value: asset.title } });
  fireEvent.change(screen.getByLabelText("资料内容"), { target: { value: asset.content } });
  fireEvent.change(screen.getByLabelText("标签"), { target: { value: "图论" } });
  fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("请重试");
  expect(screen.getByLabelText("资料内容")).toHaveValue(asset.content);
  expect(onCreated).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  await screen.findByRole("status");
  expect(onCreated).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "继续添加" }));
  expect(screen.getByLabelText("资料标题")).toHaveValue("");
  expect(screen.getByLabelText("资料内容")).toHaveValue("");
  expect(screen.getByLabelText("标签")).toHaveValue("");
  expect(screen.getByRole("button", { name: "保存笔记" })).toBeDisabled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("course deletion requires confirmation", () => {
  const onDelete = vi.fn().mockResolvedValue(undefined);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(
    <CoursesPage
      courses={[course]}
      loading={false}
      error={null}
      onCreate={vi.fn()}
      onOpen={vi.fn()}
      onRefresh={vi.fn()}
      onDelete={onDelete}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "删除 数据结构" }));

  expect(confirm).toHaveBeenCalledWith(
    "删除《数据结构》将同时删除其中的资料和知识片段，确定继续吗？",
  );
  expect(onDelete).not.toHaveBeenCalled();
});

test("course creation keeps the form and reports an error when saving fails", async () => {
  const onCreate = vi.fn().mockRejectedValue(new Error("course_unavailable"));
  render(
    <CoursesPage
      courses={[]}
      loading={false}
      error={null}
      onCreate={onCreate}
      onOpen={vi.fn()}
      onRefresh={vi.fn()}
      onDelete={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "创建文件夹" }));
  fireEvent.change(screen.getByLabelText("文件夹名称"), {
    target: { value: "操作系统" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存文件夹" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "course_unavailable",
  );
  expect(screen.getByLabelText("文件夹名称")).toHaveValue("操作系统");
});

test("knowledge folder shows extracted knowledge points", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/courses/${course.id}/assets`)) {
        return new Response(JSON.stringify({ items: [asset] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/knowledge/search") && url.includes(`courseId=${course.id}`)) {
        return new Response(JSON.stringify({ items: [chunk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ detail: "not_found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  render(
    <CourseDetailPage
      course={course}
      onBack={vi.fn()}
      onCapture={vi.fn()}
      onOpenAsset={vi.fn()}
    />,
  );

  expect(await screen.findByText("文件夹知识点")).toBeInTheDocument();
  expect(await screen.findByText("广度优先搜索")).toBeInTheDocument();
  expect(screen.getByText(chunk.excerpt)).toHaveClass("folder-knowledge-excerpt");
});

test.each([
  ["chunks", "重新加载知识点", "打开资料", "查看来源"],
  ["assets", "重新加载资料", "查看来源", "打开资料"],
] as const)(
  "a folder keeps its available section and retries only the failed %s request",
  async (failingSection, retryLabel, availableAction, recoveredAction) => {
    let assetsRequests = 0;
    let chunksRequests = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/courses/${course.id}/assets`)) {
        assetsRequests += 1;
        if (failingSection === "assets" && assetsRequests === 1) {
          return Response.json({ detail: "资料暂不可用" }, { status: 503 });
        }
        return Response.json({ items: [asset] });
      }
      if (url.includes("/knowledge/search")) {
        chunksRequests += 1;
        if (failingSection === "chunks" && chunksRequests === 1) {
          return Response.json({ detail: "知识点暂不可用" }, { status: 503 });
        }
        return Response.json({ items: [chunk] });
      }
      return Response.json({ detail: "not_found" }, { status: 404 });
    }));
    const onOpenAsset = vi.fn();
    render(
      <CourseDetailPage
        course={course}
        onBack={vi.fn()}
        onCapture={vi.fn()}
        onOpenAsset={onOpenAsset}
      />,
    );

    const opener = await screen.findByRole("button", { name: availableAction });
    fireEvent.click(opener);
    expect(onOpenAsset).toHaveBeenCalledWith(asset.id, opener);
    fireEvent.click(await screen.findByRole("button", { name: retryLabel }));
    expect(await screen.findByRole("button", { name: recoveredAction })).toBeEnabled();
    expect(assetsRequests).toBe(failingSection === "assets" ? 2 : 1);
    expect(chunksRequests).toBe(failingSection === "chunks" ? 2 : 1);
  },
);

test("knowledge folder can be renamed by the user", async () => {
  const onUpdate = vi.fn().mockResolvedValue(undefined);
  render(
    <CoursesPage
      courses={[course]}
      loading={false}
      error={null}
      onCreate={vi.fn()}
      onUpdate={onUpdate}
      onOpen={vi.fn()}
      onRefresh={vi.fn()}
      onDelete={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "重命名 数据结构" }));
  fireEvent.change(screen.getByLabelText("文件夹名称"), {
    target: { value: "算法与数据结构" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存重命名" }));

  await waitFor(() =>
    expect(onUpdate).toHaveBeenCalledWith(course.id, {
      title: "算法与数据结构",
      description: course.description,
    }),
  );
});

test("note success callback runs only after the request resolves", async () => {
  let resolveFetch: (response: Response) => void = () => undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    ),
  );
  const onCreated = vi.fn();
  render(
    <CaptureDialog
      courses={[course]}
      initialCourseId={course.id}
      onClose={vi.fn()}
      onCreated={onCreated}
    />,
  );

  fireEvent.click(screen.getByRole("tab", { name: "快速笔记" }));
  fireEvent.change(screen.getByLabelText("资料标题"), {
    target: { value: "BFS 课堂笔记" },
  });
  fireEvent.change(screen.getByLabelText("资料内容"), {
    target: { value: "广度优先搜索使用队列。" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));

  expect(screen.getByRole("button", { name: "正在保存" })).toBeDisabled();
  expect(screen.getByRole("combobox")).toBeDisabled();
  expect(screen.getByRole("tab", { name: "拍照/图片" })).toBeDisabled();
  expect(screen.getByLabelText("资料内容")).toBeDisabled();
  expect(screen.getByRole("button", { name: "关闭添加知识" })).toBeDisabled();
  expect(onCreated).not.toHaveBeenCalled();

  resolveFetch(
    new Response(JSON.stringify(asset), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    }),
  );

  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(asset));
});
