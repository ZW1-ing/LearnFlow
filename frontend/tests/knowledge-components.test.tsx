import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import CaptureDialog from "../src/components/CaptureDialog";
import CoursesPage from "../src/pages/CoursesPage";
import type { Course } from "../src/types";

const course: Course = {
  id: "course-1",
  title: "数据结构",
  description: "链表、树与图",
  color: "#e25d3f",
  assetCount: 3,
  knowledgeCount: 12,
  updatedAt: "2026-11-21T10:00:00Z",
};

const asset = {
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

  expect(await screen.findByRole("status")).toHaveTextContent(
    "已入库，提取 1 个知识片段",
  );
  expect(onCreated).toHaveBeenCalledWith(asset);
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

  fireEvent.click(screen.getByRole("button", { name: "创建课程" }));
  fireEvent.change(screen.getByLabelText("课程名称"), {
    target: { value: "操作系统" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存课程" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "course_unavailable",
  );
  expect(screen.getByLabelText("课程名称")).toHaveValue("操作系统");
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
  expect(onCreated).not.toHaveBeenCalled();

  resolveFetch(
    new Response(JSON.stringify(asset), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    }),
  );

  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(asset));
});
