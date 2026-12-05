import { AlertCircle, ArrowRight, BookOpen, FileText, Image, LoaderCircle, NotebookPen, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { knowledgeApi } from "../api";
import type { KnowledgeAssetListItem } from "../types";

const kindStyle = {
  file: { label: "文件", icon: FileText },
  image: { label: "图片", icon: Image },
  note: { label: "笔记", icon: NotebookPen },
};
const statusLabels = {
  processing: "处理中",
  ready: "",
  ready_image_only: "仅原图",
  failed: "解析失败",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" });

interface Props {
  revision: number;
  onOpenAsset: (id: string, opener: HTMLButtonElement) => void;
  onCapture?: (opener: HTMLButtonElement) => void;
}

interface BrowseState {
  items: KnowledgeAssetListItem[];
  total: number | null;
  offset: number;
  loading: boolean;
  failedOffset: number | null;
}

export default function LibraryAssetList({ revision, onOpenAsset, onCapture }: Props) {
  const [view, setView] = useState<BrowseState>({
    items: [], total: null, offset: 0, loading: true, failedOffset: null,
  });
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (offset: number) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setView((previous) => ({ ...previous, loading: true, failedOffset: null }));
    try {
      const page = await knowledgeApi.browseAssets(offset, controller.signal);
      if (controller.signal.aborted) return;
      setView((previous) => ({
        items: offset === 0 ? page.items : [...new Map(
          [...previous.items, ...page.items].map((item) => [item.id, item]),
        ).values()],
        total: page.total,
        offset: page.items.length ? offset + page.items.length : page.total,
        loading: false,
        failedOffset: null,
      }));
    } catch {
      if (controller.signal.aborted) return;
      setView((previous) => ({ ...previous, loading: false, failedOffset: offset }));
    }
  }, []);

  useEffect(() => {
    void load(0);
    return () => request.current?.abort();
  }, [load, revision]);

  return (
    <section className="library-browse" aria-labelledby="library-browse-heading">
      <header className="knowledge-results-heading">
        <div>
          <h2 id="library-browse-heading">全部资料</h2>
          <p>来自所有知识文件夹，按添加时间排序</p>
        </div>
        {view.total !== null ? <span>共 {view.total} 份资料</span> : null}
      </header>
      {view.items.length ? (
        <ul className="library-browse-grid">
          {view.items.map((asset) => {
            const { label, icon: Icon } = kindStyle[asset.kind];
            const date = new Date(asset.createdAt);
            const created = Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
            return (
              <li key={asset.id}>
                <button
                  className="library-browse-card library-action"
                  data-kind={asset.kind}
                  aria-label={`打开资料：${asset.title}`}
                  id={`library-asset-${asset.id}`}
                  onClick={(event) => onOpenAsset(asset.id, event.currentTarget)}
                >
                  <span className="library-browse-icon"><Icon size={20} aria-hidden="true" /></span>
                  <span className="library-browse-copy">
                    <strong>{asset.title}</strong>
                    <small>{asset.courseTitle}{created ? ` · ${created}` : ""}</small>
                    <small>
                      {label}{statusLabels[asset.status] ? ` · ${statusLabels[asset.status]}` : ""}
                    </small>
                  </span>
                  <ArrowRight className="library-direction-icon" size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {view.loading && !view.items.length ? (
        <div className="loading-panel" role="status">
          <LoaderCircle className="spin" size={20} aria-hidden="true" />
          正在加载你的资料
        </div>
      ) : null}
      {view.failedOffset !== null ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          资料列表暂时无法加载。
          <button className="secondary-button" onClick={() => void load(view.failedOffset ?? 0)}>重新加载</button>
        </div>
      ) : null}
      {view.total === 0 && !view.loading && view.failedOffset === null ? (
        <div className="knowledge-search-placeholder">
          <BookOpen size={28} aria-hidden="true" />
          <h3>还没有资料</h3>
          <p>添加文件、照片或笔记后，就能在这里找到它们。</p>
          {onCapture ? (
            <button className="primary-button" onClick={(event) => onCapture(event.currentTarget)}>
              <Plus size={17} aria-hidden="true" /> 添加第一份资料
            </button>
          ) : null}
        </div>
      ) : null}
      {view.items.length > 0 && view.total !== null && view.offset < view.total && view.failedOffset === null ? (
        <div className="library-browse-more">
          <button className="secondary-button" disabled={view.loading} onClick={() => void load(view.offset)}>
            {view.loading ? "正在加载…" : "加载更多资料"}
          </button>
          <span role="status">已显示 {view.items.length} / {view.total} 份</span>
        </div>
      ) : null}
    </section>
  );
}
