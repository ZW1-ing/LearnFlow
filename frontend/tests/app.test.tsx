import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import App from "../src/App";
import { createDefaultWorkspace, saveWorkspace, workspaceStorageKey } from "../src/workspace";
import type {
  AuthContext,
  Course,
  KnowledgeAsset,
  KnowledgeOverview,
  Learner,
} from "../src/types";

const course: Course = {
  id: "course-1",
  title: "数据结构",
  description: "树、图与算法",
  color: "#e25d3f",
  assetCount: 1,
  knowledgeCount: 2,
  updatedAt: "2026-11-21T08:00:00Z",
};

const asset: KnowledgeAsset = {
  id: "asset-1",
  courseId: course.id,
  courseTitle: course.title,
  kind: "note",
  title: "BFS 队列",
  originalName: null,
  mimeType: null,
  status: "ready",
  summary: "广度优先搜索使用队列。",
  content: "广度优先搜索使用队列。",
  tags: ["图论"],
  knowledgeCount: 1,
  error: null,
  createdAt: "2026-11-21T08:00:00Z",
  updatedAt: "2026-11-21T08:00:00Z",
};

const overview: KnowledgeOverview = {
  courseCount: 1,
  assetCount: 1,
  knowledgeCount: 2,
  pendingCount: 0,
  recentAssets: [asset],
  courses: [course],
  topTags: ["图论"],
};

const personalLearner: Learner = {
  id: "learner-1",
  name: "我的学习空间",
  course_id: "ai-intro",
  persona_id: null,
  profile: { dimensions: {}, mastery: {} },
};

const authContext: AuthContext = {
  user: { id: "user-1", name: "林同学", email: "student@example.com" },
  workspace: {
    id: "workspace-1",
    name: "林同学的知识空间",
    role: "owner",
  },
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installApi(
  nextOverview: KnowledgeOverview = overview,
  nextCourses: Course[] = [course],
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return response(authContext);
      if (url.endsWith("/health")) return response({ status: "ok", model_mode: "mock" });
      if (url.endsWith("/learners/current")) {
        return response({ learner: null, latestRun: null });
      }
      if (url.endsWith("/auth/logout") && init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      if (url.includes("/knowledge/overview")) return response(nextOverview);
      if (url.endsWith("/courses") && (!init?.method || init.method === "GET")) {
        return response({ items: nextCourses });
      }
      if (url.includes(`/courses/${course.id}/assets`)) {
        return response({ items: [asset] });
      }
      if (
        url.includes("/knowledge/search") &&
        url.includes(`courseId=${course.id}`)
      ) {
        return response({
          items: [
            {
              id: "chunk-1",
              assetId: asset.id,
              assetTitle: asset.title,
              courseId: course.id,
              courseTitle: course.title,
              title: "广度优先搜索",
              excerpt: "广度优先搜索使用队列。",
              tags: ["图论"],
            },
          ],
        });
      }
      if (url.endsWith("/learners") && init?.method === "POST") {
        return response(personalLearner, 201);
      }
      return response({ detail: `unexpected_request: ${url}` }, 404);
    }),
  );
}

afterEach(() => {
  window.localStorage.clear();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("app opens on the personal knowledge workspace", async () => {
  installApi();
  render(<App />);

  expect(await screen.findByText("个人知识工作台")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "知识文件夹" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "知识库" })).toBeInTheDocument();
  expect(
    screen.queryByText("选择一位演示学生"),
  ).not.toBeInTheDocument();
});

test("online service with an unconfigured model is not labeled offline", async () => {
  installApi();
  render(<App />);

  expect(await screen.findByText("在线 · 基础模式")).toBeInTheDocument();
  expect(screen.queryByText("离线模式")).not.toBeInTheDocument();
});

test("anonymous visitor is required to sign in", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      response({ detail: "authentication_required" }, 401),
    ),
  );
  render(<App />);

  expect(await screen.findByText("登录你的知识空间")).toBeInTheDocument();
  expect(screen.getByLabelText("邮箱")).toBeInTheDocument();
  expect(screen.getByLabelText("密码")).toBeInTheDocument();
  expect(screen.queryByText("个人知识工作台")).not.toBeInTheDocument();
});

test("authenticated user can sign out", async () => {
  installApi();
  render(<App />);

  fireEvent.click(
    await screen.findByRole("button", { name: "退出登录" }),
  );

  expect(await screen.findByText("登录你的知识空间")).toBeInTheDocument();
});

test("dashboard can open a course without selecting a demo student", async () => {
  installApi();
  render(<App />);

  fireEvent.click(
    await screen.findByRole("button", { name: /数据结构.*份资料/ }),
  );

  expect(await screen.findByText("文件夹资料")).toBeInTheDocument();
  expect(screen.getByText("BFS 队列")).toBeInTheDocument();
  expect(screen.queryByText("先选择一位演示学生")).not.toBeInTheDocument();
});

test("global capture button opens the personal knowledge composer", async () => {
  installApi();
  render(<App />);

  fireEvent.click(
    await screen.findByRole("button", { name: "打开添加知识" }),
  );

  expect(screen.getByRole("dialog", { name: "添加知识" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "快速笔记" })).toBeInTheDocument();
});

test("capture opened before folders load can save a draft once the destination arrives", async () => {
  installApi();
  const fallbackFetch = fetch;
  let finishCourses!: (result: Response) => void;
  const pendingCourses = new Promise<Response>((resolve) => { finishCourses = resolve; });
  const nextAsset = { ...asset, id: "saved-draft", chunks: [], fileAvailable: false };
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/courses") && !init?.method) return pendingCourses;
    if (url.endsWith(`/courses/${course.id}/notes`)) return Promise.resolve(response(nextAsset, 201));
    return fallbackFetch(input, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "打开添加知识" }));
  fireEvent.click(screen.getByRole("tab", { name: "快速笔记" }));
  fireEvent.change(screen.getByLabelText("资料标题"), { target: { value: asset.title } });
  fireEvent.change(screen.getByLabelText("资料内容"), { target: { value: asset.content } });
  const save = screen.getByRole("button", { name: "保存笔记" });
  expect(save).toBeDisabled();
  await act(async () => { finishCourses(response({ items: [course] })); });

  expect(screen.getByRole("combobox")).toHaveValue(course.id);
  expect(screen.getByLabelText("资料内容")).toHaveValue(asset.content);
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(await screen.findByRole("status")).toHaveTextContent("已入库");
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/notes"))).toHaveLength(1);
});

test("the capture dialog can open folder creation when there are no folders", async () => {
  installApi({ ...overview, courseCount: 0, assetCount: 0, knowledgeCount: 0, recentAssets: [], courses: [], topTags: [] }, []);
  render(<App />);
  await screen.findByRole("button", { name: "创建第一个文件夹" });
  fireEvent.click(screen.getByRole("button", { name: "打开添加知识" }));
  fireEvent.click(screen.getByRole("button", { name: "新建知识文件夹" }));
  expect(screen.queryByRole("dialog", { name: "添加知识" })).not.toBeInTheDocument();
  expect(await screen.findByText("创建知识文件夹")).toBeVisible();
});

test("using the main folder navigation from a folder detail returns to the directory", async () => {
  installApi();
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /数据结构.*份资料/ }));
  await screen.findByText("文件夹资料");
  fireEvent.click(screen.getByRole("button", { name: "知识文件夹" }));
  expect(await screen.findByRole("button", { name: "打开文件夹" })).toBeVisible();
});

test("viewing a just-saved asset ignores a late response from the previous asset", async () => {
  installApi();
  const fallbackFetch = fetch;
  let resolvePrevious: (response: Response) => void = () => undefined;
  const previousRequest = new Promise<Response>((resolve) => { resolvePrevious = resolve; });
  const nextAsset = { ...asset, id: "new-note", title: "新保存的笔记", chunks: [], fileAvailable: false };
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith(`/assets/${asset.id}`)) return previousRequest;
    if (url.endsWith(`/courses/${course.id}/notes`)) return Promise.resolve(response(nextAsset, 201));
    if (url.endsWith("/assets/new-note")) return Promise.resolve(response(nextAsset));
    return fallbackFetch(input, init);
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /BFS 队列/ }));
  expect(screen.getByRole("button", { name: "返回上一页" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "打开添加知识" }));
  fireEvent.click(screen.getByRole("tab", { name: "快速笔记" }));
  fireEvent.change(screen.getByLabelText("资料标题"), { target: { value: nextAsset.title } });
  fireEvent.change(screen.getByLabelText("资料内容"), { target: { value: nextAsset.content } });
  fireEvent.click(screen.getByRole("button", { name: "保存笔记" }));
  fireEvent.click(await screen.findByRole("button", { name: "查看资料" }));
  expect(await screen.findByRole("heading", { name: nextAsset.title })).toBeInTheDocument();

  await act(async () => {
    resolvePrevious(response({ ...asset, chunks: [], fileAvailable: false }));
    await previousRequest;
  });
  expect(screen.getByRole("heading", { name: nextAsset.title })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: asset.title })).not.toBeInTheDocument();
});

test("profile page can create a personal learner", async () => {
  installApi();
  render(<App />);

  fireEvent.click(
    await screen.findByRole("button", { name: "学习画像" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "建立我的学习画像" }),
  );

  await waitFor(() => {
    expect(screen.getByText("让系统先认识你")).toBeInTheDocument();
  });
});

test("starting knowledge generation keeps the user in the studio with an empty profile", async () => {
  installApi();
  render(<App />);

  fireEvent.click(
    await screen.findByRole("button", { name: "智能生成" }),
  );

  fireEvent.click(await screen.findByRole("button", { name: "使用知识库开始" }));

  expect(await screen.findByLabelText("知识来源")).toHaveValue(course.id);
  expect(screen.queryByText("让系统先认识你")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "学习画像" })).toHaveTextContent("可选");
});

test("empty dashboard create action opens the course form directly", async () => {
  installApi(
    {
      courseCount: 0,
      assetCount: 0,
      knowledgeCount: 0,
      pendingCount: 0,
      recentAssets: [],
      courses: [],
      topTags: [],
    },
    [],
  );
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: "创建第一个文件夹" }));

  expect(await screen.findByText("创建知识文件夹")).toBeInTheDocument();
  expect(
    screen.getByPlaceholderText("例如：数据结构、考研英语、课堂重点"),
  ).toBeInTheDocument();
});

test("a previous account's delayed response cannot replace the active account", async () => {
  let resolveOldOverview!: (value: Response) => void;
  const oldOverview = new Promise<Response>((resolve) => {
    resolveOldOverview = resolve;
  });
  const secondAuth: AuthContext = {
    user: { id: "user-2", name: "账号乙", email: "second@example.com" },
    workspace: { id: "workspace-2", name: "乙的空间", role: "owner" },
  };
  const secondCourse = { ...course, id: "course-2", title: "乙的私有文件夹" };
  let signedInAsSecond = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/auth/me")) return response(authContext);
    if (url.endsWith("/health")) return response({ status: "ok", model_mode: "mock" });
    if (url.endsWith("/learners/current")) return response({ learner: null, latestRun: null });
    if (url.endsWith("/auth/logout")) return new Response(null, { status: 204 });
    if (url.endsWith("/auth/login")) {
      signedInAsSecond = true;
      return response(secondAuth);
    }
    if (url.endsWith("/knowledge/overview")) {
      return signedInAsSecond
        ? response({ ...overview, recentAssets: [], courses: [secondCourse] })
        : oldOverview;
    }
    if (url.endsWith("/courses") && (!init?.method || init.method === "GET")) {
      return response({ items: signedInAsSecond ? [secondCourse] : [course] });
    }
    return response({ detail: "not_found" }, 404);
  }));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
  await screen.findByText("登录你的知识空间");
  fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: secondAuth.user.email } });
  fireEvent.change(screen.getByLabelText("密码"), { target: { value: "SecondAccountPass123!" } });
  fireEvent.click(screen.getByRole("button", { name: "登录" }));
  await screen.findByRole("button", { name: /乙的私有文件夹/ });
  await act(async () => {
    resolveOldOverview(response(overview));
    await oldOverview;
  });
  expect(screen.getByRole("button", { name: /乙的私有文件夹/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /数据结构.*份资料/ })).not.toBeInTheDocument();
});

test("logging in restores the server profile without creating another learner", async () => {
  installApi();
  const fetchMock = vi.mocked(fetch);
  const original = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/learners/current")) {
      return response({ learner: personalLearner, latestRun: null });
    }
    return original(input, init);
  });
  render(<App />);
  await screen.findByText("个人知识工作台");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/learners/current"), expect.anything(),
  ));
  fireEvent.click(screen.getByRole("button", { name: "学习画像" }));
  expect(await screen.findByText("让系统先认识你")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "建立我的学习画像" })).not.toBeInTheDocument();
  expect(fetchMock.mock.calls.some(([input, init]) =>
    String(input).endsWith("/learners") && init?.method === "POST",
  )).toBe(false);
});

test("a dashboard tag opens an actual filtered knowledge search", async () => {
  installApi();
  const fetchMock = vi.mocked(fetch);
  const original = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).includes("/knowledge/search")) {
      return response({ items: [{ id: "tag-hit", assetId: asset.id, assetTitle: asset.title,
        courseId: course.id, courseTitle: course.title, title: "队列知识点",
        excerpt: "广度优先搜索使用队列。", tags: ["图论"] }] });
    }
    return original(input, init);
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "图论" }));
  expect(await screen.findByText("队列知识点")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "图论" })).toHaveAttribute("aria-pressed", "true");
});

test("returning from a source keeps the user's search and matching results", async () => {
  installApi();
  const fetchMock = vi.mocked(fetch);
  const original = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/knowledge/search")) {
      return response({ items: [{ id: "queue-hit", assetId: asset.id, assetTitle: asset.title,
        courseId: course.id, courseTitle: course.title, title: "队列知识点",
        excerpt: "广度优先搜索使用队列。", tags: ["图论"] }] });
    }
    if (url.endsWith(`/assets/${asset.id}`)) {
      return response({ ...asset, chunks: [], fileAvailable: false });
    }
    return original(input, init);
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "知识库" }));
  fireEvent.change(screen.getByRole("textbox", { name: "搜索知识库" }), {
    target: { value: "队列" },
  });
  fireEvent.click(screen.getByRole("button", { name: "搜索" }));
  await screen.findByText("队列知识点");
  fireEvent.click(screen.getByRole("button", { name: "打开来源" }));
  await screen.findByRole("heading", { name: asset.title });
  fireEvent.click(screen.getByRole("button", { name: /返回/ }));

  expect(screen.getByRole("textbox", { name: "搜索知识库" })).toHaveValue("队列");
  expect(screen.getByText("队列知识点")).toBeVisible();
});

test.each([
  { latestRun: null, runStatus: "idle" as const },
  { latestRun: {
    id: "older-run", learner_id: personalLearner.id, source_course_id: "older-course",
    topic: "旧主题", status: "completed", progress: 100,
  }, runStatus: "idle" as const },
  { latestRun: null, runStatus: "queued" as const },
])("refresh preserves a newly selected context before generation (%j)", async ({ latestRun, runStatus }) => {
  installApi();
  saveWorkspace({
    ...createDefaultWorkspace(),
    sourceCourseId: course.id,
    activeTopic: "广度优先搜索",
    latestRunStatus: runStatus,
  }, workspaceStorageKey(authContext.user.id));
  const fetchMock = vi.mocked(fetch);
  const original = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/learners/current")) {
      return response({ learner: personalLearner, latestRun });
    }
    if (String(input).endsWith("/runs/older-run")) {
      return response({ ...latestRun, resources: [], events: [] });
    }
    return original(input, init);
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "智能生成" }));
  expect(await screen.findByLabelText("学习主题")).toHaveValue("广度优先搜索");
  expect(screen.getByLabelText("知识来源")).toHaveValue(course.id);
});

test("learning navigation shows recovery progress and a retry after failure", async () => {
  installApi();
  let rejectRecovery!: (reason: Error) => void;
  const recovery = new Promise<Response>((_, reject) => { rejectRecovery = reject; });
  const fetchMock = vi.mocked(fetch);
  const original = fetchMock.getMockImplementation()!;
  let attempts = 0;
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input).endsWith("/learners/current")) {
      attempts += 1;
      return attempts === 1 ? recovery : response({ learner: personalLearner, latestRun: null });
    }
    return original(input, init);
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "智能辅导" }));
  expect(screen.getByRole("status")).toHaveTextContent("正在恢复学习状态");
  expect(screen.queryByRole("button", { name: "建立我的学习画像" })).not.toBeInTheDocument();
  await act(async () => { rejectRecovery(new Error("暂时无法连接")); });
  fireEvent.click(await screen.findByRole("button", { name: "重新恢复学习状态" }));
  fireEvent.click(screen.getByRole("button", { name: "学习画像" }));
  await screen.findByText("让系统先认识你");
  expect(attempts).toBe(2);
});
