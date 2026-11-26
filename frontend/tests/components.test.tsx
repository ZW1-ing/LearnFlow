import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import AgentTimeline from "../src/components/AgentTimeline";
import ResourcePanel from "../src/components/ResourcePanel";
import type { AgentEvent, LearningResource } from "../src/types";

const resources: LearningResource[] = [
  {
    id: "1",
    type: "document",
    title: "神经网络讲解",
    knowledge_point: "神经网络",
    content: { markdown: "# 内容" },
    metadata: {},
    status: "verified",
  },
  {
    id: "2",
    type: "quiz",
    title: "神经网络练习",
    knowledge_point: "神经网络",
    content: { questions: [] },
    metadata: {},
    status: "verified",
  },
];

const events: AgentEvent[] = [
  {
    sequence: 1,
    run_id: "r",
    agent: "document",
    phase: "resource",
    status: "completed",
    summary: "讲解文档完成",
    data: {},
    created_at: "2026-01-01T00:00:00Z",
  },
  {
    sequence: 2,
    run_id: "r",
    agent: "animation",
    phase: "resource",
    status: "failed",
    summary: "动画生成失败",
    data: {},
    created_at: "2026-01-01T00:00:01Z",
  },
];

test("resource panel switches between resource types", () => {
  render(<ResourcePanel resources={resources} />);

  fireEvent.click(screen.getByRole("tab", { name: "练习题目" }));

  expect(screen.getByText("神经网络练习")).toBeInTheDocument();
});

test("resource panel selects the first available type after async loading", () => {
  const { rerender } = render(<ResourcePanel resources={[]} />);
  const mindmap: LearningResource = {
    id: "3",
    type: "mindmap",
    title: "神经网络知识导图",
    knowledge_point: "神经网络",
    content: {
      root: {
        label: "神经网络",
        children: [{ id: "a", label: "神经元" }],
      },
    },
    metadata: {},
    status: "verified",
  };

  rerender(<ResourcePanel resources={[mindmap]} />);

  expect(screen.getByRole("tab", { name: "知识导图" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByText("神经网络知识导图")).toBeInTheDocument();
});

test("resource panel exposes personal knowledge citations", () => {
  render(
    <ResourcePanel
      resources={[
        {
          ...resources[0],
          metadata: {
            sources: [
              {
                assetId: "asset-1",
                assetTitle: "BFS 课堂笔记",
                courseTitle: "算法",
                title: "广度优先搜索",
                excerpt: "广度优先搜索使用队列。",
              },
            ],
          },
        },
      ]}
    />,
  );

  expect(screen.getByText("知识来源")).toBeInTheDocument();
  expect(screen.getByText("算法 · BFS 课堂笔记")).toBeInTheDocument();
});

test("timeline exposes completed and failed agent states", () => {
  render(<AgentTimeline events={events} />);

  expect(screen.getByText("讲解文档完成")).toBeInTheDocument();
  expect(screen.getByText("动画生成失败")).toBeInTheDocument();
  expect(screen.getByText("失败")).toBeInTheDocument();
});

test("timeline shows each agent's latest state in its original order without completed-task spinners", () => {
  const history: AgentEvent[] = [
    { ...events[0], sequence: 1, agent: "orchestrator", status: "running", summary: "开始编排" },
    { ...events[0], sequence: 2, status: "running", summary: "开始文档" },
    { ...events[1], sequence: 3, status: "running", summary: "开始动画" },
    { ...events[0], sequence: 4 },
    { ...events[1], sequence: 5, status: "completed", summary: "动画完成" },
    { ...events[0], sequence: 6, agent: "orchestrator", summary: "全部完成" },
  ];
  const { rerender } = render(<AgentTimeline events={history.slice(0, 4)} />);
  const activeTimeline = screen.getByRole("list", { name: "智能体运行时间线" });
  expect(within(activeTimeline).getAllByText("进行中")).toHaveLength(2);
  expect(activeTimeline.querySelectorAll(".spin")).toHaveLength(2);

  rerender(<AgentTimeline events={history} />);
  const timeline = screen.getByRole("list", { name: "智能体运行时间线" });
  const rows = within(timeline).getAllByRole("listitem");

  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveTextContent("任务编排");
  expect(rows[1]).toHaveTextContent("讲解文档");
  expect(rows[2]).toHaveTextContent("动画微课");
  expect(within(timeline).queryByText("进行中")).not.toBeInTheDocument();
  expect(timeline.querySelector(".spin")).toBeNull();
});

test("timeline keeps the full timestamped history inspectable without historical spinners", async () => {
  render(<AgentTimeline events={[
    { ...events[0], sequence: 1, status: "running", summary: "开始生成讲解" },
    { ...events[0], sequence: 2 },
  ]} />);
  expect(screen.queryByText("开始生成讲解")).not.toBeInTheDocument();

  fireEvent.click(screen.getByText("查看全部 2 条事件"));

  expect(await screen.findByText("开始生成讲解")).toBeVisible();
  const history = screen.getByRole("list", { name: "全部智能体事件" });
  expect(within(history).getAllByRole("listitem")).toHaveLength(2);
  expect(history.querySelector('time[datetime="2026-01-01T00:00:00Z"]')).toBeInTheDocument();
  expect(history.querySelector(".spin")).toBeNull();
});

test("timeline exposes an actionable failure reason from the latest event", () => {
  render(<AgentTimeline events={[{
    ...events[1], data: { message: "请补充相关资料或连接可用的模型后重试。" },
  }]} />);

  expect(screen.getByText("请补充相关资料或连接可用的模型后重试。")).toBeVisible();
});
