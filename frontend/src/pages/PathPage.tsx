import {
  AlertCircle,
  ArrowRight,
  Check,
  Circle,
  LoaderCircle,
  RefreshCw,
  Route,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../api";
import type { Learner, LearningPath } from "../types";
import {
  transitionRunContext,
  type WorkspaceState,
  type WorkspaceTarget,
} from "../workspace";

interface Props {
  learner: Learner | null;
  onNeedLearner: () => void;
  onWorkspaceChange: (patch: Partial<WorkspaceState>) => void;
  onNavigate: (target: WorkspaceTarget) => void;
  workspace?: WorkspaceState;
}

export default function PathPage({
  learner,
  onNeedLearner,
  onWorkspaceChange,
  onNavigate,
  workspace,
}: Props) {
  const [path, setPath] = useState<LearningPath | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const pathRequest = useRef<AbortController | null>(null);
  const nodeRequest = useRef<AbortController | null>(null);
  const sourceCourseId = workspace?.sourceCourseId;
  const activeTopic = workspace?.activeTopic;
  const needsSource = Boolean(workspace) && !sourceCourseId;

  const loadPath = useCallback(async () => {
    if (!learner || needsSource) return;
    pathRequest.current?.abort();
    const controller = new AbortController();
    pathRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      const value = await api.createPath(learner.id, sourceCourseId
        ? { courseId: sourceCourseId, topic: activeTopic || undefined }
        : undefined, controller.signal);
      if (controller.signal.aborted || pathRequest.current !== controller) return;
      setPath(value);
      onWorkspaceChange({ pathGenerated: value.nodes.length > 0 });
    } catch (caught) {
      if (!controller.signal.aborted && pathRequest.current === controller) {
        setError(caught instanceof Error ? caught.message : "路径生成失败");
      }
    } finally {
      if (!controller.signal.aborted && pathRequest.current === controller) {
        setLoading(false);
        pathRequest.current = null;
      }
    }
  }, [learner, needsSource, onWorkspaceChange, sourceCourseId, activeTopic]);

  useEffect(() => {
    setPath(null);
    setToggling(null);
    void loadPath();
    return () => {
      pathRequest.current?.abort();
      nodeRequest.current?.abort();
      nodeRequest.current = null;
    };
  }, [loadPath]);

  const toggleNode = useCallback(
    async (nodeId: string, completed: boolean) => {
      if (!learner || nodeRequest.current) return;
      const controller = new AbortController();
      nodeRequest.current = controller;
      setToggling(nodeId);
      setError(null);
      try {
        const next = await api.markPathNode(learner.id, nodeId, completed, sourceCourseId
          ? { courseId: sourceCourseId, topic: activeTopic || undefined }
          : undefined, controller.signal);
        if (controller.signal.aborted || nodeRequest.current !== controller) return;
        setPath(next);
      } catch (caught) {
        if (controller.signal.aborted || nodeRequest.current !== controller) return;
        setError(
          caught instanceof Error ? caught.message : "更新学习进度失败",
        );
      } finally {
        if (!controller.signal.aborted && nodeRequest.current === controller) {
          setToggling(null);
          nodeRequest.current = null;
        }
      }
    },
    [learner, sourceCourseId, activeTopic],
  );

  if (!learner) {
    return (
      <div className="empty-page">
        <Route size={28} />
        <h2>还没有学习路径</h2>
        <p>路径会结合目标、薄弱点和学习节奏自动生成。</p>
        <button className="primary-button" onClick={onNeedLearner}>
          建立我的学习画像
        </button>
      </div>
    );
  }

  if (needsSource) {
    return (
      <div className="empty-page">
        <Route size={28} />
        <h2>先选择学习资料</h2>
        <p>学习计划会使用当前知识文件夹中的真实内容。</p>
        <button className="primary-button" onClick={() => onNavigate("studio")}>
          选择知识来源
        </button>
      </div>
    );
  }

  const doneCount = path
    ? path.nodes.filter((node) => node.status === "completed").length
    : 0;
  const totalCount = path?.nodes.length ?? 0;
  const progressPercent =
    totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const emptyPath = Boolean(path && path.nodes.length === 0);

  return (
    <div className="page-stack">
      <section className="path-intro">
        <div>
          <span className="eyebrow">ADAPTIVE ROUTE</span>
          <h2>不是固定课程目录，而是你的下一步。</h2>
          <p>节点顺序和推荐媒介会随画像、练习与评估结果变化。</p>
        </div>
        <div className="route-glyph" aria-hidden="true">
          <Sparkles size={26} />
        </div>
      </section>

      {!path && !loading && !error ? (
        <div className="empty-page">
          <Route size={28} />
          <h2>根据你的资料计算学习顺序</h2>
          <p>路径会从《{workspace?.activeTopic || "当前主题"}》开始，并保留已完成节点。</p>
          <button className="primary-button" onClick={() => loadPath()}>
            生成学习路径
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="loading-panel">
          <LoaderCircle className="spin" size={20} />
          正在计算知识依赖和学习顺序
        </div>
      ) : null}

      {error ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{error}</p>
          <button
            className="secondary-button"
            disabled={loading}
            onClick={() => loadPath()}
          >
            <RefreshCw className={loading ? "spin" : undefined} size={16} />
            重新生成路径
          </button>
        </div>
      ) : null}

      {emptyPath ? (
        <div className="empty-page">
          <Route size={28} />
          <h2>还没有可执行的学习节点</h2>
          <p>
            《{workspace?.activeTopic || "当前主题"}》暂时没有足够资料生成路径。
            先补充资料，或返回生成新的学习资源。
          </p>
          <div className="page-next-actions">
            <button
              className="primary-button"
              onClick={() => {
                onWorkspaceChange({
                  pendingCaptureCourseId: workspace?.sourceCourseId ?? null,
                  pathGenerated: false,
                });
                onNavigate("studio");
              }}
            >
              添加资料
            </button>
            <button
              className="secondary-button"
              onClick={() => {
                onWorkspaceChange({
                  pendingCaptureCourseId: null,
                  pathGenerated: false,
                });
                onNavigate("studio");
              }}
            >
              返回生成
            </button>
          </div>
        </div>
      ) : path ? (
        <>
          <div className="path-summary">
            <div>
              <span className="eyebrow">CURRENT PLAN</span>
              <h3>{path.title}</h3>
            </div>
            <p>{path.adjustment_note}</p>
          </div>

          <div className="path-progress">
            <div className="path-progress-copy">
              <strong>
                {doneCount} / {totalCount}
              </strong>
              <span>已完成节点</span>
            </div>
            <div
              className="path-progress-bar"
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="学习路径完成进度"
            >
              <div style={{ width: `${progressPercent}%` }} />
            </div>
            <span className="path-progress-percent">{progressPercent}%</span>
          </div>

          <ol className="path-list">
            {path.nodes.map((node, index) => (
              <li className={node.status} key={node.id}>
                <div className="path-marker">
                  {node.status === "completed" ? (
                    <Check size={16} />
                  ) : node.status === "current" ? (
                    <ArrowRight size={16} />
                  ) : (
                    <Circle size={13} />
                  )}
                </div>
                <article>
                  <div className="path-node-top">
                    <span>STEP {String(index + 1).padStart(2, "0")}</span>
                    <strong>
                      {node.status === "completed"
                        ? "已完成"
                        : node.status === "current"
                          ? "当前节点"
                          : "待学习"}
                    </strong>
                  </div>
                  <h3>{node.title}</h3>
                  <span className="topic-pill">{node.topic}</span>
                  <p>{node.recommendation}</p>
                  <div className="resource-chips">
                    {node.resource_types.map((type) => (
                      <span key={type}>{type}</span>
                    ))}
                  </div>
                  {node.dependency ? (
                    <small>前置节点：{node.dependency}</small>
                  ) : null}
                  <div className="path-node-actions">
                    <button
                      className={`path-complete-toggle ${
                        node.status === "completed" ? "done" : ""
                      }`}
                      aria-pressed={node.status === "completed"}
                      disabled={Boolean(toggling)}
                      onClick={() =>
                        void toggleNode(
                          node.id,
                          node.status !== "completed",
                        )
                      }
                    >
                      {toggling === node.id ? (
                        <LoaderCircle className="spin" size={14} />
                      ) : node.status === "completed" ? (
                        <Check size={14} />
                      ) : (
                        <Circle size={14} />
                      )}
                      {node.status === "completed" ? "已完成" : "标记为完成"}
                    </button>
                    <button
                      className="path-resource-action"
                      onClick={() => {
                        if (workspace && workspace.activeTopic !== node.topic) {
                          onWorkspaceChange(
                            transitionRunContext(workspace, {
                              sourceCourseId: workspace.sourceCourseId ?? null,
                              activeTopic: node.topic,
                            }),
                          );
                        }
                        onNavigate("studio");
                      }}
                    >
                      查看匹配资源
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </article>
              </li>
            ))}
          </ol>
          <div className="page-next-actions">
            <div>
              <strong>路径已经生成</strong>
              <span>完成一次评估，让掌握度继续更新学习计划。</span>
            </div>
            <button
              className="primary-button"
              onClick={() => onNavigate("assessment")}
            >
              进入学习评估
              <ArrowRight size={16} />
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
