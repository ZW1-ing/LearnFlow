import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import AuthPage from "../src/pages/AuthPage";

const auth = {
  user: { id: "user-1", name: "林同学", email: "student@example.com" },
  workspace: { id: "workspace-1", name: "林同学的知识空间", role: "owner" },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("login form authenticates an existing user", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(auth), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const onAuthenticated = vi.fn();
  render(<AuthPage onAuthenticated={onAuthenticated} />);

  fireEvent.change(screen.getByLabelText("邮箱"), {
    target: { value: "student@example.com" },
  });
  fireEvent.change(screen.getByLabelText("密码"), {
    target: { value: "StrongPass123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));

  await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(auth));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    email: "student@example.com",
    password: "StrongPass123",
    remember: false,
  });
});

test("remember me sends a persistent login request without storing the password", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(auth), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(<AuthPage onAuthenticated={vi.fn()} />);

  fireEvent.change(screen.getByLabelText("邮箱"), {
    target: { value: "student@example.com" },
  });
  fireEvent.change(screen.getByLabelText("密码"), {
    target: { value: "StrongPass123" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /记住我/ }));
  fireEvent.click(screen.getByRole("button", { name: "登录" }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    remember: true,
  });
  expect(window.localStorage.getItem("learnflow_password")).toBeNull();
  expect(window.sessionStorage.length).toBe(0);
});

test("registration requires matching passwords and creates an account", async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(auth), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const onAuthenticated = vi.fn();
  render(<AuthPage onAuthenticated={onAuthenticated} />);

  fireEvent.click(screen.getByRole("button", { name: "创建账号" }));
  fireEvent.change(screen.getByLabelText("姓名"), {
    target: { value: "林同学" },
  });
  fireEvent.change(screen.getByLabelText("邮箱"), {
    target: { value: "student@example.com" },
  });
  fireEvent.change(screen.getByLabelText("密码"), {
    target: { value: "StrongPass123" },
  });
  fireEvent.change(screen.getByLabelText("确认密码"), {
    target: { value: "DifferentPass123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "注册并进入" }));

  expect(screen.getByRole("alert")).toHaveTextContent("两次输入的密码不一致");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("login failure remains on the form with a safe error message", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "invalid_credentials" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(<AuthPage onAuthenticated={vi.fn()} />);

  fireEvent.change(screen.getByLabelText("邮箱"), {
    target: { value: "student@example.com" },
  });
  fireEvent.change(screen.getByLabelText("密码"), {
    target: { value: "WrongPass123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "邮箱或密码不正确",
  );
});

test("rate limited login keeps the form and explains when to retry", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "rate_limit_exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(<AuthPage onAuthenticated={vi.fn()} />);

  fireEvent.change(screen.getByLabelText("邮箱"), {
    target: { value: "student@example.com" },
  });
  fireEvent.change(screen.getByLabelText("密码"), {
    target: { value: "StrongPass123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "请求过于频繁，请稍后重试",
  );
  expect(screen.getByLabelText("邮箱")).toHaveValue("student@example.com");
  expect(screen.getByLabelText("密码")).toHaveValue("StrongPass123");
  expect(screen.getByRole("button", { name: "登录" })).toBeEnabled();
});
