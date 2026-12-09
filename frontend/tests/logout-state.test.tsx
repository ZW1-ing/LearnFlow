import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import App from "../src/App";
import { api, setApiAccount } from "../src/api";
import type { AuthContext, Learner } from "../src/types";

const account: AuthContext = {
  user: { id: "logout-user", name: "退出测试同学", email: "logout@example.test" },
  workspace: { id: "logout-workspace", name: "退出测试的私人空间", role: "owner" },
};
const learner: Learner = {
  id: "logout-learner", name: "私有画像", course_id: "ai-intro", persona_id: null,
  profile: { dimensions: {}, mastery: {} },
};
const signalKey = "learnflow:logout";
const identityCacheKeys = [
  "learnflow_learner", "learnflow_learner:logout-user", "learnflow_learner:older-user",
];
const localHistoryKeys = [
  "learnflow_workspace", "learnflow_workspace:logout-user", "learnflow_workspace:older-user",
  "learnflow_profile_chat", "learnflow_profile_chat:logout-learner",
  "learnflow_tutor", "learnflow_tutor:logout-learner:run", "learnflow_assessment", "learnflow_assessment:logout-learner:run",
];
const preferences = { "learnflow.theme": "dark", "learnflow.dashboard.motion": "paused", "another-app": "keep", "learnflow_learnerish": "keep", "learnflow_tutor_extra": "keep" };
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function installApi(override?: (path: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const result = override?.(path, init);
    if (result !== undefined) return result;
    if (path.endsWith("/auth/me") || path.endsWith("/auth/login")) return response(account);
    if (path.endsWith("/auth/logout")) return new Response(null, { status: 204 });
    if (path.endsWith("/health")) return response({ status: "ok", model_mode: "mock" });
    if (path.endsWith("/learners/current")) return response({ learner, latestRun: null });
    if (path.endsWith("/knowledge/overview")) return response({ courseCount: 0, assetCount: 0, knowledgeCount: 0, pendingCount: 0, recentAssets: [], courses: [], topTags: [] });
    if (path.endsWith("/courses")) return response({ items: [] });
    return response({ detail: "authentication_required" }, 401);
  }));
}
async function openApp() {
  render(<App />);
  await screen.findByRole("button", { name: `${account.user.name} 我的学习画像` });
  await waitFor(() => expect(localStorage.getItem(`learnflow_learner:${account.user.id}`)).toContain(learner.id));
  await waitFor(() => expect(localStorage.getItem(`learnflow_workspace:${account.user.id}`)).toContain("activeTopic"));
}
function seedCaches() {
  identityCacheKeys.forEach((key) => localStorage.setItem(key, "private data"));
  localHistoryKeys.forEach((key) => localStorage.setItem(key, "local learning history"));
  Object.entries(preferences).forEach(([key, value]) => localStorage.setItem(key, value));
}
function expectIdentityClearedAndHistoryKept() {
  identityCacheKeys.forEach((key) => expect(localStorage.getItem(key), key).toBeNull());
  localHistoryKeys.forEach((key) => expect(localStorage.getItem(key), key).toBe("local learning history"));
  Object.entries(preferences).forEach(([key, value]) => expect(localStorage.getItem(key), key).toBe(value));
}
function externalLogout(startedAt = Date.now()) {
  const signal = JSON.stringify({ id: `external-${startedAt}`, startedAt });
  localStorage.setItem(signalKey, signal);
  window.dispatchEvent(new StorageEvent("storage", { key: signalKey, newValue: signal }));
  return signal;
}
async function loginAgain() {
  fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: account.user.email } });
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: "SyntheticPassword123!" } });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));
  await screen.findByRole("button", { name: "退出登录" });
}
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); localStorage.clear(); setApiAccount(null);
  window.history.replaceState(null, "", window.location.pathname); vi.unstubAllGlobals();
});

test("clicking logout immediately hides personal UI while the server request is pending", async () => {
  const pending = deferred<Response>();
  installApi((path) => path.endsWith("/auth/logout") ? pending.promise : undefined);
  await openApp();
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  expect(screen.queryByText(account.user.name)).not.toBeInTheDocument();
  expect(screen.queryByText(account.workspace.name)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "打开添加知识" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("正在退出登录");
  expect(screen.queryByText("登录你的知识空间")).not.toBeInTheDocument();
  await act(async () => { pending.resolve(new Response(null, { status: 204 })); });
  expect(await screen.findByText("登录你的知识空间")).toBeInTheDocument();
});

test("successful logout removes identity caches and user UI while retaining local history and preferences", async () => {
  installApi(); await openApp(); seedCaches();
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByText("登录你的知识空间");
  expect(screen.queryByText(account.user.name)).not.toBeInTheDocument(); expectIdentityClearedAndHistoryKept();
  expect(JSON.parse(localStorage.getItem(signalKey)!)).toMatchObject({ startedAt: expect.any(Number), id: expect.any(String) });
});

test("another tab's logout clears UI and identity caches while preserving history without rebroadcasting", async () => {
  installApi(); await openApp(); seedCaches();
  let signal = ""; act(() => { signal = externalLogout(); });
  await screen.findByText("登录你的知识空间"); expectIdentityClearedAndHistoryKept();
  expect(localStorage.getItem(signalKey)).toBe(signal);
});

test("initial auth arriving after another tab's logout cannot restore the account", async () => {
  const pending = deferred<Response>();
  installApi((path) => path.endsWith("/auth/me") ? pending.promise : undefined);
  render(<App />); act(() => { externalLogout(); });
  await act(async () => { pending.resolve(response(account)); });
  expect(await screen.findByText("登录你的知识空间")).toBeInTheDocument();
  expect(screen.queryByText(account.user.name)).not.toBeInTheDocument();
});

test("current-session 401 clears identity caches and UI while retaining local history", async () => {
  installApi(); await openApp(); seedCaches();
  await act(async () => { await api.getRun("expired-run").catch(() => undefined); });
  await screen.findByText("登录你的知识空间"); expectIdentityClearedAndHistoryKept();
});

test("blocked storage cannot prevent successful logout from clearing UI", async () => {
  installApi(); await openApp();
  vi.spyOn(localStorage, "removeItem").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("blocked", "SecurityError"); });
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  expect(await screen.findByText("登录你的知识空间")).toBeInTheDocument();
});

test.each(["forbidden", "network"])("failed logout (%s) retains the account and cache with a visible retryable error", async (failure) => {
  let failing = true;
  installApi((path) => path.endsWith("/auth/logout") && failing
    ? failure === "network" ? Promise.reject(new Error("退出服务暂时不可用")) : response({ detail: "退出服务暂时不可用" }, 403)
    : undefined);
  await openApp(); localStorage.setItem("learnflow_profile_chat:logout-learner", "private chat");
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("退出服务暂时不可用");
  expect(screen.getByText(account.user.name)).toBeInTheDocument();
  expect(localStorage.getItem("learnflow_profile_chat:logout-learner")).toBe("private chat");
  expect(localStorage.getItem(signalKey)).toBeNull(); failing = false;
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByText("登录你的知识空间");
});

test("a logout signal started before a new login does not terminate the new session", async () => {
  installApi(); await openApp();
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByText("登录你的知识空间"); await loginAgain();
  act(() => { externalLogout(Date.now() - 10_000); });
  expect(screen.getByText(account.user.name)).toBeInTheDocument();
});

test("delayed learner creation cannot overwrite a later login to the same account", async () => {
  const pending = deferred<Response>(); let currentCalls = 0;
  installApi((path, init) => {
    if (path.endsWith("/learners/current")) {
      currentCalls += 1; return response({ learner: currentCalls === 1 ? null : learner, latestRun: null });
    }
    if (path.endsWith("/learners") && init?.method === "POST") return pending.promise;
    return undefined;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "学习画像" }));
  fireEvent.click(await screen.findByRole("button", { name: "建立我的学习画像" }));
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByText("登录你的知识空间"); await loginAgain();
  await waitFor(() => expect(localStorage.getItem(`learnflow_learner:${account.user.id}`)).toContain(learner.id));
  await act(async () => { pending.resolve(response({ ...learner, id: "obsolete-learner" }, 201)); });
  expect(JSON.parse(localStorage.getItem(`learnflow_learner:${account.user.id}`)!).id).toBe(learner.id);
  expect(screen.getByText("个人知识工作台")).toBeInTheDocument();
});


test("logout returning 401 clears the session and exits the progress page", async () => {
  installApi((path) => path.endsWith("/auth/logout") ? response({ detail: "authentication_required" }, 401) : undefined);
  await openApp(); seedCaches();
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  await screen.findByText("登录你的知识空间"); expectIdentityClearedAndHistoryKept();
  expect(screen.queryByText("正在退出登录")).not.toBeInTheDocument();
});

test("a completed old logout cannot clear a session signed in after another tab logged out", async () => {
  const pending = deferred<Response>();
  installApi((path) => path.endsWith("/auth/logout") ? pending.promise : undefined);
  await openApp();
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  act(() => { externalLogout(); });
  await screen.findByText("登录你的知识空间"); await loginAgain();
  await act(async () => { pending.resolve(new Response(null, { status: 204 })); });
  expect(screen.getByText(account.user.name)).toBeInTheDocument();
});


test("logout still notifies another tab when randomUUID is unavailable on plain HTTP", async () => {
  installApi();
  vi.stubGlobal("crypto", {});
  const first = render(<App />);
  const second = render(<App />);
  const firstTab = within(first.container);
  const secondTab = within(second.container);
  const logout = await firstTab.findByRole("button", { name: "退出登录" });
  await secondTab.findByRole("button", { name: "退出登录" });
  fireEvent.click(logout);
  await firstTab.findByText("登录你的知识空间");
  const signal = localStorage.getItem(signalKey);
  expect(signal).not.toBeNull();
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: signalKey, newValue: signal })); });
  expect(await secondTab.findByText("登录你的知识空间")).toBeInTheDocument();
});


test("profile chat stays hidden after logout and is restored on login to the same account", async () => {
  installApi(); await openApp();
  const message = "这是一条需要保留的本机学习对话";
  const history = JSON.stringify([{ role: "student", text: message }]);
  localStorage.setItem(`learnflow_profile_chat:${learner.id}`, history);
  fireEvent.click(screen.getByRole("button", { name: "学习画像" }));
  expect(await screen.findByText(message)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  await screen.findByText("登录你的知识空间");
  expect(localStorage.getItem(`learnflow_profile_chat:${learner.id}`)).toBe(history);
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  await loginAgain();
  fireEvent.click(screen.getByRole("button", { name: "学习画像" }));
  expect(await screen.findByText(message)).toBeInTheDocument();
});
