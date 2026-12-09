import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import AssetDetailPage from "../src/pages/AssetDetailPage";
import type { AssetDetail } from "../src/types";

const asset: AssetDetail = {
  id: "preview-one", courseId: "course-one", courseTitle: "内容预览", kind: "file",
  title: "图文课件", originalName: "课件.pdf", mimeType: "application/pdf", status: "ready",
  summary: "摘要", content: "提取的文字内容", tags: [], knowledgeCount: 0, error: null,
  createdAt: "2026-12-09T01:00:00Z", updatedAt: "2026-12-09T01:00:00Z", chunks: [], fileAvailable: true,
};
const mediaId = "1234567890abcdef12345678";
const officePreview = { kind: "docx", pages: [{title: "文档", blocks: [
  {type: "paragraph", text: "正文图文一起阅读"},
  {type: "table", rows: [["概念", "定义"], ["图", "顶点与边"]]},
  {type: "image", mediaId, alt: "课程中的插图"},
]}]};
function json(body: unknown, status = 200) { return Response.json(body, {status}); }
function stubAsset(value: AssetDetail, preview: unknown = officePreview, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith("/file/preview") ? json(preview, status) : json(value)
  ));
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("saved PDF renders the authenticated original inline while preserving download", async () => {
  stubAsset(asset, {kind: "pdf", pages: []});
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  const frame = await screen.findByTitle("原始 PDF 预览");
  expect(frame.getAttribute("src")).toMatch(/\/api\/assets\/preview-one\/file\?inline=true$/);
  expect(screen.getByRole("link", {name: "下载原始文件"}).getAttribute("href")).toMatch(/\/api\/assets\/preview-one\/file$/);
  expect(screen.getByText("提取的文字内容")).toBeVisible();
});

test.each(["docx", "pptx"])("%s preview renders real text tables and tenant-local images", async (kind) => {
  stubAsset({...asset, originalName: `课件.${kind}`, mimeType: null}, {...officePreview, kind});
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  expect(await screen.findByText("正文图文一起阅读")).toBeVisible();
  expect(screen.getByRole("cell", {name: "顶点与边"})).toBeVisible();
  expect(screen.getByRole("img", {name: "课程中的插图"}).getAttribute("src")).toMatch(/\/api\/assets\/preview-one\/file\/preview\/media\/1234567890abcdef12345678$/);
  expect(screen.getByRole("link", {name: "下载原始文件"})).toBeVisible();
});

test("missing original is explicit instead of silently hiding content", async () => {
  stubAsset({...asset, fileAvailable: false});
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("原始文件暂不可用");
  expect(screen.getByText("提取的文字内容")).toBeVisible();
});

test("a failed preview keeps original download and supports an explicit retry", async () => {
  let failed = true;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith("/file/preview") ? (failed ? json({detail: "preview_too_large"},422) : json(officePreview)) : json({...asset, originalName: "课件.docx"})
  ));
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("下载原始文件");
  expect(screen.getByRole("link", {name: "下载原始文件"})).toBeVisible();
  failed = false;
  fireEvent.click(screen.getByRole("button", {name: "重新加载预览"}));
  expect(await screen.findByText("正文图文一起阅读")).toBeVisible();
});

test("note source links are readable without executing HTML or fetching external pictures", async () => {
  stubAsset({...asset, kind: "note", mimeType: null, originalName: null, fileAvailable: false,
    content: "# 视频资料链接\n\n[官方课程](https://mooc1.chaoxing.com/course/1)\n\n[坏链接](javascript:alert(1))\n\n![外部追踪图片](https://evil.example/image.png)\n\n<script>alert(1)</script>",
  });
  const {container} = render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  expect(await screen.findByRole("link", {name: "官方课程"})).toHaveAttribute("href", "https://mooc1.chaoxing.com/course/1");
  expect(screen.queryByRole("link", {name: "坏链接"})).not.toBeInTheDocument();
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector('img[src^="https://evil.example"]')).toBeNull();
  expect(screen.queryByTitle("原始 PDF 预览")).not.toBeInTheDocument();
});

test("switching assets aborts and ignores a late preview from the previous asset", async () => {
  let resolveOld!: (response: Response) => void;
  let oldSignal: AbortSignal | null | undefined;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/preview-one/file/preview")) {
      oldSignal = init?.signal;
      return new Promise<Response>((resolve) => {resolveOld = resolve;});
    }
    if (url.endsWith("/file/preview")) return json({kind: "pdf", pages: []});
    return json({...asset, id: url.includes("preview-two") ? "preview-two" : "preview-one"});
  }));
  const props = {onBack: vi.fn()};
  const view = render(<AssetDetailPage assetId="preview-one" {...props} />);
  await waitFor(() => expect(oldSignal).toBeDefined());
  view.rerender(<AssetDetailPage assetId="preview-two" {...props} />);
  expect((await screen.findByTitle("原始 PDF 预览")).getAttribute("src")).toMatch(/\/api\/assets\/preview-two\/file\?inline=true$/);
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => {resolveOld(json(officePreview));});
  expect(screen.queryByText("正文图文一起阅读")).not.toBeInTheDocument();
});

test("malformed preview cannot smuggle an external media source into the page", async () => {
  stubAsset({...asset, originalName: "课件.docx"}, {...officePreview, pages: [{title: "bad", blocks: [{type: "image", mediaId: "https://evil.example/image", alt: "外部图"}]}]});
  const {container} = render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(container.querySelector('img[src*="evil.example"]')).toBeNull();
  expect(screen.getByRole("link", {name: "下载原始文件"})).toBeVisible();
});

test("a failed document image offers retry without losing the download fallback", async () => {
  stubAsset({...asset, originalName: "课件.docx"});
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  const image = await screen.findByRole("img", {name: "课程中的插图"});
  fireEvent.error(image);
  expect(screen.getByRole("alert")).toHaveTextContent("部分图片未能加载");
  const retry = screen.getByRole("button", {name: "重新加载预览"});
  expect(screen.getByRole("link", {name: "下载原始文件"})).toBeVisible();
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(await screen.findByRole("img", {name: "课程中的插图"})).toBeVisible();
});

test("unsupported formats show a clear fallback without a pointless preview request", async () => {
  stubAsset({...asset, originalName: "课程.txt", mimeType: "text/plain"});
  render(<AssetDetailPage assetId={asset.id} onBack={vi.fn()} />);
  expect(await screen.findByText(/此格式暂不支持在线预览/)).toBeVisible();
  expect(screen.getByRole("link", {name: "下载原始文件"})).toBeVisible();
  expect(screen.getByText("提取的文字内容")).toBeVisible();
});
