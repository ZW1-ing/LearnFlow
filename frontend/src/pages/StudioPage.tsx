import { AlertCircle, ArrowRight, Clock3, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ApiError, api } from "../api";
import AgentTimeline from "../components/AgentTimeline";
import ResourcePanel from "../components/ResourcePanel";
import type {
  AgentEvent,
  Course,
  GenerationRun,
  Learner,
  LearningResource,
  RunSnapshot,
} from "../types";
import type { WorkspaceState, WorkspaceTarget } from "../workspace";

interface Props {
  learner: Learner | null;
  onNeedLearner: () => void;
  workspace: WorkspaceState;
  onWorkspaceChange: (patch: Partial<WorkspaceState>) => void;
  onNavigate: (target: WorkspaceTarget) => void;
  courses: Course[];
}

const topics = [
  "神经网络",
  "机器学习",
  "搜索与问题求解",
  "人工智能伦理",
  "人工智能概述",
];

interface PendingCreation {
  topic: string;
  courseId: string;
  promise: Promise<GenerationRun>;
}

// Navigation must not discard the ID of a task the server already accepted.
const pendingCreations = new Map<string, PendingCreation>();

/**
 * Pick the study topic from the learner's own profile.
 *
 * The studio used to default to "神经网络" regardless of the interview, so a
 * learner who said 数据结构薄弱 still received 神经网络 material. The weak
 * point wins because that is what the resources most need to address, then the
 * stated interest, then the goal.
 */
export function topicFromProfile(learner: Learner | null): string {
  if (!learner) return "";
  const pick = (name: string) => learner.profile.dimensions[name]?.value?.trim();
  for (const name of ["当前薄弱点", "兴趣方向", "学习目标"]) {
    const value = pick(name);
    if (!value) continue;
    // "数据结构比较薄弱" -> "数据结构"; keep the noun, drop the qualifier.
    const cleaned = value
      .replace(
        /(比较|有点|非常|很|特别|较|不太)?(薄弱|较弱|弱|差|不熟悉|不熟|不懂|没掌握|没学过|不太行|不会).*$/,
        "",
      )
      .replace(/^(对|关于)/, "")
      // "操作系统和计算机网络都" -> "操作系统和计算机网络": the qualifier
      // removal can leave a trailing particle behind.
      .replace(/[都也还就才又很太]+$/, "")
      .replace(/[，,、；;。\s]+$/, "")
      .trim();
    if (cleaned) return cleaned;
  }
  return "";
}

export default function StudioPage({
  learner,
  onNeedLearner,
  workspace,
  onWorkspaceChange,
  onNavigate,
  courses,
}: Props) {
  const [topic, setTopic] = useState(workspace.activeTopic);
  const [courseId, setCourseId] = useState(workspace.sourceCourseId ?? "");
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [resources, setResources] = useState<LearningResource[]>([]);
  const [generating, setGenerating] = useState(
    () => Boolean(learner && pendingCreations.has(learner.id)),
  );
  const creation = useRef<PendingCreation | null>(
    learner ? pendingCreations.get(learner.id) ?? null : null,
  );
  const [creationAttempt, setCreationAttempt] = useState(0);
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [recoverable, setRecoverable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viewingLegacyRun = Boolean(workspace.latestRunId && !workspace.sourceCourseId);

  useEffect(() => {
    setTopic(workspace.activeTopic);
  }, [workspace.activeTopic, learner?.id]);

  // With no explicit topic yet, follow the profile instead of a fixed default.
  useEffect(() => {
    if (workspace.activeTopic) return;
    if (!learner) return;
    const derived = topicFromProfile(learner);
    if (derived) {
      setTopic(derived);
      onWorkspaceChange({ activeTopic: derived });
    }
  }, [learner, onWorkspaceChange, workspace.activeTopic]);

  useEffect(() => {
    if (viewingLegacyRun) {
      setCourseId("");
      return;
    }
    const stored = courses.find((course) => course.id === workspace.sourceCourseId);
    const current = courses.find((course) => course.id === courseId);
    const usable = courses.filter((course) => (course.knowledgeCount ?? 0) > 0);
    const probe = topic.slice(0, 2);
    const matching =
      probe.length > 0
        ? usable.find((course) => course.title.includes(probe))
        : undefined;
    const next = stored
      ?? (current && current.knowledgeCount > 0 ? current : undefined)
      ?? matching ?? usable[0] ?? current ?? courses[0];
    const nextId = next?.id ?? "";
    setCourseId(nextId);
    if (nextId && nextId !== workspace.sourceCourseId) {
      onWorkspaceChange({
        sourceCourseId: nextId,
        ...(workspace.sourceCourseId ? {
          latestRunId: null,
          latestRunStatus: "idle" as const,
          resourceCount: 0,
          pathGenerated: false,
          lastAssessmentScore: null,
          lastAssessmentAt: null,
        } : {}),
      });
    }
  }, [courseId, courses, onWorkspaceChange, topic, viewingLegacyRun, workspace.sourceCourseId]);

  useEffect(() => {
    const learnerId = learner?.id;
    const pending = learnerId ? pendingCreations.get(learnerId) : undefined;
    creation.current = pending ?? null;
    if (!pending || !learnerId) return;
    if (workspace.latestRunId) {
      pendingCreations.delete(learnerId);
      creation.current = null;
      return;
    }
    let active = true;
    const sameContext = pending.topic === workspace.activeTopic.trim()
      && pending.courseId === (workspace.sourceCourseId ?? courseId);
    setGenerating(true);
    setError(null);
    void pending.promise
      .then((run) => {
        if (!active || pendingCreations.get(learnerId) !== pending) return;
        pendingCreations.delete(learnerId);
        if (sameContext) {
          onWorkspaceChange({
            latestRunId: run.id,
            latestRunStatus: "queued",
          });
        } else {
          setGenerating(false);
        }
      })
      .catch((caught) => {
        if (!active || pendingCreations.get(learnerId) !== pending) return;
        pendingCreations.delete(learnerId);
        if (sameContext) {
          setError(caught instanceof Error ? caught.message : "资源生成失败");
          onWorkspaceChange({ latestRunStatus: "failed" });
        }
        setGenerating(false);
      })
      .finally(() => {
        if (active && creation.current === pending) creation.current = null;
      });
    return () => {
      active = false;
      if (creation.current === pending) creation.current = null;
    };
  }, [courseId, creationAttempt, learner?.id, onWorkspaceChange, workspace.activeTopic, workspace.latestRunId, workspace.sourceCourseId]);

  useEffect(() => {
    const learnerId = learner?.id;
    const runId = workspace.latestRunId;
    if (!learnerId || !runId) {
      setResources([]);
      setEvents([]);
      if (!creation.current) setGenerating(false);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const isCurrent = () => active && !controller.signal.aborted;
    const isRunning = (status: string) => status === "queued" || status === "running";
    setGenerating(true);
    setError(null);
    setRecoverable(false);
    const applySnapshot = (snapshot: RunSnapshot) => {
      if (!isCurrent()) return false;
      if (
        snapshot.learner_id !== learnerId ||
        snapshot.topic.trim() !== workspace.activeTopic.trim() ||
        (snapshot.source_course_id ?? null) !== (workspace.sourceCourseId ?? null)
      ) {
        setResources([]);
        setEvents([]);
        onWorkspaceChange({
          latestRunId: null,
          latestRunStatus: "idle",
          resourceCount: 0,
        });
        setError("上次生成内容与当前主题或知识来源不一致，请重新生成。");
        return false;
      }
      setEvents(snapshot.events);
      setResources(snapshot.resources);
      setError(snapshot.status === "failed"
        ? snapshot.error || "资源生成失败，请查看协作时间线后重试。"
        : null);
      onWorkspaceChange({
        latestRunStatus: snapshot.status as WorkspaceState["latestRunStatus"],
        resourceCount: snapshot.resources.filter((resource) => resource.status === "verified").length,
      });
      return true;
    };
    const restore = async () => {
      try {
        let snapshot = await api.getRun(runId, controller.signal);
        if (!applySnapshot(snapshot)) return;
        while (isCurrent() && isRunning(snapshot.status)) {
          await api.streamRun(runId, (event) => {
            if (!isCurrent() || event.run_id !== runId) return;
            setEvents((current) => current.some((item) => item.sequence === event.sequence)
              ? current : [...current, event]);
            const resource = event.data.resource;
            if (resource) {
              setResources((current) => [
                ...current.filter((item) => resource.id ? item.id !== resource.id : item.type !== resource.type),
                resource,
              ]);
            }
            if (event.phase === "run" && isRunning(event.status)) {
              onWorkspaceChange({ latestRunStatus: event.status as WorkspaceState["latestRunStatus"] });
            }
          }, controller.signal);
          if (!isCurrent()) return;
          snapshot = await api.getRun(runId, controller.signal);
          if (!applySnapshot(snapshot)) return;
          if (isRunning(snapshot.status)) {
            await new Promise<void>((resolve) => {
              const finish = () => {
                window.clearTimeout(timer);
                controller.signal.removeEventListener("abort", finish);
                resolve();
              };
              const timer = window.setTimeout(finish, 1000);
              controller.signal.addEventListener("abort", finish, { once: true });
            });
          }
        }
      } catch (caught) {
        if (!isCurrent()) return;
        if (caught instanceof ApiError && caught.status === 404) {
          onWorkspaceChange({ latestRunId: null, latestRunStatus: "idle", resourceCount: 0 });
          setError("上次资源运行已失效，请重新生成。");
        } else {
          setRecoverable(true);
          setError("生成进度暂时无法连接，请恢复进度后继续查看。");
        }
      } finally {
        if (isCurrent()) setGenerating(false);
      }
    };
    void restore();
    return () => {
      active = false;
      controller.abort();
    };
  }, [learner?.id, onWorkspaceChange, recoveryAttempt, workspace.activeTopic, workspace.latestRunId, workspace.sourceCourseId]);

  if (!learner) {
    return (
      <div className="empty-page">
        <Sparkles size={28} />
        <h2>先建立学习画像</h2>
        <p>智能体需要画像来调整难度、媒介和资源组合。</p>
        <button className="primary-button" onClick={onNeedLearner}>
          建立我的学习画像
        </button>
      </div>
    );
  }

  const generate = () => {
    if (creation.current || generating) return;
    if (recoverable && workspace.latestRunId) {
      setRecoveryAttempt((value) => value + 1);
      return;
    }
    if (!topic.trim() || !courseId) return;
    if (pendingCreations.has(learner.id)) {
      setCreationAttempt((value) => value + 1);
      return;
    }
    setGenerating(true);
    setError(null);
    setEvents([]);
    setResources([]);
    onWorkspaceChange({
      activeTopic: topic.trim(),
      sourceCourseId: courseId,
      latestRunId: null,
      latestRunStatus: "queued",
      resourceCount: 0,
      pathGenerated: false,
      lastAssessmentScore: null,
      lastAssessmentAt: null,
    });
    const pending: PendingCreation = {
      topic: topic.trim(),
      courseId,
      promise: api.createRun(learner.id, topic.trim(), courseId),
    };
    void pending.promise.catch(() => undefined);
    pendingCreations.set(learner.id, pending);
    creation.current = pending;
    setCreationAttempt((value) => value + 1);
  };

  const changeContext = (patch: Partial<WorkspaceState>) => {
    if (generating || creation.current) return;
    setResources([]);
    setEvents([]);
    setError(null);
    setRecoverable(false);
    onWorkspaceChange({
      ...patch,
      latestRunId: null,
      latestRunStatus: "idle",
      resourceCount: 0,
      pathGenerated: false,
      lastAssessmentScore: null,
      lastAssessmentAt: null,
    });
  };

  const completed = resources.filter((resource) => resource.status === "verified").length;
  const progress = generating ? Math.min(95, Math.max(8, Math.round((events.length / 10) * 100))) : Math.round(completed / 6 * 100);
  const failed =
    workspace.latestRunStatus === "failed" || Boolean(error);
  const selectedCourse =
    courses.find((course) => course.id === courseId) ?? null;
  const canGenerate =
    Boolean(topic.trim()) &&
    Boolean(selectedCourse) &&
    (selectedCourse?.knowledgeCount ?? 0) > 0;

  return (
    <div className="page-stack">
      <section className="studio-toolbar">
        <div>
          <span className="eyebrow">MULTI-AGENT STUDIO</span>
          <h2>把画像变成一套可学习的内容</h2>
          <p>课程分析、资源生成与质检由不同角色协作完成。</p>
        </div>
        <div className="studio-controls">
          <label>
            知识来源
            <select
              value={courseId}
              disabled={generating}
              onChange={(event) => {
                const value = event.target.value;
                setCourseId(value);
                changeContext({ sourceCourseId: value });
              }}
            >
              {viewingLegacyRun ? <option value="">历史资源（未绑定文件夹）</option> : null}
              {courses.map((course) => (
                <option value={course.id} key={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            学习主题
            <input
              list="learning-topic-options"
              value={topic}
              disabled={generating}
              onChange={(event) => {
                const nextTopic = event.target.value;
                setTopic(nextTopic);
                changeContext({ activeTopic: nextTopic });
              }}
              placeholder="输入课程知识点"
            />
            <datalist id="learning-topic-options">
              {topics.map((item) => (
                <option value={item} key={item} />
              ))}
            </datalist>
          </label>
          <button
            className="primary-button"
            disabled={generating || (!recoverable && !canGenerate)}
            onClick={generate}
          >
            {generating ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />}
            {generating
              ? "智能体协作中"
              : recoverable
                ? "恢复生成进度"
                : failed
                ? "重试生成六类资源"
                : "生成六类资源"}
          </button>
        </div>
      </section>

      <div className="studio-knowledge-context">
        <Sparkles size={16} />
        {viewingLegacyRun ? (
          <span>正在查看历史资源。选择知识文件夹后，可用该文件夹生成新的学习内容。</span>
        ) : selectedCourse ? (
          (selectedCourse.knowledgeCount ?? 0) > 0 ? (
            <span>
              将使用《{selectedCourse.title}》中的{" "}
              <strong>{selectedCourse.knowledgeCount}</strong>{" "}
              个个人知识片段生成并标注来源
            </span>
          ) : (
            <span>
              《{selectedCourse.title}》还没有资料，无法生成。
              请换一个已有资料的文件夹，或先往这个文件夹里添加资料。
            </span>
          )
        ) : (
          <span>请先在知识文件夹创建文件夹并添加资料</span>
        )}
      </div>

      <section className="generation-overview">
        <div className="progress-copy">
          <span>资源完成度</span>
          <strong>{completed} / 6</strong>
        </div>
        <div className="progress-track">
          <span style={{ width: `${progress}%` }} />
        </div>
        <span className="time-note">
          <Clock3 size={15} />
          长任务采用进度事件，不阻塞页面
        </span>
      </section>

      {error ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={19} />
          <p>{error}</p>
        </div>
      ) : null}

      <div className="studio-layout">
        <aside className="timeline-panel">
          <div className="mini-heading">
            <div>
              <span className="eyebrow">AGENT TRACE</span>
              <h3>协作时间线</h3>
            </div>
            <span className="run-dot" />
          </div>
          <AgentTimeline events={events} />
        </aside>
        <section className="resource-workspace">
          <ResourcePanel resources={resources} incomplete={workspace.latestRunStatus === "partial"} />
        </section>
      </div>

      {completed > 0 && !generating ? (
        <div className="page-next-actions">
          <div>
            <strong>资源已经准备好</strong>
            <span>接下来确定学习顺序，或直接针对疑问继续学习。</span>
          </div>
          <button className="primary-button" onClick={() => onNavigate("path")}>
            查看学习路径
            <ArrowRight size={16} />
          </button>
          <button className="secondary-button" onClick={() => onNavigate("tutor")}>
            进入智能辅导
          </button>
        </div>
      ) : null}
    </div>
  );
}
