import { AlertCircle, ArrowRight, Clock3, FilePlus2, LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ApiError, api, knowledgeApi } from "../api";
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
import {
  archiveRunForContext,
  beginRunContext,
  removeArchivedRun,
  transitionRunContext,
  type WorkspaceState,
  type WorkspaceTarget,
} from "../workspace";

interface Props {
  learner: Learner | null;
  onNeedLearner: () => void;
  workspace: WorkspaceState;
  onWorkspaceChange: (patch: Partial<WorkspaceState>) => void;
  onNavigate: (target: WorkspaceTarget | "courses") => void;
  courses: Course[];
  onCapture?: (courseId?: string, opener?: HTMLButtonElement) => void;
  onCreateCourse?: (opener?: HTMLButtonElement) => void;
}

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
  onCapture,
  onCreateCourse,
}: Props) {
  const [topic, setTopic] = useState(workspace.activeTopic);
  const [courseId, setCourseId] = useState(workspace.sourceCourseId ?? "");
  const [topics, setTopics] = useState<string[]>([]);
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
  const [historyOpen, setHistoryOpen] = useState(false);
  const topicField = useRef<HTMLInputElement>(null);
  const editedTopicFor = useRef<string | null>(null);
  const viewingLegacyRun = Boolean(workspace.latestRunId && !workspace.sourceCourseId);
  const sourceHasKnowledge = courses.some((course) => course.id === courseId && course.knowledgeCount > 0);

  useEffect(() => {
    setTopic(workspace.activeTopic);
  }, [workspace.activeTopic, learner?.id]);

  useEffect(() => {
    const pendingCourseId = workspace.pendingCaptureCourseId;
    if (!pendingCourseId) return;
    onWorkspaceChange({ pendingCaptureCourseId: null });
    onCapture?.(pendingCourseId);
  }, [onCapture, onWorkspaceChange, workspace.pendingCaptureCourseId]);

  useEffect(() => {
    if (viewingLegacyRun) {
      setCourseId("");
      return;
    }
    const stored = courses.find((course) => course.id === workspace.sourceCourseId);
    const current = courses.find((course) => course.id === courseId);
    const usable = courses.filter((course) => (course.knowledgeCount ?? 0) > 0);
    const next = stored
      ?? (current && current.knowledgeCount > 0 ? current : undefined)
      ?? usable[0] ?? current ?? courses[0];
    const nextId = next?.id ?? "";
    const shouldUseFolderTopic = next
      && ((!workspace.activeTopic && editedTopicFor.current !== nextId)
        || Boolean(workspace.sourceCourseId && !stored));
    const nextTopic = shouldUseFolderTopic ? next.title : workspace.activeTopic;
    setCourseId(nextId);
    if (shouldUseFolderTopic) setTopic(nextTopic);
    if (nextId && (nextId !== workspace.sourceCourseId || nextTopic !== workspace.activeTopic)) {
      if (workspace.sourceCourseId) {
        onWorkspaceChange(transitionRunContext(workspace, {
          sourceCourseId: nextId,
          activeTopic: nextTopic,
        }));
      } else {
        onWorkspaceChange({ sourceCourseId: nextId, activeTopic: nextTopic });
      }
    }
  }, [
    courseId,
    courses,
    onWorkspaceChange,
    viewingLegacyRun,
    workspace.activeTopic,
    workspace.sourceCourseId,
  ]);

  useEffect(() => {
    setTopics([]);
    if (!learner || !courseId || !sourceHasKnowledge) return;
    let active = true;
    void knowledgeApi.search("", undefined, courseId).then((chunks) => {
      if (!active) return;
      const suggestions = [...new Set(chunks.map((chunk) => chunk.title?.trim()).filter(Boolean))];
      if (suggestions.length) setTopics(suggestions);
    }).catch(() => {
      // Suggestions are optional; the chosen folder remains usable if this read fails.
    });
    return () => { active = false; };
  }, [courseId, sourceHasKnowledge, learner?.id]);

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
          onWorkspaceChange({
            runHistory: archiveRunForContext(
              workspace,
              {
                sourceCourseId: pending.courseId || null,
                activeTopic: pending.topic,
              },
              run.id,
              run.status as WorkspaceState["latestRunStatus"],
            ),
          });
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
          runHistory: removeArchivedRun(workspace.runHistory, {
            sourceCourseId: workspace.sourceCourseId ?? null,
            activeTopic: workspace.activeTopic,
          }),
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
          onWorkspaceChange({
            latestRunId: null,
            latestRunStatus: "idle",
            resourceCount: 0,
            runHistory: removeArchivedRun(workspace.runHistory, {
              sourceCourseId: workspace.sourceCourseId ?? null,
              activeTopic: workspace.activeTopic,
            }),
          });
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
        <h2>从自己的知识库开始</h2>
        <p>选择资料就能生成学习内容，学习画像可随时补充。</p>
        <button className="primary-button" onClick={onNeedLearner}>
          使用知识库开始
        </button>
      </div>
    );
  }

  const generate = (chosenTopic = topic.trim(), recoverExisting = true) => {
    if (creation.current || generating) return;
    if (recoverExisting && recoverable && workspace.latestRunId) {
      setRecoveryAttempt((value) => value + 1);
      return;
    }
    if (!chosenTopic || !selectedCourse || !sourceReady) return;
    if (pendingCreations.has(learner.id)) {
      setCreationAttempt((value) => value + 1);
      return;
    }
    setGenerating(true);
    setError(null);
    setRecoverable(false);
    setEvents([]);
    setResources([]);
    setTopic(chosenTopic);
    const context = {
      activeTopic: chosenTopic,
      sourceCourseId: courseId,
    };
    onWorkspaceChange({
      ...beginRunContext(workspace, context),
      latestRunId: null,
      latestRunStatus: "queued",
      resourceCount: 0,
      pathGenerated: false,
      lastAssessmentScore: null,
      lastAssessmentAt: null,
    });
    const pending: PendingCreation = {
      topic: chosenTopic,
      courseId,
      promise: api.createRun(learner.id, chosenTopic, courseId),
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
    const context = {
      activeTopic: patch.activeTopic ?? workspace.activeTopic,
      sourceCourseId: patch.sourceCourseId !== undefined
        ? patch.sourceCourseId
        : workspace.sourceCourseId,
    };
    onWorkspaceChange({
      ...patch,
      ...transitionRunContext(workspace, context),
    });
  };

  const completed = resources.filter((resource) => resource.status === "verified").length;
  const progress = Math.round(completed / 6 * 100);
  const failed =
    workspace.latestRunStatus === "failed" || Boolean(error);
  const selectedCourse =
    courses.find((course) => course.id === courseId) ?? null;
  const sourceReady = (selectedCourse?.knowledgeCount ?? 0) > 0;
  const canGenerate =
    Boolean(topic.trim()) &&
    Boolean(selectedCourse) &&
    sourceReady;
  const alternativeSource = courses.find((course) => course.id !== courseId && course.knowledgeCount > 0);
  const historyRuns = (workspace.runHistory ?? [])
    .filter((run) => run.status !== "idle")
    .slice(0, 4);
  const preparing = !generating && !workspace.latestRunId && !error;
  const awaitingProgress = Boolean(workspace.latestRunId)
    && (workspace.latestRunStatus === "queued" || workspace.latestRunStatus === "running");
  const timelineMessage = generating
    ? workspace.latestRunId ? "正在读取任务进度" : "正在提交生成任务"
    : recoverable
      ? "进度连接中断，请恢复生成进度"
      : failed
        ? workspace.latestRunId ? "任务已停止，请查看错误提示" : "任务未启动成功，请重试"
        : awaitingProgress
          ? "任务已有记录，等待恢复进度"
          : workspace.latestRunId
            ? "任务已结束，暂无历史事件"
            : "尚未启动生成任务";
  const emptyTitle = generating
    ? "正在准备学习资源"
    : recoverable
      ? "生成进度暂时无法连接"
      : failed
        ? "本次生成未完成"
        : workspace.latestRunId
          ? awaitingProgress ? "正在恢复生成进度" : "本次任务没有可展示的资源"
          : !selectedCourse
          ? "先创建知识文件夹"
          : !sourceReady
            ? "先准备可学习的资料"
            : !topic.trim()
              ? "填写这次的学习主题"
              : "资源还没有生成";
  const emptyDescription = generating
    ? "任务进度与生成结果会在这里自动更新，无需重复点击。"
    : recoverable
      ? "点击上方“恢复生成进度”，继续查看已有任务。"
      : failed
        ? "请查看上方错误提示，确认知识来源后重试。"
        : workspace.latestRunId
          ? awaitingProgress
            ? "正在读取已有任务，进度与生成结果会自动更新。"
            : "这次任务已结束，可检查知识来源后重新生成。"
          : !selectedCourse
          ? "创建文件夹并添加自己的资料后，再生成学习内容。"
          : !sourceReady
            ? "需要先从笔记或文档中提取文字知识。当前没有启动生成任务。"
            : !topic.trim()
              ? "输入资料中的知识点，或直接按整个文件夹生成。"
              : "知识来源已就绪，点击上方“生成六类资源”开始。";

  return (
    <div className="page-stack">
      <section className="studio-toolbar">
        <div>
          <span className="eyebrow">多智能体工作台</span>
          <h2>把知识库变成可学习的内容</h2>
          <p>以所选文件夹的资料为依据；画像用于调整学习偏好，可随时补充。</p>
        </div>
        <div className="studio-controls">
          <label>
            知识来源
            <select
              value={courseId}
              disabled={generating}
              onChange={(event) => {
                const value = event.target.value;
                const nextTopic = courses.find((course) => course.id === value)?.title ?? "";
                editedTopicFor.current = null;
                setCourseId(value);
                setTopic(nextTopic);
                changeContext({ sourceCourseId: value, activeTopic: nextTopic });
              }}
            >
              {viewingLegacyRun ? <option value="">历史资源（未绑定文件夹）</option> : null}
              {!courses.length && !viewingLegacyRun ? <option value="">暂无知识文件夹</option> : null}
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
              ref={topicField}
              list="learning-topic-options"
              value={topic}
              disabled={generating}
              onChange={(event) => {
                editedTopicFor.current = courseId;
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
            onClick={() => generate()}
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
          <button
            className="secondary-button"
            disabled={generating || !sourceReady || !selectedCourse}
            onClick={() => generate(selectedCourse?.title.trim() ?? "", false)}
          >
            按整个文件夹生成
          </button>
          <div className="studio-history">
            <button
              className="secondary-button"
              disabled={generating || Boolean(creation.current)}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              历史生成
            </button>
            {historyOpen ? (
              <div className="studio-history-menu" role="menu">
                {historyRuns.length ? historyRuns.map((run) => {
                  const source = courses.find((course) => course.id === run.sourceCourseId);
                  return (
                    <button
                      key={run.runId}
                      role="menuitem"
                      aria-label={`恢复《${run.topic}》`}
                      onClick={() => {
                        setHistoryOpen(false);
                        setTopic(run.topic);
                        setCourseId(run.sourceCourseId ?? "");
                        changeContext({
                          activeTopic: run.topic,
                          sourceCourseId: run.sourceCourseId ?? null,
                        });
                      }}
                    >
                      <strong>恢复《{run.topic}》</strong>
                      <span>{source?.title ?? "未绑定文件夹"}</span>
                    </button>
                  );
                }) : (
                  <p>暂无历史生成</p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <div className="studio-knowledge-context" data-ready={sourceReady || viewingLegacyRun}>
        {sourceReady || viewingLegacyRun ? <Sparkles size={16} /> : <AlertCircle size={16} />}
        {viewingLegacyRun ? (
          <span>正在查看历史资源。选择知识文件夹后，可用该文件夹生成新的学习内容。</span>
        ) : selectedCourse ? (
          sourceReady ? (
            <span>
              将使用《{selectedCourse.title}》中的{" "}
              <strong>{selectedCourse.knowledgeCount}</strong>{" "}
              个个人知识片段生成并标注来源
            </span>
          ) : (
            (selectedCourse.assetCount ?? 0) > 0 ? (
              <span>
                《{selectedCourse.title}》已有 {selectedCourse.assetCount} 份资料，但还没有可用的文字知识。
                请补充文字笔记，或上传可提取文字的文档。
              </span>
            ) : (
              <span>
                《{selectedCourse.title}》还没有资料，尚未启动生成任务。
                请先添加资料，或选择已有知识片段的文件夹。
              </span>
            )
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
        <div className="progress-track" role="progressbar" aria-label="学习资源生成进度"
          aria-valuemin={0} aria-valuemax={6} aria-valuenow={completed}>
          <span style={{ width: `${progress}%` }} />
        </div>
        <span className="time-note">
          <Clock3 size={15} />
          {generating
            ? workspace.latestRunId ? "任务已创建，正在读取进度" : "正在提交任务"
            : recoverable ? "进度连接中断"
              : awaitingProgress ? "等待恢复任务进度"
                : workspace.latestRunId ? "本次任务已结束" : "尚未启动任务"}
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
              <span className="eyebrow">智能体运行记录</span>
              <h3>协作时间线</h3>
            </div>
            {generating ? <span className="run-dot" aria-label="任务正在处理" /> : (
              <span className="timeline-state-label">
                {recoverable ? "连接中断" : awaitingProgress ? "待恢复" : workspace.latestRunId ? "已结束" : "未启动"}
              </span>
            )}
          </div>
          <AgentTimeline events={events} pending={generating} emptyMessage={timelineMessage} />
        </aside>
        <section className="resource-workspace">
          {resources.length ? (
            <ResourcePanel resources={resources} incomplete={workspace.latestRunStatus === "partial"} />
          ) : (
            <div className="resource-empty studio-empty-state">
              {generating ? <LoaderCircle size={24} className="spin" /> : <FilePlus2 size={26} />}
              <strong>{emptyTitle}</strong>
              <p>{emptyDescription}</p>
              {preparing ? (
                <div className="studio-preparation-actions">
                  {!selectedCourse ? (
                    <button className="primary-button" id="studio-create-folder" onClick={(event) => {
                      if (onCreateCourse) onCreateCourse(event.currentTarget);
                      else onNavigate("courses");
                    }}>
                      创建知识文件夹
                    </button>
                  ) : !sourceReady ? (
                    <>
                      <button className="primary-button" onClick={(event) => {
                        if (onCapture) onCapture(selectedCourse.id, event.currentTarget);
                        else onNavigate("courses");
                      }}>
                        {(selectedCourse.assetCount ?? 0) > 0 ? "补充文字资料" : "添加资料"}
                      </button>
                      {alternativeSource ? (
                        <button className="secondary-button" onClick={() => {
                          setCourseId(alternativeSource.id);
                          changeContext({ sourceCourseId: alternativeSource.id });
                        }}>使用《{alternativeSource.title}》</button>
                      ) : null}
                    </>
                  ) : !topic.trim() ? (
                    <button className="primary-button" onClick={() => topicField.current?.focus()}>
                      填写学习主题
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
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
