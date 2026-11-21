import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import App from "../src/App";
import type { Learner } from "../src/types";

const learner: Learner = {
  id: "learner-1",
  name: "测试学生",
  course_id: "ai-intro",
  persona_id: "beginner",
  profile: { dimensions: {}, mastery: {} },
};

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

test("renders the learning workspace navigation", () => {
  render(<App />);

  expect(screen.getByText("知序 LearnFlow")).toBeTruthy();
  expect(screen.getByText("学习画像")).toBeTruthy();
  expect(screen.getByText("资源工作室")).toBeTruthy();
});

test("switching learners requires confirmation before clearing progress", () => {
  window.localStorage.setItem("learnflow_learner", JSON.stringify(learner));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<App />);

  fireEvent.click(
    screen.getByRole("button", { name: /测试学生.*切换演示学生/ }),
  );

  expect(confirm).toHaveBeenCalledWith(
    "切换演示学生将清空当前资源、路径与评估状态，确定继续吗？",
  );
  expect(screen.getByText("继续你的学习")).toBeInTheDocument();
  expect(screen.queryByText("选择一位演示学生")).not.toBeInTheDocument();
});
