import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import LearningConnectorDialog from "../src/components/LearningConnectorDialog";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderDialog() {
  return render(
    <LearningConnectorDialog
      open
      courses={[]}
      onClose={vi.fn()}
      onImported={vi.fn()}
    />,
  );
}

test("a failed status probe offers a retry instead of a dead QR button", async () => {
  // Regression: any status() error was treated as "not connected", so the
  // dialog rendered 生成二维码 which could only fail with connector_disabled.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(json({ detail: "boom" }, 500)),
  );

  renderDialog();

  expect(await screen.findByText("暂时读不到连接器状态")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "重新检查" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "生成学习通二维码" }),
  ).not.toBeInTheDocument();
});

test("retry after a failed probe recovers into the normal state", async () => {
  let calls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls += 1;
      if (calls === 1) return json({ detail: "boom" }, 500);
      return json({ enabled: false, connection: null });
    }),
  );

  renderDialog();
  await screen.findByText("暂时读不到连接器状态");

  fireEvent.click(screen.getByRole("button", { name: "重新检查" }));

  expect(
    await screen.findByText("学习通在线连接未开启"),
  ).toBeInTheDocument();
});

test("an expired login returns to a state where a new code can be generated", async () => {
  // Regression: login_not_found left the user on a screen whose only action
  // could never succeed, with a raw error message.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/learning/chaoxing/status")) {
        return json({ enabled: true, connection: null });
      }
      if (url.endsWith("/learning/chaoxing/login")) {
        return json(
          {
            id: "login-1",
            status: "pending",
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            revision: 1,
            message: null,
          },
          201,
        );
      }
      if (url.includes("/learning/chaoxing/login/login-1")) {
        return json({ detail: "login_not_found" }, 404);
      }
      return json({ detail: "not_found" }, 404);
    }),
  );

  renderDialog();
  fireEvent.click(
    await screen.findByRole("button", { name: "生成学习通二维码" }),
  );

  expect(
    await screen.findByText("二维码已失效，请重新生成。"),
  ).toBeInTheDocument();
  // The generate button is usable again rather than the dialog being stuck.
  expect(
    await screen.findByRole("button", { name: "生成学习通二维码" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("扫码会话不存在，请重新生成二维码。"),
  ).not.toBeInTheDocument();
});

test("an older poll cannot clear a refreshed QR code", async () => {
  let finishOldPoll!: (response: Response) => void;
  const oldPoll = new Promise<Response>((resolve) => { finishOldPoll = resolve; });
  const ticket = { id: "login-1", status: "pending", expiresAt: new Date(Date.now() + 300_000).toISOString() };
  let polls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) return json({ enabled: true, connection: null });
    if (url.endsWith("/chaoxing/login")) return json({ ...ticket, revision: 0 }, 201);
    if (url.endsWith("/refresh")) return json({ ...ticket, revision: 1 });
    if (url.endsWith("/login/login-1")) {
      polls += 1;
      return polls === 1 ? oldPoll : json({ status: "pending", message: null });
    }
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  await waitFor(() => expect(polls).toBe(1));
  fireEvent.click(screen.getByRole("button", { name: "刷新二维码" }));
  const qr = screen.getByRole("img", { name: "学习通扫码登录二维码" });
  await waitFor(() => expect(qr).toHaveAttribute("src", expect.stringContaining("revision=1")));
  await act(async () => finishOldPoll(json({ detail: "login_not_found" }, 404)));
  expect(qr).toBeInTheDocument();
  await waitFor(() => expect(polls).toBeGreaterThan(1));
});

test("an expired ticket on refresh offers a fresh code", async () => {
  let attempts = 0;
  const ticket = { status: "pending", expiresAt: new Date(Date.now() + 300_000).toISOString(), revision: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) return json({ enabled: true, connection: null });
    if (url.endsWith("/chaoxing/login")) return json({ ...ticket, id: `login-${++attempts}` }, 201);
    if (url.endsWith("/refresh")) return json({ detail: "login_expired" }, 410);
    if (/\/login\/login-\d$/.test(url)) return json({ status: "pending", message: null });
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  await screen.findByRole("img", { name: "学习通扫码登录二维码" });
  fireEvent.click(screen.getByRole("button", { name: "刷新二维码" }));
  expect(await screen.findByText("二维码已失效，请重新生成。")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "生成学习通二维码" }));
  expect(await screen.findByRole("img", { name: "学习通扫码登录二维码" }))
    .toHaveAttribute("src", expect.stringContaining("login-2"));
});
