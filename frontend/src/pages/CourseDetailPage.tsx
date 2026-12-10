import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  FileText,
  FolderClosed,
  Image,
  LoaderCircle,
  NotebookPen,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { knowledgeApi } from "../api";
import ImageKnowledgePreview, { createImagePreviewQueue } from "../components/ImageKnowledgePreview";
import type { Course, KnowledgeAsset, KnowledgeChunk } from "../types";

interface Props {
  course: Course;
  onBack: () => void;
  backLabel?: string;
  onCapture: (courseId: string, opener?: HTMLButtonElement) => void;
  onOpenAsset: (assetId: string, opener?: HTMLButtonElement) => void;
  onAssetsChanged?: () => void;
}

const kindLabels = {
  file: "课程文件",
  image: "课堂图片",
  note: "快速笔记",
} as const;

const statusLabels = {
  processing: "处理中",
  ready: "已入库",
  ready_image_only: "图片已保存",
  failed: "处理失败",
} as const;

function AssetIcon({ kind }: { kind: KnowledgeAsset["kind"] }) {
  if (kind === "image") return <Image size={20} />;
  if (kind === "note") return <NotebookPen size={20} />;
  return <FileText size={20} />;
}

function useFolderSection<T>(fetchItems: () => Promise<T[]>, fallbackError: string) {
  const [state, setState] = useState<{ items: T[]; loading: boolean; error: string | null }>({
    items: [],
    loading: true,
    error: null,
  });
  const latestRequest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latestRequest.current;
    setState({ items: [], loading: true, error: null });
    try {
      const items = await fetchItems();
      if (request === latestRequest.current) setState({ items, loading: false, error: null });
    } catch (caught) {
      if (request === latestRequest.current) {
        setState({
          items: [],
          loading: false,
          error: caught instanceof Error ? caught.message : fallbackError,
        });
      }
    }
  }, [fallbackError, fetchItems]);

  useEffect(() => {
    void reload();
    return () => { latestRequest.current += 1; };
  }, [reload]);

  return { ...state, reload };
}

export default function CourseDetailPage({
  course,
  onBack,
  backLabel = "返回知识文件夹",
  onCapture,
  onOpenAsset,
  onAssetsChanged,
}: Props) {
  const fetchAssets = useCallback(() => knowledgeApi.listAssets(course.id), [course.id]);
  const fetchChunks = useCallback(() => knowledgeApi.search("", undefined, course.id), [course.id]);
  const {
    items: assets, loading: assetsLoading, error: assetsError, reload: reloadAssets,
  } = useFolderSection<KnowledgeAsset>(fetchAssets, "文件夹资料加载失败");
  const {
    items: chunks, loading: chunksLoading, error: chunksError, reload: reloadChunks,
  } = useFolderSection<KnowledgeChunk>(fetchChunks, "文件夹知识点加载失败");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const imagePreviewQueue = useMemo(() => createImagePreviewQueue(), [course.id]);

  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const seenImages = new Set<string>();
  const knowledgeCards = chunks.filter((chunk) => chunk.courseId === course.id).flatMap((chunk) => {
    const source = assetsById.get(chunk.assetId);
    const imageAsset = source?.kind === "image" ? source : undefined;
    if (imageAsset && seenImages.has(imageAsset.id)) return [];
    if (imageAsset) seenImages.add(imageAsset.id);
    return [{ chunk, source, imageAsset }];
  });

  const removeAsset = async (asset: KnowledgeAsset) => {
    if (!window.confirm(`删除资料《${asset.title}》及其知识片段？`)) return;
    setDeleteError(null);
    try {
      await knowledgeApi.deleteAsset(asset.id);
      onAssetsChanged?.();
      void reloadAssets();
      void reloadChunks();
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : "资料删除失败");
    }
  };

  const tags = Array.from(new Set(assets.flatMap((asset) => asset.tags)));

  return (
    <div className="page-stack course-detail-page">
      <nav className="course-detail-toolbar" aria-label="文件夹导航">
        <button className="knowledge-back library-action library-action-back" type="button" onClick={onBack}>
          <ArrowLeft className="library-direction-icon" size={16} aria-hidden="true" />
          {backLabel}
        </button>
      </nav>

      <section className="course-detail-hero">
        <span className="course-monogram large" key={course.id} aria-hidden="true">
          <FolderClosed className="library-entry-symbol" size={30} strokeWidth={1.5} />
        </span>
        <div>
          <span className="eyebrow">个人知识文件夹</span>
          <h2>{course.title}</h2>
          <p>{course.description || "把资料、照片、笔记和知识点集中到这里。"}</p>
          <div className="course-detail-meta">
            <span>{course.assetCount} 份资料</span>
            <span>{course.knowledgeCount} 个知识片段</span>
          </div>
        </div>
        <button
          className="primary-button"
          onClick={(event) => onCapture(course.id, event.currentTarget)}
        >
          <Plus size={17} />
          添加知识
        </button>
      </section>

      {tags.length ? (
        <div className="course-tag-row" aria-label="课程标签">
          {tags.map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      ) : null}

      <section className="folder-knowledge-panel">
        <div className="knowledge-section-heading compact-heading">
          <div>
            <span className="eyebrow">提取的知识</span>
            <h2>文件夹知识点</h2>
          </div>
          <span className="soft-badge">{knowledgeCards.length} 条</span>
        </div>
        {chunksLoading || assetsLoading ? (
          <div className="loading-panel" role="status">
            <LoaderCircle className="spin" size={20} />
            正在读取知识点
          </div>
        ) : chunksError ? (
          <div className="error-panel" role="alert">
            <AlertCircle size={18} />
            <p>{chunksError}</p>
            <button className="secondary-button" onClick={() => void reloadChunks()}>
              <RefreshCw size={16} />
              重新加载知识点
            </button>
          </div>
        ) : knowledgeCards.length ? (
          <div className="folder-knowledge-list">
            {knowledgeCards.slice(0, 12).map(({ chunk, source, imageAsset }) => (
              <article key={`${course.id}:${imageAsset?.id ?? chunk.id}`}>
                <span className="folder-knowledge-icon">
                  <BookMarked size={16} />
                </span>
                <div>
                  <strong>{imageAsset?.title || (source ? chunk.title : chunk.assetTitle)}</strong>
                  {imageAsset ? (
                    <ImageKnowledgePreview assetId={imageAsset.id} queue={imagePreviewQueue} />
                  ) : (
                    <p className="folder-knowledge-excerpt">
                      {source ? chunk.excerpt : "来源资料信息暂不可用，可查看来源。"}
                    </p>
                  )}
                  <small className="folder-knowledge-source">来源：{imageAsset?.title || chunk.assetTitle}</small>
                </div>
                <button className="library-action" onClick={(event) => onOpenAsset(chunk.assetId, event.currentTarget)}>
                  查看来源
                  <ArrowRight className="library-direction-icon" size={14} aria-hidden="true" />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="folder-knowledge-empty">
            添加资料或快速笔记后，知识点会自动出现在这里。
          </p>
        )}
      </section>

      <section className="knowledge-section-heading compact-heading">
        <div>
          <span className="eyebrow">课程资料</span>
          <h2>文件夹资料</h2>
        </div>
        <span className="soft-badge">{assets.length} 项</span>
      </section>

      {assetsLoading ? (
        <div className="loading-panel" role="status">
          <LoaderCircle className="spin" size={20} />
          正在读取文件夹内容
        </div>
      ) : null}

      {assetsError ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{assetsError}</p>
          <button className="secondary-button" onClick={() => void reloadAssets()}>
            <RefreshCw size={16} />
            重新加载资料
          </button>
        </div>
      ) : null}

      {deleteError ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{deleteError}</p>
        </div>
      ) : null}

      {!assetsLoading && !assetsError && assets.length === 0 ? (
        <div className="knowledge-empty-state">
          <span className="knowledge-empty-icon">
            <BookOpen size={28} />
          </span>
          <h2>这个文件夹还没有资料</h2>
          <p>上传老师课件、拍下板书，或直接记录第一条课堂笔记。</p>
          <button
            className="primary-button"
            onClick={(event) => onCapture(course.id, event.currentTarget)}
          >
            添加第一份资料
          </button>
        </div>
      ) : null}

      {assets.length ? (
        <section className="asset-list">
          {assets.map((asset) => (
            <article className="asset-card" key={asset.id}>
              {asset.kind === "image" ? (
                <img
                  className="asset-thumbnail"
                  src={knowledgeApi.assetFileUrl(asset.id)}
                  alt=""
                />
              ) : (
                <span className="asset-kind-icon">
                  <AssetIcon kind={asset.kind} />
                </span>
              )}
              <div className="asset-card-main">
                <div className="asset-card-meta">
                  <span>{kindLabels[asset.kind]}</span>
                  <span data-status={asset.status}>
                    {statusLabels[asset.status]}
                  </span>
                </div>
                <h3>{asset.title}</h3>
                <p>{asset.kind === "image"
                  ? "图片资料，可查看原图与整理后的中文内容。"
                  : asset.summary || "资料已保存，等待查看正文。"}</p>
                <div className="asset-card-tags">
                  {asset.tags.slice(0, 4).map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                  <small>{asset.knowledgeCount} 个知识片段</small>
                </div>
              </div>
              <div className="asset-card-actions">
                <button
                  className="secondary-button library-action"
                  onClick={(event) => onOpenAsset(asset.id, event.currentTarget)}
                >
                  打开资料
                  <ArrowRight className="library-direction-icon" size={15} aria-hidden="true" />
                </button>
                <button
                  className="course-delete"
                  aria-label={`删除资料 ${asset.title}`}
                  onClick={() => void removeAsset(asset)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}
