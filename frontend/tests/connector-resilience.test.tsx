import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import LearningConnectorDialog from "../src/components/LearningConnectorDialog";
import type { LearningConnection } from "../src/types";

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

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((finish) => { resolve = finish; });
  return { promise, resolve };
}

const recoveredConnection: LearningConnection = {
  id: "connected-1",
  provider: "chaoxing",
  status: "connected",
  remoteNickname: "已确认的同学",
  expiresAt: "2026-12-08T00:00:00Z",
  lastSyncedAt: null,
  createdAt: "2026-12-07T00:00:00Z",
  updatedAt: "2026-12-07T00:00:00Z",
};

function loginTicket(id = "login-1") {
  return {
    id,
    status: "pending",
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
    revision: 0,
    message: null,
  };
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

test("a lost successful poll response recovers the connected session after the ticket disappears", async () => {
  let consumed = false;
  let lostResponse = true;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) return json({ enabled: true, connection: consumed ? recoveredConnection : null });
    if (url.endsWith("/chaoxing/login")) return json(loginTicket(), 201);
    if (url.endsWith("/login/login-1")) {
      consumed = true;
      if (lostResponse) {
        lostResponse = false;
        throw new TypeError("扫码成功响应丢失");
      }
      return json({ detail: "login_not_found" }, 404);
    }
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  await screen.findByText("扫码成功响应丢失");
  fireEvent.click(screen.getByRole("button", { name: "刷新扫码状态" }));

  expect(await screen.findByText("已连接：已确认的同学")).toBeVisible();
  expect(screen.getByRole("button", { name: "读取课程资料" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "生成学习通二维码" })).not.toBeInTheDocument();
  expect(screen.queryByAltText("学习通扫码登录二维码")).not.toBeInTheDocument();
  expect(screen.queryByText("二维码已失效，请重新生成。")).not.toBeInTheDocument();
});

test.each([
  { status: "expired", remoteNickname: null, message: "login_expired" },
  { status: "expired", remoteNickname: null, message: null },
])("an expired poll result verifies the durable connection before asking for another scan ($message)", async (result) => {
  let started = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) return json({ enabled: true, connection: started ? recoveredConnection : null });
    if (url.endsWith("/chaoxing/login")) {
      started = true;
      return json(loginTicket(), 201);
    }
    if (url.endsWith("/login/login-1")) return json(result);
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));

  expect(await screen.findByText("已连接：已确认的同学")).toBeVisible();
  expect(screen.queryByRole("button", { name: "生成学习通二维码" })).not.toBeInTheDocument();
});

test("refresh racing a consumed ticket recovers the connection while ignoring the old successful poll", async () => {
  const oldPoll = deferredResponse();
  const refresh = deferredResponse();
  let consumed = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) return json({ enabled: true, connection: consumed ? recoveredConnection : null });
    if (url.endsWith("/chaoxing/login")) return json(loginTicket(), 201);
    if (url.endsWith("/refresh")) return refresh.promise;
    if (url.endsWith("/login/login-1")) return oldPoll.promise;
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  await screen.findByAltText("学习通扫码登录二维码");
  fireEvent.click(screen.getByRole("button", { name: "刷新二维码" }));
  consumed = true;
  await act(async () => oldPoll.resolve(json({ status: "connected", remoteNickname: "迟到的轮询", message: null })));
  expect(screen.getByAltText("学习通扫码登录二维码")).toBeVisible();
  expect(screen.getByRole("button", { name: "刷新二维码" })).toBeDisabled();
  await act(async () => refresh.resolve(json({ detail: "login_not_found" }, 404)));

  expect(await screen.findByText("已连接：已确认的同学")).toBeVisible();
  expect(screen.getByRole("button", { name: "读取课程资料" })).toBeEnabled();
  expect(screen.queryByText("已连接：迟到的轮询")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "生成学习通二维码" })).not.toBeInTheDocument();
});

test.each(["poll", "refresh"])("a failed %s recovery probe requires a status retry before another scan", async (operation) => {
  const recovery = deferredResponse();
  let statusProbes = 0;
  let loginAttempts = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) {
      statusProbes += 1;
      if (statusProbes === 1) return json({ enabled: true, connection: null });
      if (statusProbes === 2) return recovery.promise;
      return json({ enabled: true, connection: recoveredConnection });
    }
    if (url.endsWith("/chaoxing/login")) {
      loginAttempts += 1;
      return json(loginTicket(), 201);
    }
    if (url.endsWith("/refresh") || (operation === "poll" && url.endsWith("/login/login-1"))) {
      return json({ detail: "login_not_found" }, 404);
    }
    if (url.endsWith("/login/login-1")) return json({ status: "pending", remoteNickname: null, message: null });
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  if (operation === "refresh") {
    await screen.findByAltText("学习通扫码登录二维码");
    fireEvent.click(screen.getByRole("button", { name: "刷新二维码" }));
  }

  expect(await screen.findByText("正在检查学习通连接状态")).toBeVisible();
  expect(screen.queryByRole("button", { name: "生成学习通二维码" })).not.toBeInTheDocument();
  await act(async () => recovery.resolve(json({ detail: "upstream_unavailable" }, 503)));
  expect(await screen.findByText("暂时读不到连接器状态")).toBeVisible();
  expect(screen.queryByRole("button", { name: "生成学习通二维码" })).not.toBeInTheDocument();
  expect(screen.queryByText("二维码已失效，请重新生成。")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
  expect(await screen.findByText("已连接：已确认的同学")).toBeVisible();
  // Status retry must preserve the connection rather than replacing it with a new login.
  expect(loginAttempts).toBe(1);
});

test.each([null, { ...recoveredConnection, status: "expired" }])("a terminal ticket offers another scan only after status confirms no usable connection (%j)", async (connection) => {
  const recovery = deferredResponse();
  let statusProbes = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) {
      statusProbes += 1;
      return statusProbes === 1 ? json({ enabled: true, connection: null }) : recovery.promise;
    }
    if (url.endsWith("/chaoxing/login")) return json(loginTicket(), 201);
    if (url.endsWith("/login/login-1")) return json({ detail: "login_not_found" }, 404);
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));

  expect(await screen.findByText("正在检查学习通连接状态")).toBeVisible();
  expect(screen.queryByRole("button", { name: "生成学习通二维码" })).not.toBeInTheDocument();
  await act(async () => recovery.resolve(json({ enabled: true, connection })));
  expect(await screen.findByRole("button", { name: "生成学习通二维码" })).toBeEnabled();
  expect(screen.getByText("二维码已失效，请重新生成。")).toBeVisible();
  expect(screen.queryByRole("button", { name: "读取课程资料" })).not.toBeInTheDocument();
});

test.each(["poll", "refresh"])("closing and reopening during %s recovery ignores the old status response", async (operation) => {
  const recovery = deferredResponse();
  let statusProbes = 0;
  let loginAttempts = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) {
      statusProbes += 1;
      return statusProbes === 2 ? recovery.promise : json({ enabled: true, connection: null });
    }
    if (url.endsWith("/chaoxing/login")) return json(loginTicket(`login-${++loginAttempts}`), 201);
    if (url.endsWith("/refresh") || (operation === "poll" && url.endsWith("/login/login-1"))) {
      return json({ detail: "login_not_found" }, 404);
    }
    if (/\/login\/login-\d$/.test(url)) return json({ status: "pending", remoteNickname: null, message: null });
    return json({ detail: "not_found" }, 404);
  }));
  const props = { courses: [], onClose: vi.fn(), onImported: vi.fn() };
  const { rerender } = render(<LearningConnectorDialog open {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  if (operation === "refresh") {
    await screen.findByAltText("学习通扫码登录二维码");
    fireEvent.click(screen.getByRole("button", { name: "刷新二维码" }));
  }
  await screen.findByText("正在检查学习通连接状态");
  fireEvent.click(screen.getByRole("button", { name: "关闭学习通导入" }));
  rerender(<LearningConnectorDialog open={false} {...props} />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  rerender(<LearningConnectorDialog open {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  expect(await screen.findByAltText("学习通扫码登录二维码")).toHaveAttribute("src", expect.stringContaining("login-2"));

  await act(async () => recovery.resolve(json({ enabled: true, connection: recoveredConnection })));
  expect(screen.getByAltText("学习通扫码登录二维码")).toHaveAttribute("src", expect.stringContaining("login-2"));
  expect(screen.queryByText("已连接：已确认的同学")).not.toBeInTheDocument();
  expect(screen.queryByText("二维码已失效，请重新生成。")).not.toBeInTheDocument();
});

test("an upstream session_expired result does not revive a previously connected status", async () => {
  let started = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/status")) return json({ enabled: true, connection: started ? recoveredConnection : null });
    if (url.endsWith("/chaoxing/login")) {
      started = true;
      return json(loginTicket(), 201);
    }
    if (url.endsWith("/login/login-1")) return json({ status: "expired", remoteNickname: null, message: "session_expired" });
    return json({ detail: "not_found" }, 404);
  }));
  renderDialog();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));

  expect(await screen.findByRole("button", { name: "生成学习通二维码" })).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent("学习通会话已过期或账号已切换");
  expect(screen.queryByText("已连接：已确认的同学")).not.toBeInTheDocument();
});
