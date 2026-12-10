import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import WorkspaceBar from "../src/components/WorkspaceBar";
import ProfilePage from "../src/pages/ProfilePage";
import type { Learner } from "../src/types";
import { createDefaultWorkspace } from "../src/workspace";

const dimension = {
  value: "已记录",
  evidence: "用户原话",
  confidence: 0.8,
  updated_at: "2026-12-09T00:00:00Z",
};

const partialLearner: Learner = {
  id: "partial-profile",
  name: "测试同学",
  course_id: "ai-intro",
  persona_id: null,
  profile: {
    dimensions: {
      先修知识: dimension,
      当前薄弱点: dimension,
      资源偏好: dimension,
    },
    mastery: {},
  },
};

test("a partial profile is informative without repeatedly asking for completion", () => {
  render(
    <WorkspaceBar
      learner={partialLearner}
      workspace={createDefaultWorkspace()}
      active="profile"
      onNavigate={vi.fn()}
    />,
  );

  expect(screen.getByRole("button", { name: "学习画像 3/8 项" })).toHaveTextContent("画像 3/8");
  expect(screen.queryByText("画像待完善")).not.toBeInTheDocument();
  expect(screen.getByText("生成个性化资源")).toBeInTheDocument();
});

test("an empty profile can proceed directly to knowledge generation", () => {
  const navigate = vi.fn();
  render(<ProfilePage
    learner={{ ...partialLearner, profile: { dimensions: {}, mastery: {} } }}
    onProfileUpdated={vi.fn()} onNeedLearner={vi.fn()} onNavigate={navigate}
  />);
  fireEvent.click(screen.getByRole("button", { name: "用知识库生成资源" }));
  expect(navigate).toHaveBeenCalledWith("studio");
});
