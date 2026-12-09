import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import AssessmentPage from "../src/pages/AssessmentPage";
import TutorPage from "../src/pages/TutorPage";
import type { Learner } from "../src/types";
import { createDefaultWorkspace } from "../src/workspace";

const learner: Learner = {
  id: "learner-features",
  name: "测试同学",
  course_id: "ai-intro",
  persona_id: "beginner",
  profile: { dimensions: {}, mastery: {} },
};

const ignore = () => undefined;

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("assessment result explains every answer after grading", async () => {
  const question = {
    id: "q-review",
    stem: "监督学习需要什么数据？",
    options: ["带标签数据", "无标签数据"],
    knowledge_point: "监督学习",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/assessments/questions")) {
        return json({ questions: [question] });
      }
      return json({
        score: 0,
        correct_count: 0,
        total: 1,
        mastery: { 监督学习: 0.3 },
        updated_profile: learner.profile,
        recommendation: "需要复习监督学习。",
        review: [
          {
            ...question,
            selected_answer: 1,
            correct_answer: 0,
            correct: false,
            explanation: "监督学习使用带标签数据。",
          },
        ],
      });
    }),
  );

  render(
    <AssessmentPage
      learner={learner}
      onNeedLearner={ignore}
      onProfileUpdated={ignore}
      onAssessmentComplete={ignore}
      onNavigate={ignore}
      workspace={{ ...createDefaultWorkspace(), latestRunId: "run-review" }}
    />,
  );

  fireEvent.click(
    (await screen.findAllByRole("button", { name: /无标签数据/ }))[0],
  );
  fireEvent.click(screen.getByRole("button", { name: /提交并更新画像/ }));

  expect(await screen.findByText("你的答案：无标签数据")).toBeInTheDocument();
  expect(screen.getByText("正确答案：带标签数据")).toBeInTheDocument();
  expect(screen.getByText("解析：监督学习使用带标签数据。")).toBeInTheDocument();
  expect(screen.getByText("回答错误")).toBeInTheDocument();
});

test("tutor can open the original personal source inline", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/tutor")) {
        return json({
          text: "根据课程资料：链表适合频繁插入删除。",
          sources: [
            {
              title: "链表笔记",
              module: "数据结构",
              knowledge_point: "链表",
              path: "asset-chain",
            },
          ],
          refused: false,
          refusal_reason: null,
        });
      }
      return json({
        id: "asset-chain",
        courseId: "course-chain",
        courseTitle: "数据结构",
        kind: "note",
        title: "链表笔记",
        originalName: null,
        mimeType: null,
        status: "ready",
        summary: "",
        content: "链表适合频繁插入和删除。",
        tags: [],
        knowledgeCount: 1,
        error: null,
        createdAt: "2026-12-06T00:00:00Z",
        updatedAt: "2026-12-06T00:00:00Z",
        sizeBytes: 18,
        chunks: [],
        fileAvailable: false,
      });
    }),
  );

  render(
    <TutorPage
      learner={learner}
      onNeedLearner={ignore}
      workspace={{ ...createDefaultWorkspace(), sourceCourseId: "course-chain" }}
      onNavigate={ignore}
      courses={[
        {
          id: "course-chain",
          title: "数据结构",
          description: "",
          color: "#406787",
          updatedAt: "2026-12-06T00:00:00Z",
          assetCount: 1,
          knowledgeCount: 1,
        },
      ]}
    />,
  );

  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), {
    target: { value: "链表适合什么情况？" },
  });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));
  fireEvent.click(await screen.findByRole("button", { name: "打开原资料：链表笔记" }));

  expect(await screen.findByText("链表适合频繁插入和删除。")).toBeInTheDocument();
});

test("sample tutor hides an empty topic and names the example source accurately", () => {
  render(
    <TutorPage
      learner={learner}
      onNeedLearner={ignore}
      workspace={createDefaultWorkspace()}
      onNavigate={ignore}
    />,
  );

  expect(screen.getByText(/示例知识库《人工智能导论》/)).toBeInTheDocument();
  expect(screen.queryByText(/当前主题：/)).not.toBeInTheDocument();
});

test("tutor failure preserves the backend reason and offers a retry label", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      json({ detail: "tutor_source_unavailable" }, 503),
    ),
  );
  render(
    <TutorPage
      learner={learner}
      onNeedLearner={ignore}
      workspace={createDefaultWorkspace()}
      onNavigate={ignore}
    />,
  );

  const question = screen.getByPlaceholderText("向课程知识库提问");
  fireEvent.change(question, { target: { value: "什么是监督学习？" } });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /tutor_source_unavailable.*请重试/,
  );
  expect(await screen.findByRole("button", { name: "重试提问" })).toBeEnabled();
  expect(question).toHaveValue("什么是监督学习？");
});

test("tutor conversation survives leaving and reopening the page", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      json({
        text: "链表适合频繁插入删除。",
        sources: [],
        refused: false,
        refusal_reason: null,
      }),
    ),
  );
  const context = {
    learner,
    onNeedLearner: ignore,
    workspace: {
      ...createDefaultWorkspace(),
      sourceCourseId: "course-persistence",
      activeTopic: "链表",
    },
    onNavigate: ignore,
    courses: [
      {
        id: "course-persistence",
        title: "数据结构",
        description: "",
        color: "#406787",
        updatedAt: "2026-12-06T00:00:00Z",
        assetCount: 1,
        knowledgeCount: 1,
      },
    ],
  };
  const first = render(<TutorPage {...context} />);
  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), {
    target: { value: "链表适合什么情况？" },
  });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));
  expect(await screen.findByText("链表适合频繁插入删除。")).toBeInTheDocument();
  first.unmount();

  render(<TutorPage {...context} />);

  expect(
    screen.getByText("链表适合频繁插入删除。"),
  ).toBeInTheDocument();
  expect(screen.getByText("链表适合什么情况？")).toBeInTheDocument();
});

test("assessment answers survive leaving and returning to the page", async () => {
  const question = {
    id: "q-persist",
    stem: "哪个选项表示队列？",
    options: ["先进先出", "后进先出"],
    knowledge_point: "队列",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/assessments/questions")) return json({ questions: [question] });
      return json({
        score: 100,
        correct_count: 1,
        total: 1,
        mastery: { 队列: 1 },
        updated_profile: learner.profile,
        recommendation: "继续巩固队列。",
        review: [{
          ...question,
          selected_answer: 0,
          correct_answer: 0,
          correct: true,
          explanation: "队列先进先出。",
        }],
      });
    }),
  );
  const context = {
    learner,
    onNeedLearner: ignore,
    workspace: { ...createDefaultWorkspace(), latestRunId: "run-persist" },
    onNavigate: ignore,
    onProfileUpdated: ignore,
    onAssessmentComplete: ignore,
  };

  const first = render(<AssessmentPage {...context} />);
  fireEvent.click(await screen.findByRole("button", { name: /先进先出/ }));
  expect(screen.getByText("1 / 1 已作答")).toBeInTheDocument();
  first.unmount();

  render(<AssessmentPage {...context} />);
  expect(await screen.findByRole("button", { name: /先进先出/ })).toHaveClass("selected");
  expect(screen.getByText("1 / 1 已作答")).toBeInTheDocument();
});

test("assessment report survives navigation and retest clears it", async () => {
  const question = {
    id: "q-report",
    stem: "报告题",
    options: ["是", "否"],
    knowledge_point: "报告",
  };
  const result = {
    score: 100,
    correct_count: 1,
    total: 1,
    mastery: { 报告: 1 },
    updated_profile: learner.profile,
    recommendation: "报告已保存。",
    review: [{
      ...question,
      selected_answer: 0,
      correct_answer: 0,
      correct: true,
      explanation: "报告解析。",
    }],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/assessments/questions")) return json({ questions: [question] });
      return json(result);
    }),
  );
  const context = {
    learner,
    onNeedLearner: ignore,
    workspace: { ...createDefaultWorkspace(), latestRunId: "run-report" },
    onNavigate: ignore,
    onProfileUpdated: ignore,
    onAssessmentComplete: ignore,
  };

  const first = render(<AssessmentPage {...context} />);
  fireEvent.click(await screen.findByRole("button", { name: /是/ }));
  fireEvent.click(screen.getByRole("button", { name: "提交并更新画像" }));
  expect(await screen.findByText("报告已保存。")).toBeInTheDocument();
  first.unmount();

  render(<AssessmentPage {...context} />);
  expect(await screen.findByText("报告已保存。")).toBeInTheDocument();
  expect(screen.getByText("你的答案：是")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "再测一次" }));
  expect(await screen.findByRole("heading", { name: "报告题" })).toBeInTheDocument();
  expect(screen.queryByText("报告已保存。")).not.toBeInTheDocument();
  expect(
    JSON.parse(localStorage.getItem(
      `learnflow_assessment:${learner.id}:run-report`,
    ) ?? "null"),
  ).toEqual({ answers: {}, result: null });
});

test("tutor persists an in-flight question across page navigation", async () => {
  let resolveTutor: ((response: Response) => void) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>((resolve) => {
      resolveTutor = resolve;
    })),
  );
  const context = {
    learner,
    onNeedLearner: ignore,
    workspace: {
      ...createDefaultWorkspace(),
      sourceCourseId: "course-flight",
      activeTopic: "链表",
    },
    onNavigate: ignore,
  };

  const first = render(<TutorPage {...context} />);
  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), {
    target: { value: "链表复杂度是多少？" },
  });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));
  expect(await screen.findByRole("button", { name: "提问" })).toBeDisabled();
  first.unmount();

  expect(
    localStorage.getItem(
      `learnflow_tutor:${learner.id}:course-flight:链表`,
    ),
  ).toContain("链表复杂度是多少？");

  render(<TutorPage {...context} />);
  expect(screen.getByPlaceholderText("向课程知识库提问"))
    .toHaveValue("链表复杂度是多少？");
  resolveTutor?.(json({
    text: "链表访问为 O(n)。",
    sources: [],
    refused: false,
    refusal_reason: null,
  }));
});

test("tutor cancels an original-source request when the page unmounts", async () => {
  let assetSignal: AbortSignal | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/tutor")) {
        return Promise.resolve(json({
          text: "根据资料回答。",
          sources: [{
            title: "待取消资料",
            module: "课程",
            knowledge_point: "资料",
            path: "asset-cancel",
          }],
          refused: false,
          refusal_reason: null,
        }));
      }
      assetSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => undefined);
    }),
  );
  const context = {
    learner,
    onNeedLearner: ignore,
    workspace: { ...createDefaultWorkspace(), sourceCourseId: "course-cancel" },
    onNavigate: ignore,
  };

  const view = render(<TutorPage {...context} />);
  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), {
    target: { value: "打开资料" },
  });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));
  fireEvent.click(await screen.findByRole("button", { name: "打开原资料：待取消资料" }));
  expect(assetSignal).toBeDefined();

  view.unmount();
  expect(assetSignal?.aborted).toBe(true);
});
