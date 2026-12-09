import {
  AlertCircle,
  ArrowLeft,
  Download,
  FileText,
  Image,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { knowledgeApi } from "../api";
import AssetImagePreview from "../components/AssetImagePreview";
import DocumentPreview from "../components/DocumentPreview";
import SafeSourceContent from "../components/SafeSourceContent";
import { imageOcrNotice } from "../knowledge-feedback";
import type { AssetDetail } from "../types";

interface Props {
  assetId: string;
  onBack: () => void;
}

const statusLabels = {
  processing: "仍在处理",
  ready: "已完成知识提取",
  ready_image_only: "原图已保存",
  failed: "处理失败",
} as const;

export default function AssetDetailPage({ assetId, onBack }: Props) {
  const [asset, setAsset] = useState<AssetDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const assetRequest = useRef<AbortController | null>(null);
  const [previewTrigger, setPreviewTrigger] = useState<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    assetRequest.current?.abort();
    const controller = new AbortController();
    assetRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      const next = await knowledgeApi.getAsset(assetId, controller.signal);
      if (!controller.signal.aborted) setAsset(next);
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "资料加载失败");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [assetId]);

  useEffect(() => {
    setPreviewTrigger(null);
    void load();
    return () => assetRequest.current?.abort();
  }, [load]);

  const fileUrl = knowledgeApi.assetFileUrl(assetId);

  return (
    <div className="page-stack asset-detail">
      <nav className="asset-detail-toolbar" aria-label="资料导航">
        <button className="secondary-button library-action library-action-back" type="button" onClick={onBack}>
          <ArrowLeft className="library-direction-icon" size={18} aria-hidden="true" />
          返回上一页
        </button>
        <span>{loading ? "正在打开资料" : (asset?.title ?? "资料详情")}</span>
      </nav>

      {loading ? (
        <div className="loading-panel asset-detail-loading" role="status">
          <LoaderCircle className="spin" size={22} />
          正在打开资料
        </div>
      ) : error || !asset ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{error ?? "资料不存在"}</p>
          <button className="secondary-button" onClick={() => void load()}>
            <RefreshCw size={16} />
            重新加载
          </button>
        </div>
      ) : (
        <>
          <section className="asset-detail-hero">
            <span className="asset-detail-icon" aria-hidden="true">
              {asset.kind === "image" ? (
                <Image className="library-entry-symbol" size={28} />
              ) : (
                <FileText className="library-entry-symbol" size={28} />
              )}
            </span>
            <div>
              <span className="eyebrow">{asset.courseTitle}</span>
              <h2>{asset.title}</h2>
              <div className="asset-detail-meta">
                <span>{statusLabels[asset.status]}</span>
                <span>{asset.knowledgeCount} 个知识片段</span>
                {asset.originalName ? <span>{asset.originalName}</span> : null}
              </div>
            </div>
            {asset.fileAvailable && asset.kind === "image" ? (
              <button
                className="secondary-button"
                onClick={(event) => setPreviewTrigger(event.currentTarget)}
              >
                <Image size={16} />
                查看原图
              </button>
            ) : asset.fileAvailable ? (
              <a
                className="secondary-button"
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
              >
                <Download size={16} />
                打开原始文件
              </a>
            ) : null}
          </section>

          {asset.status === "ready_image_only" ? (
            <div className="knowledge-inline-warning">
              <AlertCircle size={18} />
              {imageOcrNotice(asset.error)}
            </div>
          ) : null}

          <div className="asset-detail-layout">
            <section className="asset-source-panel">
              <div className="knowledge-panel-heading">
                <div>
                  <span className="eyebrow">SOURCE CONTENT</span>
                  <h2>资料正文</h2>
                </div>
              </div>
              {asset.kind === "image" && asset.fileAvailable ? (
                <button
                  className="asset-image-trigger"
                  type="button"
                  aria-label="放大查看照片"
                  onClick={(event) => setPreviewTrigger(event.currentTarget)}
                >
                  <img
                    className="asset-source-image"
                    src={fileUrl}
                    alt={asset.title}
                  />
                  <span>点击查看完整照片</span>
                </button>
              ) : null}
              {asset.kind === "file" ? <DocumentPreview
                fileUrl={fileUrl}
                fileName={asset.originalName ?? asset.title}
                fileAvailable={asset.fileAvailable}
              /> : asset.kind === "image" && !asset.fileAvailable ? (
                <p className="document-preview-feedback" role="alert">原始图片暂不可用，请重新导入资料以恢复原图。</p>
              ) : null}
              {asset.kind === "note" || asset.mimeType === "text/markdown" ? (
                <SafeSourceContent content={asset.content || "这份资料暂时没有可显示的文字内容。"} />
              ) : (
                <>
                  {asset.kind === "file" ? <h3>提取文字</h3> : null}
                  <pre className="asset-source-text">{asset.content || "这份资料暂时没有可显示的文字内容。"}</pre>
                </>
              )}
            </section>

            <aside className="asset-side-panel">
              <section>
                <span className="eyebrow">TAGS</span>
                <h3>标签</h3>
                <div className="asset-detail-tags">
                  {asset.tags.length ? (
                    asset.tags.map((tag) => <span key={tag}>{tag}</span>)
                  ) : (
                    <p>尚未添加标签</p>
                  )}
                </div>
              </section>

              <section>
                <span className="eyebrow">KNOWLEDGE CHUNKS</span>
                <h3>提取的知识</h3>
                {asset.chunks.length ? (
                  <div className="asset-chunk-list">
                    {asset.chunks.map((chunk) => (
                      <article key={chunk.id}>
                        <strong>{chunk.title}</strong>
                        <p>{chunk.excerpt}</p>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="asset-no-chunks">尚未提取到知识片段。</p>
                )}
              </section>
            </aside>
          </div>
          {previewTrigger ? (
            <AssetImagePreview
              title={asset.title}
              fileUrl={fileUrl}
              fileName={asset.originalName ?? asset.title}
              trigger={previewTrigger}
              onClose={() => setPreviewTrigger(null)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
