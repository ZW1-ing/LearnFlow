import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  FolderPlus,
  LoaderCircle,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import type { Course, CourseInput } from "../types";

interface Props {
  courses: Course[];
  loading: boolean;
  error: string | null;
  onCreate: (input: CourseInput) => Promise<unknown>;
  onOpen: (courseId: string) => void;
  onRefresh: () => void;
  onDelete: (courseId: string) => Promise<void>;
  startCreating?: boolean;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "刚刚更新"
    : date.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

export default function CoursesPage({
  courses,
  loading,
  error,
  onCreate,
  onOpen,
  onRefresh,
  onDelete,
  startCreating = false,
}: Props) {
  const [creating, setCreating] = useState(startCreating);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (startCreating) setCreating(true);
  }, [startCreating]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    setActionError(null);
    setNotice(null);
    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
      });
      setNotice(`课程《${title.trim()}》已创建`);
      setTitle("");
      setDescription("");
      setCreating(false);
    } catch (caught) {
      setActionError(
        caught instanceof Error ? caught.message : "课程创建失败",
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async (course: Course) => {
    if (
      !window.confirm(
        `删除《${course.title}》将同时删除其中的资料和知识片段，确定继续吗？`,
      )
    ) {
      return;
    }
    setActionError(null);
    setNotice(null);
    try {
      await onDelete(course.id);
      setNotice(`课程《${course.title}》已删除`);
    } catch (caught) {
      setActionError(
        caught instanceof Error ? caught.message : "课程删除失败",
      );
    }
  };

  return (
    <div className="page-stack courses-page">
      <section className="knowledge-section-heading">
        <div>
          <span className="eyebrow">COURSE SPACES</span>
          <h2>把资料放回它们所属的课程</h2>
          <p>每门课程拥有独立的资料、笔记、知识点和学习进度。</p>
        </div>
        <button
          className="primary-button"
          onClick={() => {
            setCreating((value) => !value);
            setActionError(null);
          }}
        >
          <FolderPlus size={17} />
          创建课程
        </button>
      </section>

      {notice ? (
        <div className="knowledge-notice" role="status">
          {notice}
        </div>
      ) : null}

      {actionError ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{actionError}</p>
        </div>
      ) : null}

      {creating ? (
        <form className="course-create-form" onSubmit={create}>
          <div className="section-heading compact-heading">
            <div>
              <span className="eyebrow">NEW COURSE</span>
              <h2>创建课程空间</h2>
            </div>
          </div>
          <label>
            课程名称
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：数据结构、机器学习、思政实践"
              maxLength={80}
              autoFocus
            />
          </label>
          <label>
            课程说明
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="这门课当前在学什么？"
              rows={3}
              maxLength={500}
            />
          </label>
          <div className="course-form-actions">
            <button
              className="text-button"
              type="button"
              onClick={() => setCreating(false)}
            >
              取消
            </button>
            <button
              className="primary-button"
              disabled={saving || !title.trim()}
              type="submit"
            >
              {saving ? <LoaderCircle className="spin" size={17} /> : null}
              {saving ? "正在创建" : "保存课程"}
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <div className="loading-panel">
          <LoaderCircle className="spin" size={20} />
          正在读取课程空间
        </div>
      ) : null}

      {error ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{error}</p>
          <button className="secondary-button" onClick={onRefresh}>
            <RefreshCw size={16} />
            重新加载
          </button>
        </div>
      ) : null}

      {!loading && !error && courses.length === 0 ? (
        <div className="knowledge-empty-state">
          <span className="knowledge-empty-icon">
            <BookOpen size={28} />
          </span>
          <h2>还没有课程空间</h2>
          <p>先创建一门课程，再把资料、照片和笔记放进去。</p>
          <button className="primary-button" onClick={() => setCreating(true)}>
            创建第一门课程
          </button>
        </div>
      ) : null}

      {courses.length ? (
        <section className="course-card-grid">
          {courses.map((course) => (
            <article className="course-card" key={course.id}>
              <span
                className="course-color"
                style={{ background: course.color }}
              />
              <div className="course-card-top">
                <span className="course-monogram">
                  {course.title.slice(0, 1)}
                </span>
                <span>{formatDate(course.updatedAt)}</span>
              </div>
              <h3>{course.title}</h3>
              <p>{course.description || "暂未填写课程说明"}</p>
              <dl className="course-stat-row">
                <div>
                  <dt>资料</dt>
                  <dd>{course.assetCount}</dd>
                </div>
                <div>
                  <dt>知识点</dt>
                  <dd>{course.knowledgeCount}</dd>
                </div>
              </dl>
              <div className="course-card-actions">
                <button
                  className="secondary-button"
                  onClick={() => onOpen(course.id)}
                >
                  打开课程
                  <ArrowRight size={15} />
                </button>
                <button
                  className="course-delete"
                  aria-label={`删除 ${course.title}`}
                  onClick={() => void remove(course)}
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
