import {
  ArrowRight,
  BrainCircuit,
  ChartNoAxesCombined,
  Route,
  Sparkles,
} from "lucide-react";

import type { Learner } from "../types";
import {
  deriveNextAction,
  type WorkspaceState,
  type WorkspaceTarget,
} from "../workspace";

interface Props {
  learner: Learner;
  workspace: WorkspaceState;
  active: WorkspaceTarget;
  onNavigate: (target: WorkspaceTarget) => void;
  courseTitle?: string;
}

export default function WorkspaceBar({
  learner,
  workspace,
  active,
  onNavigate,
  courseTitle,
}: Props) {
  const action = deriveNextAction(learner, workspace);
  const profileCount = Object.keys(learner.profile.dimensions).length;
  const profileReady = profileCount > 0;
  const profileComplete = profileCount >= 8;
  const resourceLabel =
    workspace.latestRunStatus === "partial"
      ? `学习资源 ${workspace.resourceCount}/6 · 部分完成`
      : workspace.resourceCount > 0
        ? `学习资源 ${workspace.resourceCount}/6`
        : "学习资源 尚未生成";

  return (
    <section className="workspace-bar" aria-label="学习工作台状态">
      <div className="workspace-context">
        <span>
          {courseTitle || (workspace.sourceCourseId ? "个人知识文件夹" : "尚未选择知识来源")}
          {workspace.activeTopic ? ` · ${workspace.activeTopic}` : ""}
        </span>
        <small>
          我的学习空间 · {learner.name}
        </small>
      </div>

      <div className="workspace-statuses">
        <button
          data-ready={profileReady}
          data-active={active === "profile"}
          onClick={() => onNavigate("profile")}
          aria-current={active === "profile" ? "page" : undefined}
          aria-label={
            profileComplete
              ? "学习画像 8 项齐全"
              : profileReady
                ? `学习画像 ${profileCount}/8 项`
                : "学习画像 尚未建立"
          }
        >
          <BrainCircuit size={15} />
          {profileComplete
            ? "画像已完成"
            : profileReady
              ? `画像 ${profileCount}/8`
              : "画像待建立"}
        </button>
        <button
          data-ready={
            workspace.resourceCount === 6 &&
            workspace.latestRunStatus === "completed"
          }
          data-active={active === "studio"}
          onClick={() => onNavigate("studio")}
          aria-current={active === "studio" ? "page" : undefined}
          aria-label={resourceLabel}
        >
          <Sparkles size={15} />
          {resourceLabel}
        </button>
        <button
          data-ready={workspace.pathGenerated}
          data-active={active === "path"}
          onClick={() => onNavigate("path")}
          aria-current={active === "path" ? "page" : undefined}
          aria-label={workspace.pathGenerated ? "学习路径 已生成" : "学习路径 待规划"}
        >
          <Route size={15} />
          {workspace.pathGenerated ? "路径已生成" : "路径待规划"}
        </button>
        <button
          data-ready={workspace.lastAssessmentScore !== null}
          data-active={active === "assessment"}
          onClick={() => onNavigate("assessment")}
          aria-current={active === "assessment" ? "page" : undefined}
          aria-label={
            workspace.lastAssessmentScore === null
              ? "学习评估 尚未完成"
              : `学习评估 最近 ${workspace.lastAssessmentScore} 分`
          }
        >
          <ChartNoAxesCombined size={15} />
          {workspace.lastAssessmentScore === null
            ? "评估未完成"
            : `最近评估 ${workspace.lastAssessmentScore}`}
        </button>
      </div>

      <div className="workspace-next">
        <div>
          <span>下一步</span>
          <small>{action.reason}</small>
        </div>
        <button onClick={() => onNavigate(action.target)}>
          {action.label}
          <ArrowRight size={16} />
        </button>
      </div>
    </section>
  );
}
