import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { knowledgeApi } from "../src/api";
import ResourcePanel from "../src/components/ResourcePanel";
import AssessmentPage from "../src/pages/AssessmentPage";
import PathPage from "../src/pages/PathPage";
import ProfilePage from "../src/pages/ProfilePage";
import StudioPage from "../src/pages/StudioPage";
import TutorPage from "../src/pages/TutorPage";
import type { Course, Learner, LearningResource } from "../src/types";
import { createDefaultWorkspace } from "../src/workspace";

const learner: Learner = {
  id: "learner-1",
  name: "测试学生",
  course_id: "ai-intro",
  persona_id: "beginner",
  profile: { dimensions: {}, mastery: {} },
};

const course: Course = {
  id: "course-1",
  title: "人工智能导论",
  description: "AI 基础",
  color: "#e25d3f",
  assetCount: 1,
  knowledgeCount: 2,
  updatedAt: "2026-11-21T10:00:00Z",
};

const documentResource: LearningResource = {
  id: "resource-1",
  type: "document",
  title: "监督学习讲解",
  knowledge_point: "监督学习",
  content: { markdown: "# 监督学习" },
  metadata: {},
  status: "verified",
};

beforeEach(() => { vi.spyOn(knowledgeApi, "search").mockResolvedValue([]); });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("tutor request failure shows a visible retryable error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "tutor_unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(
    <TutorPage
      learner={learner}
      onNeedLearner={() => undefined}
      workspace={createDefaultWorkspace()}
      onNavigate={() => undefined}
    />,
  );

  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), {
    target: { value: "什么是监督学习？" },
  });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(/提问失败/);
});

test("successful resource download reports that it started", async () => {
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response("download body", {
        status: 200,
        headers: {
          "Content-Type": "text/markdown",
          "Content-Disposition": "attachment; filename=lesson.md",
        },
      }),
    ),
  );
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:test"),
    revokeObjectURL: vi.fn(),
  });
  render(<ResourcePanel resources={[documentResource]} />);

  fireEvent.click(screen.getByRole("button", { name: "下载" }));

  expect(await screen.findByRole("status")).toHaveTextContent("已开始下载");
});

test("failed resource download shows an error instead of silently stopping", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("denied", { status: 500 })),
  );
  render(<ResourcePanel resources={[documentResource]} />);

  fireEvent.click(screen.getByRole("button", { name: "下载" }));

  await waitFor(() => {
    expect(screen.getByRole("alert")).toHaveTextContent("下载失败");
  });
});

test("offline resources disclose their origin and the limited verification", () => {
  render(<ResourcePanel resources={[{
    ...documentResource,
    metadata: { generated_by: "offline" },
  }]} />);

  expect(screen.getByText("离线示例")).toBeInTheDocument();
  expect(screen.getByText("格式与引用已检查")).toBeInTheDocument();
  expect(screen.queryByText("已通过质检")).not.toBeInTheDocument();
});

test("a failed resource shows its reason and offers no download or empty renderer", () => {
  render(<ResourcePanel resources={[{
    ...documentResource,
    type: "mindmap",
    status: "failed",
    content: { message: "资料不足，请补充资料后重试。" },
  }]} />);

  expect(screen.getByRole("alert")).toHaveTextContent("资料不足");
  expect(screen.queryByRole("button", { name: "下载" })).not.toBeInTheDocument();
});

test("changing the studio topic writes it to shared workspace state", () => {
  const onWorkspaceChange = vi.fn();
  render(
    <StudioPage
      learner={learner}
      onNeedLearner={() => undefined}
      workspace={createDefaultWorkspace()}
      onWorkspaceChange={onWorkspaceChange}
      onNavigate={() => undefined}
      courses={[course]}
    />,
  );

  fireEvent.change(screen.getByLabelText("学习主题"), {
    target: { value: "机器学习" },
  });

  expect(onWorkspaceChange).toHaveBeenCalledWith(expect.objectContaining({
    activeTopic: "机器学习",
    latestRunId: null,
    resourceCount: 0,
  }));
});

test("failed resource generation turns the primary action into a retry", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "generation_unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(
    <StudioPage
      learner={learner}
      onNeedLearner={() => undefined}
      workspace={{ ...createDefaultWorkspace(), activeTopic: "机器学习" }}
      onWorkspaceChange={() => undefined}
      onNavigate={() => undefined}
      courses={[course]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /generation_unavailable/,
  );
  expect(
    screen.getByRole("button", { name: "重试生成六类资源" }),
  ).toBeEnabled();
});

test("failed profile message is removed and restored to the composer", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "profile_unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(
    <ProfilePage
      learner={learner}
      onProfileUpdated={() => undefined}
      onNeedLearner={() => undefined}
      onNavigate={() => undefined}
    />,
  );

  const message = "我喜欢视频，每周学习六小时。";
  fireEvent.change(screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好"), {
    target: { value: message },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));

  expect(await screen.findByText(/profile_unavailable/)).toBeInTheDocument();
  expect(screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好")).toHaveValue(message);
  expect(within(screen.getByRole("log")).queryByText(message)).not.toBeInTheDocument();
});

test("profile interview accepts custom text, removes canned prompts and never reuses extracted answers", async () => {
  const onProfileUpdated = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          profile: { dimensions: { 资源偏好: { value: "视觉图解", evidence: "我喜欢看视频", confidence: 0.8, updated_at: "2026-12-05T00:00:00Z" } }, mastery: {} },
          assistant_message: "已更新 1 个画像维度。",
          changed_dimensions: ["资源偏好"],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ),
  );
  render(
    <ProfilePage
      learner={learner}
      onProfileUpdated={onProfileUpdated}
      onNeedLearner={() => undefined}
      onNavigate={() => undefined}
    />,
  );

  expect(screen.getByText("0 / 8 个信息项")).toBeInTheDocument();
  expect(screen.getByText(/画像可选，未填写的项目不影响使用知识库/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "用知识库生成资源" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /我每周只能学3小时/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /我想了解监督学习/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /我喜欢看视频/ })).not.toBeInTheDocument();
  const customAnswer = "我每周一、三、五晚各学习一小时，实验周会暂停，更喜欢通过项目练习。";
  fireEvent.change(screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好"), {
    target: { value: customAnswer },
  });
  expect(screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好")).toHaveValue(customAnswer);
  fireEvent.click(screen.getByRole("button", { name: "发送" }));

  await waitFor(() => expect(onProfileUpdated).toHaveBeenCalled());
  expect(await screen.findByText(/已更新 1 个画像维度/)).toBeInTheDocument();
  expect(screen.getByRole("log")).toHaveTextContent(customAnswer);
  expect(screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好")).toHaveValue("");
});

test("tutor keeps a conversation while switching pages and offers clear", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ text: "答案已保留", sources: [], refused: false, refusal_reason: null }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ),
  );
  function TutorHarness() {
    const [visible, setVisible] = useState(true);
    return (
      <>
        <button onClick={() => setVisible((value) => !value)}>切换学习工具</button>
        {visible ? (
          <TutorPage
            learner={learner}
            onNeedLearner={() => undefined}
            workspace={{ ...createDefaultWorkspace(), sourceCourseId: course.id, activeTopic: "神经网络" }}
            onNavigate={() => undefined}
            courses={[course]}
          />
        ) : <div>其他页面</div>}
      </>
    );
  }
  render(<TutorHarness />);
  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), { target: { value: "问题A" } });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));
  expect(await screen.findByText("答案已保留")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "切换学习工具" }));
  expect(screen.getByText("其他页面")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "切换学习工具" }));
  expect(await screen.findByText("答案已保留")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "清空对话" }));
  expect(screen.queryByText("答案已保留")).not.toBeInTheDocument();
});

test("failed path generation offers a working retry", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "path_unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "path-1",
            learner_id: learner.id,
            title: "重新生成的路径",
            adjustment_note: "已恢复",
            nodes: [{
              id: "retry-node",
              title: "恢复后的学习节点",
              topic: "神经网络",
              status: "current",
              dependency: null,
              recommendation: "继续阅读",
              resource_types: ["document"],
            }],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
  );

  render(
    <PathPage
      learner={learner}
      onNeedLearner={() => undefined}
      onWorkspaceChange={() => undefined}
      onNavigate={() => undefined}
    />,
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(/path_unavailable/);
  fireEvent.click(screen.getByRole("button", { name: "重新生成路径" }));

  expect(await screen.findByText("重新生成的路径")).toBeInTheDocument();
});

test("assessment explains how many questions are still unanswered", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          questions: [
            {
              id: "q1",
              stem: "题目一",
              options: ["A", "B"],
              knowledge_point: "知识点一",
              explanation: "",
            },
            {
              id: "q2",
              stem: "题目二",
              options: ["A", "B"],
              knowledge_point: "知识点二",
              explanation: "",
            },
          ],
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    ),
  );

  render(
    <AssessmentPage
      learner={learner}
      onNeedLearner={() => undefined}
      onProfileUpdated={() => undefined}
      onAssessmentComplete={() => undefined}
      onNavigate={() => undefined}
    />,
  );

  const firstQuestion = (
    await screen.findByRole("heading", { name: "题目一" })
  ).closest("article");
  expect(firstQuestion).not.toBeNull();
  fireEvent.click(within(firstQuestion!).getByRole("button", { name: "AA" }));

  expect(screen.getByText("还差 1 题，完成后才能提交")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "提交并更新画像" }),
  ).toBeDisabled();
});

test("failed assessment loading offers a working reload", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "questions_unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            questions: [
              {
                id: "q1",
                stem: "恢复后的题目",
                options: ["A", "B"],
                knowledge_point: "知识点",
                explanation: "",
              },
            ],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
  );

  render(
    <AssessmentPage
      learner={learner}
      onNeedLearner={() => undefined}
      onProfileUpdated={() => undefined}
      onAssessmentComplete={() => undefined}
      onNavigate={() => undefined}
    />,
  );

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /questions_unavailable/,
  );
  fireEvent.click(screen.getByRole("button", { name: "重新加载题目" }));

  expect(await screen.findByText("恢复后的题目")).toBeInTheDocument();
});
