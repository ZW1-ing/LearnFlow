import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import AssetDetailPage from "../src/pages/AssetDetailPage";
import KnowledgeDashboardPage from "../src/pages/KnowledgeDashboardPage";
import KnowledgePage from "../src/pages/KnowledgePage";
import type {
  AssetDetail,
  KnowledgeChunk,
  KnowledgeOverview,
} from "../src/types";

const overview: KnowledgeOverview = {
  courseCount: 2,
  assetCount: 5,
  knowledgeCount: 18,
  pendingCount: 1,
  recentAssets: [],
  courses: [],
  topTags: ["图论", "机器学习"],
};

const chunk: KnowledgeChunk = {
  id: "chunk-1",
  assetId: "asset-1",
  assetTitle: "BFS 课堂笔记",
  courseId: "course-1",
  courseTitle: "算法",
  title: "广度优先搜索",
  excerpt: "广度优先搜索使用队列，逐层访问节点。",
  tags: ["图论", "搜索"],
};

const asset: AssetDetail = {
  id: "asset-1",
  courseId: "course-1",
  courseTitle: "算法",
  kind: "file",
  title: "BFS 课堂笔记",
  originalName: "bfs.md",
  mimeType: "text/markdown",
  status: "ready",
  summary: "广度优先搜索使用队列，逐层访问节点。",
  content: "广度优先搜索使用队列，逐层访问节点。",
  tags: ["图论", "搜索"],
  knowledgeCount: 1,
  error: null,
  createdAt: "2026-11-21T10:00:00Z",
  updatedAt: "2026-11-21T10:00:00Z",
  chunks: [chunk],
  fileAvailable: true,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("empty dashboard asks the user to create a first course", () => {
  render(
    <KnowledgeDashboardPage
      overview={{
        ...overview,
        courseCount: 0,
        assetCount: 0,
        knowledgeCount: 0,
        pendingCount: 0,
      }}
      onCapture={vi.fn()}
      onOpenCourse={vi.fn()}
      onOpenAsset={vi.fn()}
      onOpenKnowledge={vi.fn()}
      onCreateCourse={vi.fn()}
    />,
  );

  expect(screen.getByText("创建你的第一个知识文件夹")).toBeInTheDocument();
});

test("dashboard shows personal knowledge totals and recent captures", () => {
  render(
    <KnowledgeDashboardPage
      overview={{ ...overview, recentAssets: [asset] }}
      onCapture={vi.fn()}
      onOpenCourse={vi.fn()}
      onOpenAsset={vi.fn()}
      onOpenKnowledge={vi.fn()}
      onCreateCourse={vi.fn()}
    />,
  );

  expect(screen.getByRole("search", { name: "搜索个人资料" })).toBeInTheDocument();
  expect(screen.getByText("18")).toBeInTheDocument();
  expect(screen.getByText("BFS 课堂笔记")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "新建文件夹" })).toBeInTheDocument();
});

test("knowledge library can browse another page and open textless images before searching", async () => {
  const photo = {
    ...asset,
    id: "photo-1",
    kind: "image",
    title: "无文字的课堂照片",
    status: "ready_image_only",
    knowledgeCount: 0,
  };
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [photo], total: 2 }))
    .mockResolvedValueOnce(Response.json({ items: [asset], total: 2 }));
  vi.stubGlobal("fetch", request);
  const onOpenAsset = vi.fn();
  render(<KnowledgePage tags={[]} onOpenAsset={onOpenAsset} />);

  const opener = await screen.findByRole("button", { name: `打开资料：${photo.title}` });
  expect(screen.getByText(/仅原图/)).toBeInTheDocument();
  fireEvent.click(opener);
  expect(onOpenAsset).toHaveBeenCalledWith(photo.id, opener);
  fireEvent.click(screen.getByRole("button", { name: "加载更多资料" }));
  expect(await screen.findByRole("button", { name: `打开资料：${asset.title}` })).toBeInTheDocument();
  expect(opener).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "加载更多资料" })).not.toBeInTheDocument();
  expect(request.mock.calls[1][0]).toContain("offset=1");
});

test("knowledge search keeps course and asset source with each hit", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(Response.json({ items: [], total: 0 })).mockResolvedValue(
      new Response(JSON.stringify({ items: [chunk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(<KnowledgePage tags={["图论"]} onOpenAsset={vi.fn()} />);

  fireEvent.change(
    screen.getByPlaceholderText("搜索文件夹、资料、标签或正文"),
    { target: { value: "队列" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "搜索" }));

  expect(await screen.findByText("算法 · BFS 课堂笔记")).toBeInTheDocument();
  expect(
    screen.getByText("广度优先搜索使用队列，逐层访问节点。"),
  ).toBeInTheDocument();
});

test("knowledge search explains when nothing matches", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(Response.json({ items: [], total: 0 })).mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(<KnowledgePage tags={[]} onOpenAsset={vi.fn()} />);

  fireEvent.change(
    screen.getByPlaceholderText("搜索文件夹、资料、标签或正文"),
    { target: { value: "不存在" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "搜索" }));

  expect(
    await screen.findByText("没有找到匹配内容，试试更短的关键词或更换标签。"),
  ).toBeInTheDocument();
});

test("changing the tag immediately hides links from the previous search", async () => {
  let resolveFiltered!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [chunk] }))
    .mockImplementationOnce(() => new Promise<Response>((resolve) => {
      resolveFiltered = resolve;
    })));
  render(<KnowledgePage initialQuery="队列" tags={["机器学习"]} onOpenAsset={vi.fn()} />);

  expect(await screen.findByRole("button", { name: "打开来源" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "机器学习" }));
  expect(screen.getByRole("button", { name: "机器学习" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("button", { name: "打开来源" })).not.toBeInTheDocument();
  resolveFiltered(Response.json({ items: [] }));
  expect(await screen.findByText("没有找到匹配内容，试试更短的关键词或更换标签。")).toBeInTheDocument();
});

test("asset detail fetches and shows original content plus extracted chunks", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(asset), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "BFS 课堂笔记" })).toBeInTheDocument();
  expect(
    screen.getAllByText("广度优先搜索使用队列，逐层访问节点。").length,
  ).toBeGreaterThan(0);
  expect(
    screen.getByRole("link", { name: "打开原始文件" }).getAttribute("href"),
  ).toMatch(/\/api\/assets\/asset-1\/file$/);
});

test.each([
  ["ocr_empty", "未识别到可提取的文字"],
  ["ocr_unavailable: internal engine path", "文字识别暂不可用"],
])("image detail explains %s while keeping the saved original accessible", async (error, explanation) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    ...asset,
    kind: "image",
    status: "ready_image_only",
    originalName: "classroom.png",
    mimeType: "image/png",
    knowledgeCount: 0,
    error,
  }), { status: 200, headers: { "Content-Type": "application/json" } })));
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  expect(await screen.findByRole("button", { name: "查看原图" })).toBeEnabled();
  expect(screen.getByText(new RegExp(explanation))).toBeInTheDocument();
  expect(screen.queryByText(/ocr_empty|ocr_unavailable|internal engine path|文字识别未启用/)).not.toBeInTheDocument();
});

test("asset detail exposes a retry when loading fails", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "asset_unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify(asset), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  vi.stubGlobal("fetch", fetchMock);
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "asset_unavailable",
  );
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));

  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "BFS 课堂笔记" })).toBeInTheDocument(),
  );
});

test("asset can be left while its content is still loading", () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const onBack = vi.fn();
  render(<AssetDetailPage assetId={asset.id} onBack={onBack} />);

  fireEvent.click(screen.getByRole("button", { name: "返回上一页" }));

  expect(onBack).toHaveBeenCalledOnce();
});

test("asset can be left after its content fails to load", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "暂时无法读取资料" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  const onBack = vi.fn();
  render(<AssetDetailPage assetId={asset.id} onBack={onBack} />);
  await screen.findByRole("alert");

  fireEvent.click(screen.getByRole("button", { name: "返回上一页" }));

  expect(onBack).toHaveBeenCalledOnce();
});

test("photos open inside a viewer with return, Escape and focus restoration", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ...asset,
          kind: "image",
          originalName: "classroom.png",
          mimeType: "image/png",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ),
  );
  const onBack = vi.fn();
  render(<AssetDetailPage assetId={asset.id} onBack={onBack} />);
  const openPhoto = await screen.findByRole("button", { name: "查看原图" });
  openPhoto.focus();
  fireEvent.click(openPhoto);

  let viewer = screen.getByRole("dialog", { name: "照片预览" });
  expect(viewer).toHaveTextContent(asset.title);
  expect(document.body.style.overflow).toBe("hidden");
  expect(screen.getByRole("button", { name: "下载图片" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "返回资料" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body.style.overflow).toBe("");
  expect(openPhoto).toHaveFocus();
  expect(onBack).not.toHaveBeenCalled();

  // Touch and mouse activation need not focus the clicked button.
  const openThumbnail = screen.getByRole("button", { name: "放大查看照片" });
  fireEvent.click(openThumbnail);
  viewer = screen.getByRole("dialog", { name: "照片预览" });
  fireEvent(viewer, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(openThumbnail).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "返回上一页" }));
  expect(onBack).toHaveBeenCalledOnce();
});

test("a photo download failure keeps the viewer and its return button usable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ...asset, kind: "image", originalName: "classroom.png", mimeType: "image/png",
      }), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 })),
  );
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "查看原图" }));
  fireEvent.click(screen.getByRole("button", { name: "下载图片" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("图片下载失败");
  expect(screen.getByRole("dialog", { name: "照片预览" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "返回资料" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("note asset does not show a missing original-file link", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ...asset,
          kind: "note",
          originalName: null,
          fileAvailable: false,
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    ),
  );

  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  expect(await screen.findByRole("heading", { name: "BFS 课堂笔记" })).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "打开原始文件" }),
  ).not.toBeInTheDocument();
});
