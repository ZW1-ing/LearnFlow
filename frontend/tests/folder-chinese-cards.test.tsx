import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import CourseDetailPage from "../src/pages/CourseDetailPage";
import type { AssetDetail, Course, KnowledgeChunk } from "../src/types";

const course: Course = {
  id: "folder-1", title: "我的学习资料", description: "", color: "#527f8a",
  assetCount: 1, knowledgeCount: 2, updatedAt: "2026-12-10T10:00:00Z",
};

const photo: AssetDetail = {
  id: "photo-1", courseId: course.id, courseTitle: course.title, kind: "image",
  title: "我的太空资料", originalName: "space.png", mimeType: "image/png", status: "ready",
  summary: "图片资料", content: "English source text.", readableContent: "English source text.",
  chineseContent: null, needsTranslation: true, tags: [], knowledgeCount: 2, error: null,
  createdAt: "2026-12-10T10:00:00Z", updatedAt: "2026-12-10T10:00:00Z", chunks: [], fileAvailable: true,
};

const chunk: KnowledgeChunk = {
  id: "chunk-1", assetId: photo.id, assetTitle: photo.title, courseId: course.id,
  courseTitle: course.title, title: "Original English heading", excerpt: "Original English excerpt.", tags: [],
};

function folder(props: { course?: Course; onOpenAsset?: (id: string, opener?: HTMLButtonElement) => void } = {}) {
  return <CourseDetailPage course={props.course ?? course} onBack={vi.fn()} onCapture={vi.fn()}
    onOpenAsset={props.onOpenAsset ?? vi.fn()} />;
}

function knowledgePanel() {
  return within(screen.getByRole("heading", { name: "文件夹知识点" }).closest("section")!);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("image knowledge cards translate the source once and keep non-image chunks separate", async () => {
  let finishTranslation!: (response: Response) => void;
  let translationRequests = 0;
  const note = { ...photo, id: "note-1", kind: "note", title: "队列笔记" };
  const noteChunk = { ...chunk, id: "note-chunk", assetId: note.id, assetTitle: note.title,
    title: "先进先出", excerpt: "队列按进入顺序处理元素。" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/courses/")) return Response.json({ items: [photo, note] });
    if (url.includes("/knowledge/search")) return Response.json({ items: [chunk, { ...chunk, id: "chunk-2" }, noteChunk] });
    if (url.endsWith("/translate")) {
      translationRequests += 1;
      return new Promise<Response>((resolve) => { finishTranslation = resolve; });
    }
    return Response.json(photo);
  }));
  const onOpenAsset = vi.fn();
  render(folder({ onOpenAsset }));

  await waitFor(() => expect(knowledgePanel().getByText(/正在翻译为中文/)).toBeInTheDocument());
  expect(knowledgePanel().queryByText(/Original English/)).not.toBeInTheDocument();
  expect(knowledgePanel().queryByText(/English source text/)).not.toBeInTheDocument();
  expect(knowledgePanel().getAllByRole("article")).toHaveLength(2);
  expect(knowledgePanel().getByText("队列按进入顺序处理元素。")).toBeInTheDocument();

  await act(async () => finishTranslation(Response.json({ ...photo, chineseContent: "这张图片展示了空间望远镜观测到的星系。" })));
  expect(await knowledgePanel().findByText("这张图片展示了空间望远镜观测到的星系。")).toBeInTheDocument();
  expect(knowledgePanel().getByText("图片资料概览")).toBeInTheDocument();
  expect(knowledgePanel().getByText(photo.title)).toBeInTheDocument();
  expect(translationRequests).toBe(1);
  const opener = knowledgePanel().getAllByRole("button", { name: "查看来源" })[0];
  fireEvent.click(opener);
  expect(onOpenAsset).toHaveBeenCalledWith(photo.id, opener);
});

test("cached Chinese and cleaned Chinese bodies become short image overviews without translation", async () => {
  let translationRequests = 0;
  const cached = { ...photo, chineseContent: "图片中的星系具有明亮的核心。".repeat(35) };
  const cleaned = { ...photo, id: "photo-2", title: "课堂板书", needsTranslation: false,
    readableContent: "课堂板书介绍了队列和广度优先搜索。" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/courses/")) return Response.json({ items: [cached, cleaned] });
    if (url.includes("/knowledge/search")) return Response.json({ items: [chunk,
      { ...chunk, id: "chunk-2", assetId: cleaned.id, assetTitle: cleaned.title }] });
    if (url.endsWith("/translate")) translationRequests += 1;
    return Response.json(url.endsWith(cleaned.id) ? cleaned : cached);
  }));
  render(folder());

  expect(await knowledgePanel().findByText(cleaned.readableContent)).toBeInTheDocument();
  const excerpt = knowledgePanel().getByText(/^图片中的星系具有明亮的核心。/);
  expect(excerpt.textContent!.length).toBeGreaterThanOrEqual(220);
  expect(excerpt.textContent!.length).toBeLessThanOrEqual(281);
  expect(excerpt.textContent).toMatch(/…$/);
  expect(translationRequests).toBe(0);
});

test.each(["failed", "missing"])("%s image translation offers a Chinese retry and never leaks the original body", async (failure) => {
  let translationRequests = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/courses/")) return Response.json({ items: [photo] });
    if (url.includes("/knowledge/search")) return Response.json({ items: [chunk] });
    if (url.endsWith("/translate")) {
      translationRequests += 1;
      if (translationRequests === 1) return failure === "failed"
        ? Response.json({ detail: "translation_unavailable" }, { status: 503 }) : Response.json(photo);
      return Response.json({ ...photo, chineseContent: "重新翻译后的中文资料。" });
    }
    return Response.json(photo);
  }));
  render(folder());

  const retry = await knowledgePanel().findByRole("button", { name: "重新翻译" });
  expect(knowledgePanel().getByRole("alert")).toHaveTextContent("中文");
  expect(knowledgePanel().queryByText(/Original English|English source text/)).not.toBeInTheDocument();
  expect(knowledgePanel().getByRole("button", { name: "查看来源" })).toBeEnabled();
  fireEvent.click(retry);
  expect(await knowledgePanel().findByText("重新翻译后的中文资料。")).toBeInTheDocument();
  expect(translationRequests).toBe(2);
});

test("unreadable image chunks show a Chinese empty state with a working source action", async () => {
  const unreadable = { ...photo, readableContent: "", needsTranslation: false, content: "15 REF R <> Text(this.message)" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/courses/")) return Response.json({ items: [unreadable] });
    if (url.includes("/knowledge/search")) return Response.json({ items: [{ ...chunk, excerpt: unreadable.content }] });
    return Response.json(unreadable);
  }));
  render(folder());

  expect(await knowledgePanel().findByText("暂未提取到可靠文字，可查看原图。")).toBeInTheDocument();
  expect(knowledgePanel().queryByText(/15 REF R|Text\(this.message\)/)).not.toBeInTheDocument();
  expect(knowledgePanel().getByRole("button", { name: "查看来源" })).toBeEnabled();
});

test("unavailable source metadata keeps the source action without exposing an unverified image excerpt", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/courses/")
    ? Response.json({ detail: "资料暂不可用" }, { status: 503 })
    : Response.json({ items: [chunk] })));
  const onOpenAsset = vi.fn();
  render(folder({ onOpenAsset }));

  expect(await knowledgePanel().findByText("来源资料信息暂不可用，可查看来源。")).toBeInTheDocument();
  expect(knowledgePanel().queryByText(/Original English/)).not.toBeInTheDocument();
  const opener = knowledgePanel().getByRole("button", { name: "查看来源" });
  fireEvent.click(opener);
  expect(onOpenAsset).toHaveBeenCalledWith(photo.id, opener);
});

test("only twelve deduplicated image cards request previews and at most three translations run together", async () => {
  const images = Array.from({ length: 14 }, (_, index) => ({ ...photo, id: `photo-${index + 1}`, title: `图片资料${index + 1}` }));
  const chunks = images.flatMap((image, index) => [0, 1].map((part) => ({ ...chunk,
    id: `chunk-${index}-${part}`, assetId: image.id, assetTitle: image.title })));
  const waiting: Array<() => void> = [];
  const requestedSources: string[] = [];
  let activeTranslations = 0;
  let largestBatch = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/courses/")) return Response.json({ items: images });
    if (url.includes("/knowledge/search")) return Response.json({ items: chunks });
    const id = url.match(/\/assets\/([^/]+)/)![1];
    const image = images.find((item) => item.id === id)!;
    if (!url.endsWith("/translate")) {
      requestedSources.push(id);
      return Response.json(image);
    }
    activeTranslations += 1;
    largestBatch = Math.max(largestBatch, activeTranslations);
    return new Promise<Response>((resolve) => waiting.push(() => {
      activeTranslations -= 1;
      resolve(Response.json({ ...image, chineseContent: `${image.title}的中文概览。` }));
    }));
  }));
  render(folder());

  await waitFor(() => expect(waiting).toHaveLength(3));
  expect(requestedSources).toEqual(["photo-1", "photo-2", "photo-3"]);
  for (let batch = 0; batch < 4; batch += 1) {
    await waitFor(() => expect(waiting).toHaveLength(3));
    await act(async () => waiting.splice(0).forEach((finish) => finish()));
  }
  expect(await knowledgePanel().findByText("图片资料12的中文概览。")).toBeInTheDocument();
  expect(knowledgePanel().getAllByRole("article")).toHaveLength(12);
  expect(requestedSources).toHaveLength(12);
  expect(requestedSources).not.toContain("photo-13");
  expect(largestBatch).toBe(3);
});

test("switching folders aborts an old translation and cannot display its late result", async () => {
  let oldSignal!: AbortSignal;
  let finishOld!: (response: Response) => void;
  const nextCourse = { ...course, id: "folder-2", title: "新的文件夹" };
  const nextPhoto = { ...photo, id: "new-photo", courseId: nextCourse.id, title: "新的图片资料",
    chineseContent: "新文件夹的中文资料。" };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const nextFolder = url.includes(nextCourse.id);
    if (url.includes("/courses/")) return Response.json({ items: [nextFolder ? nextPhoto : photo] });
    if (url.includes("/knowledge/search")) return Response.json({ items: [nextFolder
      ? { ...chunk, id: "new-chunk", courseId: nextCourse.id, assetId: nextPhoto.id, assetTitle: nextPhoto.title } : chunk] });
    if (url.endsWith("/translate")) {
      oldSignal = init?.signal as AbortSignal;
      return new Promise<Response>((resolve) => { finishOld = resolve; });
    }
    return Response.json(url.endsWith(nextPhoto.id) ? nextPhoto : photo);
  }));
  const view = render(folder());
  await waitFor(() => expect(oldSignal).toBeDefined());

  view.rerender(folder({ course: nextCourse }));
  expect(await knowledgePanel().findByText("新文件夹的中文资料。")).toBeInTheDocument();
  expect(oldSignal.aborted).toBe(true);
  await act(async () => finishOld(Response.json({ ...photo, chineseContent: "旧文件夹的迟到译文。" })));
  expect(knowledgePanel().queryByText("旧文件夹的迟到译文。")).not.toBeInTheDocument();
  expect(knowledgePanel().queryByText(photo.title)).not.toBeInTheDocument();
});
