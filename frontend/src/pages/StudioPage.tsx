import { AlertCircle, Clock3, LoaderCircle, Sparkles } from "lucide-react";
import { useState } from "react";

import { api } from "../api";
import AgentTimeline from "../components/AgentTimeline";
import ResourcePanel from "../components/ResourcePanel";
import type { AgentEvent, Learner, LearningResource } from "../types";

interface Props {
  learner: Learner | null;
  onNeedLearner: () => void;
}

const topics = [
  "神经网络",
  "机器学习",
  "搜索与问题求解",
  "人工智能伦理",
  "人工智能概述",
];

export default function StudioPage({ learner, onNeedLearner }: Props) {
  const [topic, setTopic] = useState("神经网络");
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [resources, setResources] = useState<LearningResource[]>([]);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!learner) {
    return (
      <div className="empty-page">
        <Sparkles size={28} />
        <h2>先建立学习画像</h2>
        <p>智能体需要画像来调整难度、媒介和资源组合。</p>
        <button className="primary-button" onClick={onNeedLearner}>
          去选择学生
        </button>
      </div>
    );
  }

  const generate = async () => {
    setGenerating(true);
    setError(null);
    setEvents([]);
    setResources([]);
    try {
      const run = await api.createRun(learner.id, topic);
      await api.streamRun(run.id, (event) => {
        setEvents((current) =>
          current.some((item) => item.sequence === event.sequence)
            ? current
            : [...current, event],
        );
        if (event.data.resource?.id) {
          setResources((current) => [...current, event.data.resource!]);
        }
      });
      const snapshot = await api.getRun(run.id);
      setEvents(snapshot.events);
      setResources(snapshot.resources);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "资源生成失败");
    } finally {
      setGenerating(false);
    }
  };

  const completed = resources.filter((resource) => resource.status === "verified").length;
  const progress = generating ? Math.max(8, Math.round((events.length / 10) * 100)) : completed ? 100 : 0;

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
            学习主题
            <select value={topic} onChange={(event) => setTopic(event.target.value)}>
              {topics.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <button
            className="primary-button"
            disabled={generating}
            onClick={generate}
          >
            {generating ? <LoaderCircle className="spin" size={17} /> : <Sparkles size={17} />}
            {generating ? "智能体协作中" : "生成六类资源"}
          </button>
        </div>
      </section>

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
          <ResourcePanel resources={resources} />
        </section>
      </div>
    </div>
  );
}
