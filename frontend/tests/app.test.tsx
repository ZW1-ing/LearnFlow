import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import App from "../src/App";

test("renders the learning workspace navigation", () => {
  render(<App />);

  expect(screen.getByText("知序 LearnFlow")).toBeTruthy();
  expect(screen.getByText("学习画像")).toBeTruthy();
  expect(screen.getByText("资源工作室")).toBeTruthy();
});
