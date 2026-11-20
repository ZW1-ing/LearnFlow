import { fireEvent, render, screen } from "@testing-library/react";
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

test("timeline exposes completed and failed agent states", () => {
  render(<AgentTimeline events={events} />);

  expect(screen.getByText("讲解文档完成")).toBeInTheDocument();
  expect(screen.getByText("动画生成失败")).toBeInTheDocument();
  expect(screen.getByText("失败")).toBeInTheDocument();
});
