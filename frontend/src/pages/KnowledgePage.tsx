import {
  AlertCircle,
  ArrowRight,
  LibraryBig,
  LoaderCircle,
  Search,
  Tags,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { knowledgeApi } from "../api";
import LibraryAssetList from "../components/LibraryAssetList";
import type { KnowledgeChunk } from "../types";

interface Props {
  tags: string[];
  onOpenAsset: (assetId: string, opener?: HTMLButtonElement) => void;
  onCapture?: (opener: HTMLButtonElement) => void;
  revision?: number;
  initialQuery?: string;
  initialTag?: string | null;
}

export default function KnowledgePage({
  tags, onOpenAsset, onCapture, revision = 0, initialQuery = "", initialTag = null,
}: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedTag, setSelectedTag] = useState<string | null>(initialTag);
  const [results, setResults] = useState<KnowledgeChunk[]>([]);
  const [loading, setLoading] = useState(Boolean(initialQuery.trim() || initialTag));
  const [searched, setSearched] = useState(Boolean(initialQuery.trim() || initialTag));
  const [error, setError] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);

  const resetResults = useCallback(() => {
    requestId.current += 1;
    setResults([]);
    setLoading(false);
    setSearched(false);
    setError(null);
  }, []);

  const search = useCallback(async (nextQuery: string, nextTag: string | null) => {
    if (!nextQuery.trim() && !nextTag) {
      resetResults();
      return;
    }
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const nextResults = await knowledgeApi.search(nextQuery, nextTag ?? undefined);
      if (currentRequest === requestId.current) setResults(nextResults);
    } catch (caught) {
      if (currentRequest !== requestId.current) return;
      setError(
        caught instanceof Error ? caught.message : "知识检索失败",
      );
      setResults([]);
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [resetResults]);

  useEffect(() => {
    if (initialQuery.trim() || initialTag) void search(initialQuery, initialTag);
    return () => { requestId.current += 1; };
  }, [initialQuery, initialTag, search]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void search(query, selectedTag);
  };

  const toggleTag = (tag: string) => {
    const next = selectedTag === tag ? null : tag;
    setSelectedTag(next);
    void search(query, next);
  };

  const clearSearch = () => {
    setQuery("");
    setSelectedTag(null);
    resetResults();
    searchInput.current?.focus({ preventScroll: true });
  };

  return (
    <div className="page-stack knowledge-browser">
      <section className="knowledge-search-hero">
        <div className="library-search-copy">
          <span className="eyebrow">KNOWLEDGE LIBRARY</span>
          <h2>从资料里找到答案</h2>
          <p>浏览所有文件夹的资料，也可以按关键词或标签查找。</p>
        </div>
        <div className="library-search-mark" aria-hidden="true">
          <LibraryBig className="library-entry-symbol" size={38} strokeWidth={1.45} />
        </div>
        <form className="knowledge-search-form" role="search" onSubmit={submit}>
          <Search size={20} />
          <input
            ref={searchInput}
            value={query}
            aria-label="搜索知识库"
            onChange={(event) => {
              const value = event.target.value;
              setQuery(value);
              if (searched && query.trim() && !value.trim()) void search("", selectedTag);
            }}
            placeholder="搜索文件夹、资料、标签或正文"
          />
          <button className="primary-button" type="submit" disabled={loading || (!query.trim() && !selectedTag)}>
            {loading ? "搜索中" : "搜索"}
          </button>
        </form>
      </section>

      {tags.length ? (
        <section className="knowledge-filter">
          <div>
            <Tags size={17} />
            <strong>标签筛选</strong>
          </div>
          <div>
            {tags.map((tag) => (
              <button
                key={tag}
                aria-pressed={selectedTag === tag}
                onClick={() => toggleTag(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {searched ? (
        <div className="library-search-reset">
          <button className="secondary-button" type="button" onClick={clearSearch}>查看全部资料</button>
        </div>
      ) : <LibraryAssetList revision={revision} onOpenAsset={onOpenAsset} onCapture={onCapture} />}

      {loading ? (
        <div className="loading-panel" role="status">
          <LoaderCircle className="spin" size={20} />
          正在检索你的个人知识库
        </div>
      ) : null}

      {error ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          {error}
        </div>
      ) : null}

      {!loading && searched && !error && results.length === 0 ? (
        <div className="knowledge-search-placeholder">
          <Search size={27} />
          <h3>没有找到匹配内容，试试更短的关键词或更换标签。</h3>
        </div>
      ) : null}

      {!loading && results.length ? (
        <section className="knowledge-result-list" aria-labelledby="knowledge-results-heading">
          <div className="knowledge-results-heading">
            <h2 id="knowledge-results-heading">搜索结果</h2>
            <span>{results.length} 条知识片段</span>
          </div>
          {results.map((chunk) => (
            <article key={chunk.id}>
              <div className="knowledge-result-source">
                {chunk.courseTitle} · {chunk.assetTitle}
              </div>
              <h3>{chunk.title}</h3>
              <p>{chunk.excerpt}</p>
              <div className="knowledge-result-footer">
                <div>
                  {chunk.tags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
                <button className="library-action" onClick={(event) => onOpenAsset(chunk.assetId, event.currentTarget)}>
                  打开来源
                  <ArrowRight className="library-direction-icon" size={15} aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}
