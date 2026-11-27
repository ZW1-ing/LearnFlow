import { Check, CircleDashed, LoaderCircle, TriangleAlert } from "lucide-react";
import { useState } from "react";

import type { AgentEvent } from "../types";

interface Props {
  events: AgentEvent[];
  pending?: boolean;
  emptyMessage?: string;
}

const labels: Record<string, string> = {
  completed: "完成",
  failed: "失败",
  running: "进行中",
  partial: "部分完成",
  queued: "等待中",
};

const agentLabels: Record<string, string> = {
  orchestrator: "任务编排",
  curriculum: "资料分析",
  resource_planner: "资源规划",
  document: "讲解文档",
  mindmap: "知识导图",
  quiz: "练习题目",
  codelab: "代码实验",
  slides: "演示课件",
  animation: "动画微课",
  review: "内容检查",
};

export default function AgentTimeline({
  events,
  pending = false,
  emptyMessage,
}: Props) {
  const [historyOpen, setHistoryOpen] = useState(false);
  if (!events.length) {
    return (
      <div className="timeline-empty" role="status" aria-label="生成任务状态">
        {pending ? <LoaderCircle size={20} className="spin" /> : <CircleDashed size={20} />}
        {emptyMessage ?? (pending ? "正在读取任务进度" : "尚未启动生成任务")}
      </div>
    );
  }
  const orderedEvents = [...events].sort((left, right) => left.sequence - right.sequence);
  const latestEvents = new Map<string, AgentEvent>();
  for (const event of orderedEvents) latestEvents.set(event.agent, event);

  return (
    <>
      <ol className="agent-timeline" aria-label="智能体运行时间线">
        {[...latestEvents.values()].map((event) => {
          const Icon =
            event.status === "failed" || event.status === "partial"
              ? TriangleAlert
              : event.status === "completed"
                ? Check
                : event.status === "running"
                  ? LoaderCircle
                  : CircleDashed;
          return (
            <li key={`${event.run_id}-${event.sequence}`} data-status={event.status}>
              <span className="timeline-icon">
                <Icon size={15} className={event.status === "running" ? "spin" : ""} />
              </span>
              <div>
                <span className="timeline-agent">{agentLabels[event.agent] ?? event.agent}</span>
                <p>{event.summary}</p>
                {event.status === "failed" && event.data.message ? <p>{event.data.message}</p> : null}
              </div>
              <span className="timeline-status">{labels[event.status] ?? event.status}</span>
            </li>
          );
        })}
      </ol>
      <details
        className="agent-history"
        open={historyOpen}
        onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
      >
        <summary>查看全部 {events.length} 条事件</summary>
        {historyOpen ? (
          <ol className="agent-history-list" aria-label="全部智能体事件">
            {orderedEvents.map((event) => (
              <li key={`${event.run_id}-${event.sequence}`} data-status={event.status}>
                <time dateTime={event.created_at}>
                  {new Date(event.created_at).toLocaleString("zh-CN", { hour12: false })}
                </time>
                <span>{agentLabels[event.agent] ?? event.agent} · {labels[event.status] ?? event.status}</span>
                <p>{event.summary}</p>
                {event.status === "failed" && event.data.message ? <p>{event.data.message}</p> : null}
              </li>
            ))}
          </ol>
        ) : null}
      </details>
    </>
  );
}
