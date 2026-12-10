import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { knowledgeApi } from "../src/api";
import PathPage from "../src/pages/PathPage";
import ProfilePage from "../src/pages/ProfilePage";
import StudioPage from "../src/pages/StudioPage";
import type {
  Course,
  Learner,
  LearningPath,
  LearningResource,
  RunSnapshot,
} from "../src/types";
import {
  beginRunContext,
  createDefaultWorkspace,
  loadWorkspace,
  saveWorkspace,
  transitionRunContext,
  type WorkspaceState,
} from "../src/workspace";

const learner: Learner = {
  id: "closure-learner",
  name: "闭环测试同学",
  course_id: "ai-intro",
  persona_id: null,
  profile: { dimensions: {}, mastery: {} },
};

const course: Course = {
  id: "closure-course",
  title: "数据结构",
  description: "课程资料",
  color: "#1f7a5a",
  assetCount: 2,
  knowledgeCount: 3,
  updatedAt: "2026-12-06T00:00:00Z",
};

function resource(id: string, title: string, topic: string): LearningResource {
  return {
    id,
    type: "document",
    title,
    knowledge_point: topic,
    content: { markdown: `来自${topic}的资料` },
    metadata: {},
    status: "verified",
  };
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function snapshot(
  runId: string,
  topic: string,
  resources: LearningResource[],
  learnerId = learner.id,
): RunSnapshot {
  return {
    id: runId,
    learner_id: learnerId,
    source_course_id: course.id,
    topic,
    status: "completed",
    progress: 100,
    events: [],
    resources,
  };
}

function archived(
  runId: string,
  topic: string,
  resourceCount: number,
) {
  return {
    runId,
    sourceCourseId: course.id,
    topic,
    status: "completed" as const,
    resourceCount,
    pathGenerated: true,
    lastAssessmentScore: null,
    lastAssessmentAt: null,
  };
}

beforeEach(() => { vi.spyOn(knowledgeApi, "search").mockResolvedValue([]); });

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("profile chat is restored for the same learner and isolated by learner id", async () => {
  window.localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(response({
      profile: learner.profile,
      assistant_message: "收到。",
      changed_dimensions: [],
    })),
  );
  const first = render(
    <ProfilePage
      learner={learner}
      onProfileUpdated={() => undefined}
      onNeedLearner={() => undefined}
      onNavigate={() => undefined}
    />,
  );

  fireEvent.change(screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好"), {
    target: { value: "我每周学习6小时" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  expect(await screen.findByText(/不需要套固定句式/)).toBeInTheDocument();
  first.unmount();

  const second = render(
    <ProfilePage
      learner={learner}
      onProfileUpdated={() => undefined}
      onNeedLearner={() => undefined}
      onNavigate={() => undefined}
    />,
  );
  expect(screen.getByText("我每周学习6小时")).toBeInTheDocument();
  expect(screen.getByText(/不需要套固定句式/)).toBeInTheDocument();
  expect(window.localStorage.getItem(`learnflow_profile_chat:${learner.id}`)).toContain("我每周学习6小时");

  second.unmount();
  render(
    <ProfilePage
      learner={{ ...learner, id: "another-learner" }}
      onProfileUpdated={() => undefined}
      onNeedLearner={() => undefined}
      onNavigate={() => undefined}
    />,
  );
  expect(screen.queryByText("我每周学习6小时")).not.toBeInTheDocument();
});

test("an empty path offers material capture or a return to generation without fake completion", async () => {
  const emptyPath: LearningPath = {
    id: "empty-path",
    learner_id: learner.id,
    title: "暂无学习路径",
    adjustment_note: "资料不足",
    nodes: [],
  };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(emptyPath)));
  const onWorkspaceChange = vi.fn();
  const onNavigate = vi.fn();
  render(
    <PathPage
      learner={learner}
      onNeedLearner={() => undefined}
      workspace={{
        ...createDefaultWorkspace(),
        sourceCourseId: course.id,
        activeTopic: "队列",
      }}
      onWorkspaceChange={onWorkspaceChange}
      onNavigate={onNavigate}
    />,
  );

  expect(await screen.findByRole("button", { name: "添加资料" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "返回生成" })).toBeInTheDocument();
  expect(screen.queryByText("路径已经生成")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "进入学习评估" })).not.toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "添加资料" }));
  expect(onWorkspaceChange).toHaveBeenCalledWith({
    pendingCaptureCourseId: course.id,
    pathGenerated: false,
  });
  expect(onNavigate).toHaveBeenCalledWith("studio");
});

test("returning from an empty path reopens generation without leaving a capture request", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({
    id: "empty-path",
    learner_id: learner.id,
    title: "暂无学习路径",
    adjustment_note: "资料不足",
    nodes: [],
  })));
  const onWorkspaceChange = vi.fn();
  const onNavigate = vi.fn();
  render(
    <PathPage
      learner={learner}
      onNeedLearner={() => undefined}
      workspace={{
        ...createDefaultWorkspace(),
        sourceCourseId: course.id,
        activeTopic: "队列",
        pendingCaptureCourseId: course.id,
      }}
      onWorkspaceChange={onWorkspaceChange}
      onNavigate={onNavigate}
    />,
  );

  fireEvent.click(await screen.findByRole("button", { name: "返回生成" }));

  expect(onWorkspaceChange).toHaveBeenCalledWith({
    pendingCaptureCourseId: null,
    pathGenerated: false,
  });
  expect(onNavigate).toHaveBeenCalledWith("studio");
});

test("switching between path nodes restores each topic's previous run", async () => {
  const firstTopic = "神经网络";
  const secondTopic = "广度优先搜索";
  const twoNodePath: LearningPath = {
    id: "two-node-path",
    learner_id: learner.id,
    title: "双主题学习计划",
    adjustment_note: "按顺序学习",
    nodes: [
      {
        id: "node-first",
        title: "学习神经网络",
        topic: firstTopic,
        status: "current",
        dependency: null,
        recommendation: "阅读笔记",
        resource_types: ["document"],
      },
      {
        id: "node-second",
        title: "学习广度优先搜索",
        topic: secondTopic,
        status: "pending",
        dependency: null,
        recommendation: "完成练习",
        resource_types: ["document"],
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/paths")) return response(twoNodePath);
      if (url.endsWith("/runs/run-first")) {
        return response(snapshot("run-first", firstTopic, [
          resource("first-resource", "神经网络资料", firstTopic),
        ]));
      }
      if (url.endsWith("/runs/run-second")) {
        return response(snapshot("run-second", secondTopic, [
          resource("second-resource", "广度优先搜索资料", secondTopic),
        ]));
      }
      return response({ detail: "unexpected_request" }, 404);
    }),
  );

  function Harness() {
    const [workspace, setWorkspace] = useState<WorkspaceState>({
      ...createDefaultWorkspace(),
      sourceCourseId: course.id,
      activeTopic: firstTopic,
      latestRunId: "run-first",
      latestRunStatus: "completed",
      resourceCount: 1,
      pathGenerated: true,
      runHistory: [archived("run-second", secondTopic, 1)],
    });
    const [page, setPage] = useState<"path" | "studio">("path");
    const update = useCallback((patch: Partial<WorkspaceState>) => {
      setWorkspace((current) => ({ ...current, ...patch }));
    }, []);
    return page === "path" ? (
      <PathPage
        learner={learner}
        onNeedLearner={() => undefined}
        workspace={workspace}
        onWorkspaceChange={update}
        onNavigate={(target) => setPage(target as "path" | "studio")}
      />
    ) : (
      <StudioPage
        learner={learner}
        onNeedLearner={() => undefined}
        workspace={workspace}
        onWorkspaceChange={update}
        onNavigate={(target) => setPage(target as "path" | "studio")}
        courses={[course]}
      />
    );
  }

  render(<Harness />);
  const pathButtons = await screen.findAllByRole("button", { name: "查看匹配资源" });
  fireEvent.click(pathButtons[1]);
  expect(await screen.findByText("广度优先搜索资料")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "查看学习路径" }));
  const restoredPathButtons = await screen.findAllByRole("button", { name: "查看匹配资源" });
  fireEvent.click(restoredPathButtons[0]);

  expect(await screen.findByText("神经网络资料")).toBeInTheDocument();
});

test("run history survives workspace reload and a new run clears stale same-context history", () => {
  const state: WorkspaceState = {
    ...createDefaultWorkspace(),
    sourceCourseId: course.id,
    activeTopic: "神经网络",
    latestRunId: "run-current",
    latestRunStatus: "completed",
    resourceCount: 2,
    pathGenerated: true,
    runHistory: [archived("run-old", "神经网络", 6)],
    pendingCaptureCourseId: course.id,
  };
  saveWorkspace(state);

  const restored = loadWorkspace();
  expect(restored.runHistory).toEqual(state.runHistory);
  expect(restored.pendingCaptureCourseId).toBe(course.id);

  const switched = transitionRunContext(restored, {
    sourceCourseId: course.id,
    activeTopic: "机器学习",
  });
  expect(switched.latestRunId).toBeNull();
  expect(switched.runHistory).toContainEqual(
    expect.objectContaining({ runId: "run-current", topic: "神经网络" }),
  );

  const fresh = beginRunContext(
    { ...restored, ...switched },
    { sourceCourseId: course.id, activeTopic: "神经网络" },
  );
  expect(fresh.latestRunId).toBeNull();
  expect(fresh.runHistory).not.toContainEqual(
    expect.objectContaining({ runId: "run-old" }),
  );
});

test("a pending creation accepted after switching contexts is archived and restorable", async () => {
  const pendingLearner: Learner = { ...learner, id: "pending-context-learner" };
  const firstTopic = "神经网络";
  const secondTopic = "机器学习";
  let finishCreation!: (value: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/learners/${pendingLearner.id}/runs`)) {
        return new Promise<Response>((resolve) => { finishCreation = resolve; });
      }
      if (url.endsWith("/runs/run-pending")) {
        return response(snapshot(
          "run-pending",
          firstTopic,
          [resource("pending-resource", "旧上下文资料", firstTopic)],
          pendingLearner.id,
        ));
      }
      return response({ detail: "unexpected_request" }, 404);
    }),
  );

  function Harness() {
    const [visible, setVisible] = useState(true);
    const [workspace, setWorkspace] = useState<WorkspaceState>({
      ...createDefaultWorkspace(),
      sourceCourseId: course.id,
      activeTopic: firstTopic,
    });
    const update = useCallback((patch: Partial<WorkspaceState>) => {
      setWorkspace((current) => ({ ...current, ...patch }));
    }, []);
    return (
      <>
        <button onClick={() => {
          setWorkspace((current) => ({ ...current, activeTopic: secondTopic }));
          setVisible(false);
        }}>切换上下文</button>
        <button onClick={() => setVisible(true)}>返回工作台</button>
        <output aria-label="历史运行">
          {(workspace.runHistory ?? []).map((run) => run.runId).join(",") || "无"}
        </output>
        {visible ? (
          <StudioPage
            learner={pendingLearner}
            onNeedLearner={() => undefined}
            workspace={workspace}
            onWorkspaceChange={update}
            onNavigate={() => undefined}
            courses={[course]}
          />
        ) : null}
      </>
    );
  }

  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));
  fireEvent.click(screen.getByRole("button", { name: "切换上下文" }));
  fireEvent.click(screen.getByRole("button", { name: "返回工作台" }));
  await act(async () => {
    finishCreation(response({
      id: "run-pending",
      learner_id: pendingLearner.id,
      source_course_id: course.id,
      topic: firstTopic,
      status: "queued",
      progress: 0,
    }, 202));
  });

  await waitFor(() => expect(screen.getByLabelText("历史运行")).toHaveTextContent("run-pending"));
  fireEvent.click(screen.getByRole("button", { name: "历史生成" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(`恢复《${firstTopic}》`) }));

  expect(await screen.findByText("旧上下文资料")).toBeInTheDocument();
});

test("studio history lists a few source topics and restores a selected archived run", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(response(snapshot(
      "run-history",
      "图论",
      [resource("history-resource", "历史资料", "图论")],
    ))),
  );
  const onWorkspaceChange = vi.fn();
  render(
    <StudioPage
      learner={learner}
      onNeedLearner={() => undefined}
      workspace={{
        ...createDefaultWorkspace(),
        sourceCourseId: course.id,
        activeTopic: "当前主题",
        runHistory: [
          archived("run-history", "图论", 1),
          archived("run-other", "概率论", 2),
        ],
      }}
      onWorkspaceChange={onWorkspaceChange}
      onNavigate={() => undefined}
      courses={[course]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "历史生成" }));
  expect(screen.getByRole("menuitem", { name: /恢复《图论》/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /恢复《概率论》/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("menuitem", { name: /恢复《图论》/ }));

  expect(onWorkspaceChange).toHaveBeenCalledWith(expect.objectContaining({
    activeTopic: "图论",
    latestRunId: "run-history",
    sourceCourseId: course.id,
  }));
});
