import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  ChartNoAxesCombined,
  Check,
  Code2,
  GraduationCap,
  LoaderCircle,
  RefreshCw,
  Route,
  Sparkles,
} from "lucide-react";

import type { Learner, Persona } from "../types";
import {
  deriveNextAction,
  type WorkspaceState,
  type WorkspaceTarget,
} from "../workspace";

interface Props {
  personas: Persona[];
  loading: boolean;
  error: string | null;
  busyPersona: string | null;
  onStart: (personaId: string) => void;
  onRetry: () => void;
  learner?: Learner | null;
  workspace?: WorkspaceState;
  onNavigate?: (target: WorkspaceTarget) => void;
  onSwitchLearner?: () => void;
}

const icons = [BrainCircuit, BookOpen, Code2];

export default function HomePage({
  personas,
  loading,
  error,
  busyPersona,
  onStart,
  onRetry,
  learner,
  workspace,
  onNavigate,
  onSwitchLearner,
}: Props) {
  if (learner && workspace) {
    const action = deriveNextAction(learner, workspace);
    const goal = learner.profile.dimensions["学习目标"]?.value ?? "继续学习";
    const weakness = learner.profile.dimensions["当前薄弱点"]?.value ?? "待发现";
    const preference = learner.profile.dimensions["资源偏好"]?.value ?? "综合";

    return (
      <div className="page-stack workspace-home">
        <section className="workspace-home-hero">
          <div>
            <span className="eyebrow">CURRENT LEARNING WORKSPACE</span>
            <h2>继续你的学习</h2>
            <p>
              {learner.name}，当前目标是“{goal}”，薄弱点是“{weakness}”。
              系统已记住你的学习状态，你可以自由切换任意功能。
            </p>
          </div>
          <button
            className="primary-button"
            onClick={() => onNavigate?.(action.target)}
          >
            <GraduationCap size={17} />
            继续学习
            <ArrowRight size={16} />
          </button>
        </section>

        <section className="workspace-home-grid">
          <article className="workspace-focus-card">
            <span className="eyebrow">CURRENT FOCUS</span>
            <h3>{workspace.activeTopic}</h3>
            <p>资源偏好：{preference}</p>
            <div className="workspace-focus-status">
              <span>
                <Check size={14} />
                画像已建立
              </span>
              <span>
                <Sparkles size={14} />
                {workspace.resourceCount > 0
                  ? `${workspace.resourceCount}/6 类资源`
                  : "尚未生成资源"}
              </span>
            </div>
          </article>

          <article className="workspace-next-card">
            <span className="eyebrow">NEXT BEST ACTION</span>
            <h3>{action.label}</h3>
            <p>{action.reason}</p>
            <button
              className="secondary-button"
              onClick={() => onNavigate?.(action.target)}
            >
              进入下一步
              <ArrowRight size={16} />
            </button>
          </article>
        </section>

        <section className="workspace-progress-row">
          <div>
            <BrainCircuit size={19} />
            <span>学习画像</span>
            <strong>已完成</strong>
          </div>
          <div>
            <Sparkles size={19} />
            <span>个性化资源</span>
            <strong>{workspace.resourceCount}/6</strong>
          </div>
          <div>
            <Route size={19} />
            <span>学习路径</span>
            <strong>{workspace.pathGenerated ? "已生成" : "待规划"}</strong>
          </div>
          <div>
            <ChartNoAxesCombined size={19} />
            <span>学习评估</span>
            <strong>
              {workspace.lastAssessmentScore === null
                ? "未完成"
                : `${workspace.lastAssessmentScore} 分`}
            </strong>
          </div>
        </section>

        <section className="workspace-home-actions">
          <button
            className="secondary-button"
            onClick={() => onNavigate?.("path")}
          >
            <Route size={16} />
            查看学习路径
          </button>
          <button
            className="text-button"
            onClick={() => onSwitchLearner?.()}
          >
            切换演示学生
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <section className="hero-card home-hero">
        <div>
          <span className="eyebrow">LEARNING, WITH CONTEXT</span>
          <h2>每一次生成，都从理解你开始。</h2>
          <p>
            画像决定资源难度、媒介和顺序，练习与评估继续更新学习路径。
            六类资源由不同智能体协作完成。
          </p>
        </div>
        <div className="hero-orbit" aria-hidden="true">
          <span>画像</span>
          <span>资源</span>
          <span>路径</span>
        </div>
      </section>

      <section className="section-block">
        <div className="section-heading">
          <div>
            <span className="section-index">01 / STARTING POINT</span>
            <h2>选择一位演示学生</h2>
            <p>同一门课程，不同基础、目标和偏好应得到不同的学习支持。</p>
          </div>
          <span className="soft-badge">3 份虚拟画像</span>
        </div>

        {loading ? (
          <div className="loading-panel">
            <LoaderCircle className="spin" size={22} />
            正在读取演示画像
          </div>
        ) : null}

        {error ? (
          <div className="error-panel" role="alert">
            <div>
              <strong>后端尚未连接</strong>
              <p>{error}</p>
            </div>
            <button className="secondary-button" onClick={onRetry}>
              <RefreshCw size={16} />
              重新连接
            </button>
          </div>
        ) : null}

        <div className="persona-grid">
          {personas.map((persona, index) => {
            const Icon = icons[index % icons.length];
            return (
              <article className="persona-card" key={persona.id}>
                <div className="persona-topline">
                  <span className="persona-icon">
                    <Icon size={20} />
                  </span>
                  <span>0{index + 1}</span>
                </div>
                <span className="persona-label">{persona.label}</span>
                <h3>{persona.name}</h3>
                <p>{persona.summary}</p>
                <dl className="persona-facts">
                  <div>
                    <dt>目标</dt>
                    <dd>{persona.profile.dimensions["学习目标"]?.value}</dd>
                  </div>
                  <div>
                    <dt>偏好</dt>
                    <dd>{persona.profile.dimensions["资源偏好"]?.value}</dd>
                  </div>
                </dl>
                <button
                  className="primary-button full-width"
                  aria-label={`以${persona.id === "beginner" ? "入门型学生" : `${persona.label}学生`}开始`}
                  disabled={busyPersona !== null}
                  onClick={() => onStart(persona.id)}
                >
                  {busyPersona === persona.id ? (
                    <LoaderCircle className="spin" size={17} />
                  ) : (
                    <Sparkles size={17} />
                  )}
                  以{persona.label}开始
                  <ArrowRight size={16} />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="loop-strip">
        {["对话画像", "多智能体生成", "动态学习路径", "引用辅导", "效果评估"].map(
          (item, index) => (
            <div key={item}>
              <span>0{index + 1}</span>
              <strong>{item}</strong>
            </div>
          ),
        )}
      </section>
    </div>
  );
}
