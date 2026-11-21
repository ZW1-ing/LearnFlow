import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import ResourcePanel from "../src/components/ResourcePanel";
import TutorPage from "../src/pages/TutorPage";
import type { Learner, LearningResource } from "../src/types";
import { createDefaultWorkspace } from "../src/workspace";

const learner: Learner = {
  id: "learner-1",
  name: "测试学生",
  course_id: "ai-intro",
  persona_id: "beginner",
  profile: { dimensions: {}, mastery: {} },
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
