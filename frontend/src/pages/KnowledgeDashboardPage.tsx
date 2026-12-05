import {
  ArrowRight,
  BookOpen,
  Boxes,
  FileText,
  FilePlus2,
  FolderClosed,
  FolderPlus,
  Image,
  LibraryBig,
  LoaderCircle,
  NotebookPen,
  Pause,
  Play,
  Search,
  Sparkles,
  Tags,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import KnowledgeAtlas from "../components/KnowledgeAtlas";
import type { KnowledgeOverview } from "../types";

const folderColors = ["mint", "violet", "blue", "gold"] as const;
const assetIcons = { file: FileText, image: Image, note: NotebookPen };
const motionStorageKey = "learnflow.dashboard.motion";

function readMotionPaused(): boolean {
  try {
    return localStorage.getItem(motionStorageKey) === "paused";
  } catch {
    return false;
  }
}

interface Props {
  overview: KnowledgeOverview | null;
  loading?: boolean;
  error?: string | null;
  onCapture: () => void;
  onOpenCourse: (courseId: string) => void;
  onOpenAsset: (assetId: string) => void;
  onOpenKnowledge: () => void;
  onSearch?: (query: string, tag?: string | null) => void;
  onOpenCourses?: () => void;
  onCreateCourse: () => void;
  onRefresh?: () => void;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? ""
    : date.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

export default function KnowledgeDashboardPage({
  overview,
  loading = false,
  error = null,
  onCapture,
  onOpenCourse,
  onOpenAsset,
  onOpenKnowledge,
  onSearch,
  onOpenCourses,
  onCreateCourse,
  onRefresh,
}: Props) {
  const [query, setQuery] = useState("");
  const [motionPaused, setMotionPaused] = useState(readMotionPaused);
  const motionLabel = motionPaused ? "播放动效" : "暂停动效";

  const toggleMotion = () => {
    const next = !motionPaused;
    setMotionPaused(next);
    try {
      localStorage.setItem(motionStorageKey, next ? "paused" : "playing");
    } catch {
      // The control still works when browser storage is unavailable.
    }
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    if (onSearch) onSearch(query.trim());
    else onOpenKnowledge();
  };

  if (loading && !overview) {
    return (
      <div className="loading-panel knowledge-dashboard-loading">
        <LoaderCircle className="spin" size={22} />
        正在构建你的个人知识空间
      </div>
    );
  }

  if (error && !overview) {
    return <div className="error-panel" role="alert">
      {error}
      {onRefresh ? <button className="secondary-button" onClick={onRefresh}>重新加载</button> : null}
    </div>;
  }

  const empty = !overview || overview.courseCount === 0;
  const data =
    overview ??
    ({
      courseCount: 0,
      assetCount: 0,
      knowledgeCount: 0,
      pendingCount: 0,
      recentAssets: [],
      courses: [],
      topTags: [],
    } satisfies KnowledgeOverview);

  return (
    <div className="page-stack knowledge-dashboard" data-motion={motionPaused ? "paused" : "playing"}>
      <section className="dashboard-hero" aria-labelledby="dashboard-intro">
        <KnowledgeAtlas />
        <div className="dashboard-hero-content">
          <span className="dashboard-hero-kicker"><span /> 知识管理 · 学习工作台</span>
          <h2 id="dashboard-intro">把零散资料变成<br /><em>自己的知识库</em></h2>
          <p>把课程资料和学习笔记收在一处，想复习时随时找得到。</p>
          <div className="dashboard-command-bar">
            <form role="search" aria-label="搜索个人资料" onSubmit={submitSearch}>
              <Search size={19} aria-hidden="true" />
              <input aria-label="搜索个人资料" value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索资料、笔记或知识点" />
              <button className="primary-button" type="submit" disabled={!query.trim()}>
                搜索 <ArrowRight size={15} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
        <button className="dashboard-motion-control" type="button" onClick={toggleMotion}
          aria-label={motionLabel} title={motionLabel}>
          {motionPaused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
        </button>
      </section>

      {error ? (
        <div className="error-panel" role="alert">
          {error}
          {onRefresh ? (
            <button className="secondary-button" onClick={onRefresh}>
              重新加载
            </button>
          ) : null}
        </div>
      ) : null}

      <section className="knowledge-stats" aria-label="知识库统计">
        <article>
          <span className="knowledge-stat-icon" aria-hidden="true"><BookOpen size={19} /></span>
          <span className="knowledge-stat-label">知识文件夹</span>
          <strong>{data.courseCount}</strong>
        </article>
        <article>
          <span className="knowledge-stat-icon" aria-hidden="true"><LibraryBig size={19} /></span>
          <span className="knowledge-stat-label">个人资料</span>
          <strong>{data.assetCount}</strong>
        </article>
        <article>
          <span className="knowledge-stat-icon" aria-hidden="true"><Sparkles size={19} /></span>
          <span className="knowledge-stat-label">知识片段</span>
          <strong>{data.knowledgeCount}</strong>
        </article>
        <article>
          <span className="knowledge-stat-icon" aria-hidden="true"><Boxes size={19} /></span>
          <span className="knowledge-stat-label">待整理</span>
          <strong>{data.pendingCount}</strong>
        </article>
      </section>

      {empty ? (
        <div className="knowledge-empty-state dashboard-empty">
          <span className="knowledge-empty-icon">
            <FolderPlus size={30} />
          </span>
          <h2>创建你的第一个知识文件夹</h2>
          <p>每个文件夹独立存放资料、照片、笔记和提取出的知识点。</p>
          <button className="primary-button" onClick={onCreateCourse}>
            创建第一个文件夹
          </button>
        </div>
      ) : (
        <>
          <section className="knowledge-dashboard-grid">
            <div className="knowledge-panel">
              <div className="knowledge-panel-heading">
                <div>
                  <h2>我的文件夹</h2>
                  <small>按课程或主题归档资料</small>
                </div>
                <button className="text-button" onClick={onCreateCourse}>
                  <FolderPlus size={16} />
                  新建文件夹
                </button>
              </div>
              <div className="knowledge-course-list">
                {data.courses.slice(0, 6).map((course, index) => (
                  <button
                    className="knowledge-course-row"
                    data-tone={folderColors[index % folderColors.length]}
                    key={course.id}
                    onClick={() => onOpenCourse(course.id)}
                  >
                    <span className="dashboard-folder-icon" aria-hidden="true"><FolderClosed size={21} /></span>
                    <div>
                      <strong>{course.title}</strong>
                      <small>
                        {course.assetCount} 份资料 · {course.knowledgeCount} 个片段
                      </small>
                    </div>
                    <ArrowRight size={16} />
                  </button>
                ))}
              </div>
              {data.courses.length > 6 && onOpenCourses ? (
                <button className="text-button dashboard-view-all" onClick={onOpenCourses}>
                  查看全部 {data.courseCount} 个文件夹 <ArrowRight size={15} />
                </button>
              ) : null}
            </div>

            <div className="knowledge-panel recent-panel">
              <div className="knowledge-panel-heading">
                <div>
                  <h2>最近添加</h2>
                  <small>按添加时间排序</small>
                </div>
                <button className="text-button" onClick={onOpenKnowledge}>
                  查看知识库
                </button>
              </div>
              {data.recentAssets.length ? (
                <div className="recent-asset-list">
                  {data.recentAssets.slice(0, 6).map((asset) => {
                    const Icon = assetIcons[asset.kind] ?? FileText;
                    return (
                      <button
                        key={asset.id}
                        data-kind={asset.kind}
                        onClick={() => onOpenAsset(asset.id)}
                      >
                        <span aria-hidden="true">
                          <Icon size={17} />
                        </span>
                        <div>
                          <strong>{asset.title}</strong>
                          <small>
                            {asset.courseTitle}
                            {formatDate(asset.createdAt)
                              ? ` · ${formatDate(asset.createdAt)}`
                              : ""}
                          </small>
                        </div>
                        <ArrowRight size={15} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="recent-empty">
                  <FilePlus2 size={24} />
                  <p>还没有资料</p>
                  <button className="text-button" onClick={onCapture}>添加第一份资料</button>
                </div>
              )}
            </div>
          </section>

          {data.topTags.length ? (
            <section className="knowledge-tags-panel">
              <div>
                <Tags size={18} />
                <strong>常用标签</strong>
              </div>
              <div>
                {data.topTags.map((tag) => (
                  <button key={tag} onClick={() => onSearch ? onSearch("", tag) : onOpenKnowledge()}>
                    {tag}
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
