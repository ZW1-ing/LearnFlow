import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import App from "../src/App";
import type { AuthContext, Learner } from "../src/types";
import { createDefaultWorkspace, saveWorkspace, workspaceStorageKey } from "../src/workspace";

const authContext: AuthContext = {
  user: { id: "panel-user", name: "林同学", email: "panel@example.com" },
  workspace: { id: "panel-workspace", name: "林同学的知识空间", role: "owner" },
};

const dimension = {
  value: "已经掌握",
  evidence: "对话补充",
  confidence: 0.9,
  updated_at: "2026-12-06T00:00:00Z",
};

const learner: Learner = {
  id: "panel-learner",
  name: "林同学",
  course_id: "ai-intro",
  persona_id: null,
  profile: {
    dimensions: Object.fromEntries(
      ["先修知识", "学习目标", "认知风格", "当前薄弱点", "资源偏好", "学习节奏", "编程基础", "兴趣方向"]
        .map((name) => [name, dimension]),
    ),
    mastery: {},
  },
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("learning tools show live status and jump to the next useful step", async () => {
  const latestRun = {
    id: "panel-run",
    learner_id: learner.id,
    source_course_id: "course-1",
    topic: "神经网络",
    status: "completed",
    progress: 100,
  };
  saveWorkspace(
    {
      ...createDefaultWorkspace(),
      sourceCourseId: latestRun.source_course_id,
      activeTopic: latestRun.topic,
      latestRunId: latestRun.id,
      latestRunStatus: "completed",
      resourceCount: 6,
      pathGenerated: true,
      lastAssessmentScore: 88,
      lastAssessmentAt: "2026-12-06T00:00:00Z",
    },
    workspaceStorageKey(authContext.user.id),
  );

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return response(authContext);
      if (url.endsWith("/health")) return response({ status: "ok", model_mode: "mock" });
      if (url.endsWith("/learners/current")) {
        return response({ learner, latestRun });
      }
      if (url.endsWith(`/runs/${latestRun.id}`)) {
        return response({
          ...latestRun,
          events: [],
          resources: Array.from({ length: 6 }, (_, index) => ({
            id: `resource-${index}`,
            type: "document",
            title: `资源 ${index}`,
            knowledge_point: "神经网络",
            content: {},
            metadata: {},
            status: "verified",
          })),
        });
      }
      if (url.includes("/knowledge/overview")) {
        return response({
          courseCount: 1,
          assetCount: 3,
          knowledgeCount: 6,
          pendingCount: 0,
          recentAssets: [],
          courses: [],
          topTags: [],
        });
      }
      if (url.endsWith("/courses")) return response({ items: [] });
      return response({ detail: `unexpected_request: ${url}` }, 404);
    }),
  );

  render(<App />);

  const profile = await screen.findByRole("button", { name: "学习画像" });
  await waitFor(() => expect(profile).toHaveAccessibleDescription(/8\/8/));
  expect(screen.getByRole("button", { name: "智能生成" })).toHaveAccessibleDescription(/6\/6/);
  expect(screen.getByRole("button", { name: "学习计划" })).toHaveAccessibleDescription(/已规划/);
  expect(screen.getByRole("button", { name: "智能辅导" })).toHaveAccessibleDescription(/可提问/);
  expect(screen.getByRole("button", { name: "效果评估" })).toHaveAccessibleDescription(/88分/);

  fireEvent.click(screen.getByRole("button", { name: /下一步：进入智能辅导/ }));
  expect(await screen.findByRole("heading", { name: "先找证据，再回答" })).toBeVisible();
  expect(window.location.hash).toBe("#tutor");

  window.history.back();
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "个人知识工作台" })).toBeVisible(),
  );
});
