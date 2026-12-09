import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import CaptureDialog from "../src/components/CaptureDialog";
import type { AssetDetail, Course } from "../src/types";

const course: Course = {
  id: "album-folder", title: "我的课堂照片", description: "", color: "#17664c",
  assetCount: 0, knowledgeCount: 0, updatedAt: "2026-12-09T00:00:00Z",
};

function savedPhoto(id: string, name: string): AssetDetail {
  return {
    id, courseId: course.id, courseTitle: course.title, kind: "image",
    title: name.replace(/\.[^.]+$/, ""), originalName: name, mimeType: "image/png",
    status: "ready_image_only", summary: "", content: "", tags: ["课堂"],
    knowledgeCount: 0, error: "ocr_empty", fileAvailable: true, chunks: [],
    createdAt: "2026-12-09T00:00:00Z", updatedAt: "2026-12-09T00:00:00Z",
  };
}

function openAlbum(onCreated = vi.fn(), onViewAsset = vi.fn()) {
  const view = render(<CaptureDialog courses={[course]} onClose={vi.fn()}
    onCreated={onCreated} onViewAsset={onViewAsset} />);
  fireEvent.click(screen.getByRole("tab", { name: "拍照/图片" }));
  return { ...view, onCreated, onViewAsset };
}

function selectPhotos(names = ["板书.png", "课件.png"]) {
  fireEvent.change(screen.getByLabelText("从相册选择图片"), {
    target: { files: names.map(name => new File(["photo"], name, { type: "image/png" })) },
  });
}

beforeEach(() => {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:photo-preview");
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("album opens a multi-photo picker separately from the camera and lets photos be removed", () => {
  openAlbum();
  const album = screen.getByLabelText("从相册选择图片");
  expect(album).toHaveAttribute("multiple");
  expect(album).not.toHaveAttribute("capture");
  expect(screen.getByLabelText("拍摄照片")).toHaveAttribute("capture", "environment");
  selectPhotos();
  const list = screen.getByRole("list", { name: "已选择的照片" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(within(list).getByRole("button", { name: "移除 板书.png" }));
  expect(within(list).queryByText("板书.png")).not.toBeInTheDocument();
  expect(within(list).getByText(/原文件：课件\.png/)).toBeVisible();
});

test("all selected photos are saved in the chosen personal folder and have individual open actions", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json(savedPhoto("board", "板书.png"), { status: 201 }))
    .mockResolvedValueOnce(Response.json(savedPhoto("slides", "课件.png"), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  const { onCreated, onViewAsset } = openAlbum();
  selectPhotos();
  fireEvent.change(screen.getByLabelText("标签"), { target: { value: "课堂" } });
  fireEvent.click(screen.getByRole("button", { name: "保存图片（2 张）" }));
  expect(await screen.findByRole("status")).toHaveTextContent("2 张图片已保存");
  expect(screen.getByText(/原图已完整保存/)).toBeVisible();
  expect(onCreated).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls.map(call => (call[1].body as FormData).get("file"))).toEqual([
    expect.objectContaining({ name: "板书.png" }), expect.objectContaining({ name: "课件.png" }),
  ]);
  for (const [url, init] of fetchMock.mock.calls) {
    expect(url).toContain("/courses/album-folder/assets");
    expect((init.body as FormData).get("tags")).toBe("课堂");
  }
  fireEvent.click(screen.getByRole("button", { name: "查看 课件" }));
  expect(onViewAsset).toHaveBeenCalledWith("slides");
});

test("each selected photo can be renamed independently before the batch is uploaded", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({
      ...savedPhoto("board", "板书.png"), title: "思政课板书",
    }, { status: 201 }))
    .mockResolvedValueOnce(Response.json(savedPhoto("slides", "课件.png"), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  const { onCreated } = openAlbum();
  selectPhotos();

  expect(screen.queryByLabelText("资料标题")).not.toBeInTheDocument();
  const first = screen.getByLabelText("图片名称 1");
  const second = screen.getByLabelText("图片名称 2");
  expect(first).toHaveValue("板书");
  expect(second).toHaveValue("课件");
  fireEvent.change(first, { target: { value: "  思政课板书  " } });
  fireEvent.change(second, { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "保存图片（2 张）" }));

  expect(await screen.findByRole("status")).toHaveTextContent("2 张图片已保存");
  expect(fetchMock.mock.calls.map(call => (call[1].body as FormData).get("title")))
    .toEqual(["思政课板书", "课件"]);
  expect(onCreated.mock.calls.map(call => call[0].title))
    .toEqual(["思政课板书", "课件"]);
});

test("a partial failure keeps successful photos and retries only the failed photo", async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json(savedPhoto("board", "板书.png"), { status: 201 }))
    .mockResolvedValueOnce(Response.json({ detail: "workspace_quota_exceeded" }, { status: 413 }))
    .mockResolvedValueOnce(Response.json(savedPhoto("slides", "课件.png"), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  const { onCreated } = openAlbum();
  selectPhotos();
  fireEvent.click(screen.getByRole("button", { name: "保存图片（2 张）" }));
  const retry = await screen.findByRole("button", { name: "重试未保存的图片（1 张）" });
  expect(screen.getByText(/知识空间容量不足/)).toBeVisible();
  expect(screen.getByRole("combobox", { name: "存放文件夹" })).toBeDisabled();
  fireEvent.click(retry);
  expect(await screen.findByRole("status")).toHaveTextContent("2 张图片已保存");
  expect(fetchMock.mock.calls.map(call => ((call[1].body as FormData).get("file") as File).name))
    .toEqual(["板书.png", "课件.png", "课件.png"]);
  expect(onCreated).toHaveBeenCalledTimes(2);
});

test("unsupported photos are explained without discarding valid selections or uploading invalid files", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  openAlbum();
  selectPhotos(["板书.png"]);
  fireEvent.change(screen.getByLabelText("从相册选择图片"), {
    target: { files: [new File(["heic"], "原片.heic", { type: "image/heic" })] },
  });
  expect(screen.getByRole("alert")).toHaveTextContent("原片.heic");
  expect(screen.getByRole("alert")).toHaveTextContent("JPG");
  expect(screen.getByRole("list", { name: "已选择的照片" })).toHaveTextContent("板书.png");
  fireEvent.change(screen.getByLabelText("从相册选择图片"), { target: { files: [] } });
  expect(screen.getByRole("button", { name: "保存图片" })).toBeEnabled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("removing the last failed photo finishes the successfully saved part of the batch", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json(savedPhoto("board", "板书.png"), { status: 201 }))
    .mockResolvedValueOnce(Response.json({ detail: "invalid_file_content" }, { status: 422 })));
  openAlbum();
  selectPhotos();
  fireEvent.click(screen.getByRole("button", { name: "保存图片（2 张）" }));
  await screen.findByRole("button", { name: "重试未保存的图片（1 张）" });
  fireEvent.click(screen.getByRole("button", { name: "移除 课件.png" }));
  expect(await screen.findByRole("status")).toHaveTextContent("图片已保存");
  expect(screen.getByRole("button", { name: "查看资料" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "继续添加" }));
  expect(screen.getByRole("combobox", { name: "存放文件夹" })).toBeEnabled();
  expect(screen.getByRole("tab", { name: "上传文件" })).toBeEnabled();
});

test("leaving during an upload prevents further album uploads and stale success callbacks", async () => {
  let resolveFirst!: (response: Response) => void;
  const fetchMock = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
    new Promise<Response>(resolve => { resolveFirst = resolve; }));
  vi.stubGlobal("fetch", fetchMock);
  const { unmount, onCreated } = openAlbum();
  selectPhotos();
  fireEvent.click(screen.getByRole("button", { name: "保存图片（2 张）" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  const signal = fetchMock.mock.calls[0][1]?.signal as AbortSignal;
  unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => { resolveFirst(Response.json(savedPhoto("board", "板书.png"), { status: 201 })); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(onCreated).not.toHaveBeenCalled();
});
