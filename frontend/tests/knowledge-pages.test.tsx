import {
  act,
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

test("image detail reads cleaned paragraphs and keeps OCR noise collapsed for reference", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    ...asset,
    kind: "image",
    mimeType: "image/png",
    content: "ARAM BD\n\n\n15 REF R\n\n开启万物互联的智能新时代\n\nText(this.message)",
    readableContent: "开启万物互联的智能新时代\n\n\n一次开发，多端部署。\n\n原生智能 多端协同 安全可靠 生态共享",
  })));
  const { container } = render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  const reader = await screen.findByRole("region", { name: "整理后的文字" });
  expect(reader).toHaveTextContent("开启万物互联的智能新时代");
  expect(reader).not.toHaveTextContent(/ARAM BD|15 REF R|Text\(this.message\)/);
  expect(reader.querySelectorAll("p")).toHaveLength(3);
  expect(reader.querySelector("pre")).toBeNull();
  const raw = screen.getByText(/ARAM BD/);
  expect(raw).not.toBeVisible();
  const original = container.querySelector("details.asset-ocr-original");
  expect(original).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText("原始识别结果"));
  expect(raw).toBeVisible();
});

test.each(["", undefined])("unreadable image content does not leak raw noise into the reading view (%s)", async (readableContent) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    ...asset, kind: "image", mimeType: "image/png",
    content: "15 REF R <> 88 o> Text(this.message)", readableContent,
  })));
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  const reader = await screen.findByRole("region", { name: "整理后的文字" });
  expect(reader).toHaveTextContent("暂未整理出可读正文");
  expect(reader).not.toHaveTextContent("Text(this.message)");
  expect(screen.getByRole("button", { name: "查看原图" })).toBeEnabled();
});

test("English image text is automatically translated without exposing English as the default body", async () => {
  let finishTranslation!: (response: Response) => void;
  const photo = {
    ...asset, kind: "image", mimeType: "image/png", needsTranslation: true,
    content: "National Aeronautics and Space Administration. Your unique pixel identification number: 01104888.",
    readableContent: "National Aeronautics and Space Administration.",
    chunks: [], chineseContent: null,
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/translate")) {
      return new Promise<Response>((resolve) => { finishTranslation = resolve; });
    }
    return Response.json(photo);
  }));
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  const reader = await screen.findByRole("region", { name: "整理后的文字" });
  await waitFor(() => expect(reader).toHaveTextContent("正在翻译为中文"));
  expect(reader).not.toHaveTextContent("National Aeronautics");
  finishTranslation(Response.json({ ...photo, chineseContent: "美国国家航空航天局\n\n您的专属像素编号：01104888。" }));
  await waitFor(() => expect(reader).toHaveTextContent("美国国家航空航天局"));
  expect(reader).toHaveTextContent("01104888");
  expect(screen.getByText(/National Aeronautics/)).not.toBeVisible();
});

test("failed image translation can be retried while retaining the original text", async () => {
  const photo = {
    ...asset, kind: "image", needsTranslation: true, chineseContent: null, chunks: [],
    content: "This image comes from the Roman Space Telescope.",
    readableContent: "This image comes from the Roman Space Telescope.",
  };
  let attempts = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/translate")) {
      attempts += 1;
      return attempts === 1
        ? Response.json({ detail: "translation_unavailable" }, { status: 503 })
        : Response.json({ ...photo, chineseContent: "这张图像来自罗曼空间望远镜。" });
    }
    return Response.json(photo);
  }));
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  expect(await screen.findByRole("alert")).toHaveTextContent("中文翻译暂不可用");
  const reader = screen.getByRole("region", { name: "整理后的文字" });
  expect(reader).not.toHaveTextContent("This image");
  fireEvent.click(screen.getByRole("button", { name: "重新翻译" }));
  await waitFor(() => expect(reader).toHaveTextContent("这张图像来自罗曼空间望远镜。"));
});

test("cached Chinese text is displayed without requesting another translation", async () => {
  const translationRequests: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/translate")) {
      translationRequests.push(String(input));
      throw new Error("a cached translation must not be regenerated");
    }
    return Response.json({
      ...asset, kind: "image", needsTranslation: true, chunks: [],
      content: "National Aeronautics and Space Administration.",
      readableContent: "National Aeronautics and Space Administration.",
      chineseContent: "美国国家航空航天局",
    });
  }));
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);

  const reader = await screen.findByRole("region", { name: "整理后的文字" });
  expect(reader).toHaveTextContent("美国国家航空航天局");
  expect(reader).not.toHaveTextContent(/National Aeronautics|正在翻译/);
  expect(translationRequests).toEqual([]);
});

test("leaving an image aborts translation and ignores its late result", async () => {
  let finishTranslation!: (response: Response) => void;
  let translationSignal: AbortSignal | null | undefined;
  const photo = {
    ...asset, kind: "image", needsTranslation: true, chineseContent: null, chunks: [],
    content: "This image comes from the Roman Space Telescope.",
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/translate")) {
      translationSignal = init?.signal;
      return new Promise<Response>((resolve) => { finishTranslation = resolve; });
    }
    return Response.json(String(input).includes("second-asset")
      ? { ...asset, id: "second-asset", title: "新的资料" }
      : photo);
  }));
  const props = { onBack: vi.fn() };
  const view = render(<AssetDetailPage assetId={asset.id} {...props} />);
  await screen.findByText("正在翻译为中文…");
  view.rerender(<AssetDetailPage assetId="second-asset" {...props} />);
  await screen.findByRole("heading", { name: "新的资料" });
  expect(translationSignal?.aborted).toBe(true);

  await act(async () => { finishTranslation(Response.json({ ...photo, chineseContent: "旧图片的中文结果" })); });
  expect(screen.getByRole("heading", { name: "新的资料" })).toBeInTheDocument();
  expect(screen.queryByText("旧图片的中文结果")).not.toBeInTheDocument();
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
