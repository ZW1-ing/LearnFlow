import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import ProfileRadar from "../src/components/ProfileRadar";
import type { LearnerProfile } from "../src/types";

const profile: LearnerProfile = {
  dimensions: {
    当前薄弱点: {
      value: "链表、操作系统",
      evidence: "链表和操作系统都不太会",
      confidence: 0.88,
      updated_at: "2026-12-09T00:00:00Z",
    },
    学习节奏: {
      value: "每周3小时",
      evidence: "我每周只能学3小时",
      confidence: 0.88,
      updated_at: "2026-12-09T00:00:00Z",
    },
  },
  mastery: {},
};

test("radar explains confidence and lists the learner's actual dimension values", () => {
  render(<ProfileRadar profile={profile} />);

  expect(screen.getByRole("img", { name: /画像信息明确度/ })).toBeInTheDocument();
  const values = screen.getByRole("list", { name: "画像维度明细" });
  expect(within(values).getByText("链表、操作系统")).toBeVisible();
  expect(within(values).getByText("每周3小时")).toBeVisible();
  expect(within(values).getAllByText("待补充")).toHaveLength(6);
  expect(screen.getByText(/轴长表示信息明确度/)).toBeVisible();
});
