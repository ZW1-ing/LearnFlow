import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { knowledgeApi } from "../src/api";
import CourseDetailPage from "../src/pages/CourseDetailPage";
import PathPage from "../src/pages/PathPage";
import StudioPage from "../src/pages/StudioPage";
import TutorPage from "../src/pages/TutorPage";
import AssessmentPage from "../src/pages/AssessmentPage";
import WorkspaceBar from "../src/components/WorkspaceBar";
import type {
  Course,
  Learner,
  LearningPath,
  LearningResource,
  RunSnapshot,
} from "../src/types";
import { createDefaultWorkspace, type WorkspaceState } from "../src/workspace";

const learner: Learner = {
  id: "personal-learner",
  name: "测试同学",
  course_id: "ai-intro",
  persona_id: null,
  profile: { dimensions: {}, mastery: {} },
};
const course: Course = {
  id: "personal-folder",
  title: "数据结构",
  description: "树、图与算法",
  color: "#e25d3f",
  assetCount: 1,
  knowledgeCount: 2,
  updatedAt: "2026-11-26T00:00:00Z",
};
const otherCourse: Course = { ...course, id: "other-folder", title: "课程二" };
const documentResource: LearningResource = {
  id: "document-1",
  type: "document",
  title: "神经网络讲解",
  knowledge_point: "神经网络",
  content: { markdown: "来自个人笔记的内容" },
  metadata: {},
  status: "verified",
};
const initialWorkspace: WorkspaceState = {
  ...createDefaultWorkspace(),
  sourceCourseId: course.id,
  activeTopic: "神经网络",
  latestRunId: "run-1",
  latestRunStatus: "running",
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(knowledgeApi, "search").mockResolvedValue([]);
});

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function snapshot(patch: Partial<RunSnapshot> = {}): RunSnapshot {
  return {
    id: "run-1",
    learner_id: learner.id,
    source_course_id: course.id,
    topic: "神经网络",
    status: "running",
    progress: 10,
    events: [
      {
        sequence: 1,
        run_id: "run-1",
        agent: "orchestrator",
        phase: "run",
        status: "running",
        summary: "已恢复运行记录",
        data: {},
        created_at: "2026-11-26T00:00:00Z",
      },
    ],
    resources: [],
    ...patch,
  };
}

function StudioHarness({
  initial = initialWorkspace,
  folders = [course, otherCourse],
  onCapture,
  onNavigate = () => undefined,
}: {
  initial?: WorkspaceState;
  folders?: Course[];
  onCapture?: (courseId?: string) => void;
  onNavigate?: (target: import("../src/workspace").WorkspaceTarget | "courses") => void;
}) {
  const [workspace, setWorkspace] = useState(initial);
  const update = useCallback((patch: Partial<WorkspaceState>) => {
    setWorkspace((value) => ({ ...value, ...patch }));
  }, []);
  return (
    <>
      <WorkspaceBar
        learner={learner}
        workspace={workspace}
        active="studio"
        onNavigate={onNavigate}
      />
      <StudioPage
        learner={learner}
        workspace={workspace}
        onNeedLearner={() => undefined}
        onWorkspaceChange={update}
        onNavigate={onNavigate}
        onCapture={onCapture}
        courses={folders}
      />
    </>
  );
}

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("an empty folder does not pretend to start and offers capture or an explicit usable source", async () => {
  const empty = { ...course, id: "empty-folder", title: "测试", assetCount: 0, knowledgeCount: 0 };
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const onCapture = vi.fn();
  const view = render(<StudioHarness folders={[empty, otherCourse]} onCapture={onCapture} initial={{
    ...initialWorkspace, sourceCourseId: empty.id, latestRunId: null, latestRunStatus: "idle",
  }} />);

  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("尚未启动");
  expect(screen.queryByText("等待智能体启动")).not.toBeInTheDocument();
  expect(view.container.querySelector(".run-dot")).toBeNull();
  expect(view.container.querySelector(".spin")).toBeNull();
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeDisabled();
  const capture = screen.getByRole("button", { name: "添加资料" });
  fireEvent.click(capture);
  expect(onCapture).toHaveBeenCalledExactlyOnceWith(empty.id, capture);
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "使用《课程二》" }));
  expect(screen.getByLabelText("知识来源")).toHaveValue(otherCourse.id);
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeEnabled();
  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("尚未启动");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a folder with saved assets and no text is not described as having no materials", () => {
  const imageOnly = { ...course, assetCount: 3, knowledgeCount: 0 };
  const onCapture = vi.fn();
  render(<StudioHarness folders={[imageOnly]} onCapture={onCapture} initial={{
    ...initialWorkspace, latestRunId: null, latestRunStatus: "idle",
  }} />);

  expect(screen.getByText(/已有 3 份资料/)).toHaveTextContent("还没有可用的文字知识");
  expect(screen.queryByText(/还没有资料，无法生成/)).not.toBeInTheDocument();
  const capture = screen.getByRole("button", { name: "补充文字资料" });
  fireEvent.click(capture);
  expect(onCapture).toHaveBeenCalledExactlyOnceWith(course.id, capture);
});

test("a missing source folder offers navigation instead of a startup indicator", () => {
  const onNavigate = vi.fn();
  render(<StudioHarness folders={[]} onNavigate={onNavigate} initial={{
    ...initialWorkspace, sourceCourseId: null, latestRunId: null, latestRunStatus: "idle",
  }} />);

  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("尚未启动");
  fireEvent.click(screen.getByRole("button", { name: "创建知识文件夹" }));
  expect(onNavigate).toHaveBeenCalledExactlyOnceWith("courses");
});

test("the studio lets a learner clear the folder topic and focuses the actual topic field", () => {
  render(<StudioHarness initial={{
    ...initialWorkspace, activeTopic: "", latestRunId: null, latestRunStatus: "idle",
  }} />);

  fireEvent.change(screen.getByLabelText("学习主题"), { target: { value: "" } });
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "填写学习主题" }));
  expect(screen.getByLabelText("学习主题")).toHaveFocus();
});

test("startup only appears during a real request and a rejected creation stops it", async () => {
  let rejectCreation: (error: Error) => void = () => undefined;
  const fetchMock = vi.fn(() => new Promise<Response>((_resolve, reject) => { rejectCreation = reject; }));
  vi.stubGlobal("fetch", fetchMock);
  const view = render(<StudioHarness initial={{
    ...initialWorkspace, latestRunId: null, latestRunStatus: "idle",
  }} />);

  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("尚未启动");
  fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));
  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("正在提交生成任务");
  expect(screen.getByRole("progressbar", { name: "学习资源生成进度" })).toHaveAttribute("aria-valuenow", "0");
  expect(view.container.querySelector(".run-dot")).not.toBeNull();
  expect(fetchMock).toHaveBeenCalledOnce();
  await act(async () => rejectCreation(new Error("启动请求失败，请重试")));
  expect(await screen.findByRole("alert")).toHaveTextContent("启动请求失败，请重试");
  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("任务未启动成功");
  expect(view.container.querySelector(".run-dot")).toBeNull();
  expect(view.container.querySelector(".spin")).toBeNull();
  expect(screen.getByRole("button", { name: "重试生成六类资源" })).toBeEnabled();
});

test("a finished historical run without events is not presented as unstarted", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(snapshot({
    status: "completed", events: [], resources: [],
  }))));
  render(<StudioHarness initial={{ ...initialWorkspace, latestRunStatus: "completed" }} />);

  await waitFor(() => expect(screen.getByRole("button", { name: "生成六类资源" })).toBeEnabled());
  expect(screen.getByLabelText("生成任务状态")).toHaveTextContent("任务已结束");
  expect(screen.queryByText("尚未启动生成任务")).not.toBeInTheDocument();
});

test("a running studio restore stays active and follows the stream to a partial result", async () => {
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let finished = false;
  const failedQuiz: LearningResource = {
    ...documentResource,
    id: "quiz-1",
    type: "quiz",
    title: "测验暂不可用",
    content: { message: "需要配置可用模型后重新生成" },
    status: "failed",
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/stream")) {
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { stream = controller; },
      }));
    }
    return response(finished
      ? snapshot({ status: "partial", resources: [documentResource, failedQuiz] })
      : snapshot());
  }));
  render(<StudioHarness />);

  await screen.findByText("已恢复运行记录");
  expect(screen.getByLabelText("知识来源")).toBeDisabled();
  expect(screen.getByLabelText("学习主题")).toBeDisabled();
  expect(screen.getByRole("button", { name: "智能体协作中" })).toBeDisabled();
  await waitFor(() => expect(stream).toBeDefined());

  await act(async () => {
    finished = true;
    stream!.close();
  });

  expect(await screen.findByText("神经网络讲解")).toBeInTheDocument();
  expect(screen.getByText("学习资源 1/6 · 部分完成")).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "学习资源生成进度" })).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByLabelText("学习主题")).toBeEnabled();
});

test("leaving the studio aborts its restored stream and ignores late updates", async () => {
  let streamSignal: AbortSignal | undefined;
  const patches = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/stream")) {
      streamSignal = init?.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        streamSignal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }
    return response(snapshot());
  }));
  const view = render(
    <StudioPage
      learner={learner}
      workspace={initialWorkspace}
      onNeedLearner={() => undefined}
      onWorkspaceChange={patches}
      onNavigate={() => undefined}
      courses={[course]}
    />,
  );
  await screen.findByText("已恢复运行记录");
  await waitFor(() => expect(streamSignal).toBeDefined());
  patches.mockClear();

  view.unmount();
  await act(async () => undefined);

  expect(streamSignal!.aborted).toBe(true);
  expect(patches).not.toHaveBeenCalled();
});

test.each(["before returning", "after returning"])(
  "an accepted creation is retained when its response arrives %s",
  async (settleAt) => {
    let finishCreation!: (value: Response) => void;
    let creationSignal: AbortSignal | undefined;
    let creations = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith(`/learners/${learner.id}/runs`)) {
        creations += 1;
        creationSignal = init?.signal as AbortSignal | undefined;
        return new Promise<Response>((resolve, reject) => {
          finishCreation = resolve;
          creationSignal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")));
        });
      }
      return response(snapshot({ status: "completed", resources: [documentResource] }));
    }));
    function Harness() {
      const [visible, setVisible] = useState(true);
      const [workspace, setWorkspace] = useState<WorkspaceState>({
        ...initialWorkspace, latestRunId: null, latestRunStatus: "idle",
      });
      const update = useCallback((patch: Partial<WorkspaceState>) =>
        setWorkspace((value) => ({ ...value, ...patch })), []);
      return <>
        <button onClick={() => setVisible((value) => !value)}>
          {visible ? "离开生成页面" : "返回生成页面"}
        </button>
        {visible ? <StudioPage learner={learner} workspace={workspace} courses={[course]}
          onNeedLearner={() => undefined} onWorkspaceChange={update} onNavigate={() => undefined} /> : null}
      </>;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));
    await waitFor(() => expect(creations).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "离开生成页面" }));
    if (settleAt === "before returning") {
      await act(async () => {
        finishCreation(response(snapshot({ status: "queued" }), 202));
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "返回生成页面" }));
    if (settleAt === "after returning") {
      expect(screen.getByRole("button", { name: "智能体协作中" })).toBeDisabled();
      await act(async () => {
        finishCreation(response(snapshot({ status: "queued" }), 202));
      });
    }

    expect(await screen.findByText("神经网络讲解")).toBeInTheDocument();
    expect(creationSignal?.aborted).not.toBe(true);
    expect(creations).toBe(1);
  },
);

test("an abandoned account's accepted creation does not update the new learner", async () => {
  let finishCreation!: (value: Response) => void;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith(`/learners/${learner.id}/runs`)) {
      return new Promise<Response>((resolve) => { finishCreation = resolve; });
    }
    return response(snapshot({ status: "completed", resources: [documentResource] }));
  }));
  function Harness() {
    const [visible, setVisible] = useState(true);
    const [currentLearner, setCurrentLearner] = useState(learner);
    const [workspace, setWorkspace] = useState<WorkspaceState>({
      ...initialWorkspace, latestRunId: null, latestRunStatus: "idle",
    });
    const update = useCallback((patch: Partial<WorkspaceState>) =>
      setWorkspace((value) => ({ ...value, ...patch })), []);
    return <>
      <button onClick={() => {
        setVisible(false);
        setCurrentLearner({ ...learner, id: "other-account-learner" });
        setWorkspace({
          ...initialWorkspace, activeTopic: "账号乙主题",
          latestRunId: null, latestRunStatus: "idle",
        });
      }}>切换账号</button>
      <output aria-label="当前生成运行">{workspace.latestRunId ?? "尚未生成"}</output>
      {visible ? <StudioPage learner={currentLearner} workspace={workspace} courses={[course]}
        onNeedLearner={() => undefined} onWorkspaceChange={update} onNavigate={() => undefined} /> : null}
    </>;
  }
  const view = render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));
  await waitFor(() => expect(finishCreation).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "切换账号" }));
  await act(async () => {
    finishCreation(response(snapshot({ status: "queued" }), 202));
  });

  expect(screen.getByLabelText("当前生成运行")).toHaveTextContent("尚未生成");
  view.unmount();
  render(<StudioHarness initial={{
    ...initialWorkspace, latestRunId: null, latestRunStatus: "queued",
  }} />);
  expect(await screen.findByText("神经网络讲解")).toBeInTheDocument();
});

test("a retained older creation cannot replace an authoritative newer run", async () => {
  let finishCreation!: (value: Response) => void;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith(`/learners/${learner.id}/runs`)) {
      return new Promise<Response>((resolve) => { finishCreation = resolve; });
    }
    return response(snapshot({
      id: "newer-run", status: "completed",
      resources: [{ ...documentResource, id: "newer-document", title: "服务器上的较新资源" }],
    }));
  }));
  function Harness() {
    const [revision, setRevision] = useState(0);
    const [workspace, setWorkspace] = useState<WorkspaceState>({
      ...initialWorkspace, latestRunId: null, latestRunStatus: "idle",
    });
    const update = useCallback((patch: Partial<WorkspaceState>) =>
      setWorkspace((value) => ({ ...value, ...patch })), []);
    return <>
      <button onClick={() => {
        setWorkspace({ ...initialWorkspace, latestRunId: "newer-run", latestRunStatus: "completed" });
        setRevision((value) => value + 1);
      }}>恢复服务器最新运行</button>
      <output aria-label="当前生成运行">{workspace.latestRunId ?? "尚未生成"}</output>
      <StudioPage key={revision} learner={learner} workspace={workspace} courses={[course]}
        onNeedLearner={() => undefined} onWorkspaceChange={update} onNavigate={() => undefined} />
    </>;
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));
  await waitFor(() => expect(finishCreation).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "恢复服务器最新运行" }));
  await screen.findByText("服务器上的较新资源");
  await act(async () => {
    finishCreation(response(snapshot({ status: "queued" }), 202));
  });

  expect(screen.getByLabelText("当前生成运行")).toHaveTextContent("newer-run");
});

test("run recovery does not require a still-available source folder", async () => {
  let restored = false;
  vi.stubGlobal("fetch", vi.fn(async () => restored
    ? response(snapshot({ status: "completed", resources: [documentResource] }))
    : response({ detail: "temporary_unavailable" }, 503)));
  const view = render(<StudioHarness folders={[]} />);
  const controls = within(view.container.querySelector(".studio-controls") as HTMLElement);
  const recover = await controls.findByRole("button", { name: "恢复生成进度" });
  restored = true;
  fireEvent.click(recover);

  expect(await screen.findByText("神经网络讲解")).toBeInTheDocument();
});

test("a failed restored run explains the server failure before retrying", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(snapshot({
    status: "failed", error: "模型服务暂不可用，请稍后重试。",
  }))));
  render(<StudioHarness />);

  expect(await screen.findByRole("alert")).toHaveTextContent("模型服务暂不可用，请稍后重试。");
  expect(screen.getByRole("button", { name: "重试生成六类资源" })).toBeEnabled();
});

test("a partial run keeps completed resources usable and explains missing resource types", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(snapshot({
    status: "partial", resources: [documentResource],
  }))));
  render(<StudioHarness />);

  expect(await screen.findByText(/本次暂缺：/)).toHaveTextContent("练习题目");
  expect(screen.getByText("神经网络讲解")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下载" })).toBeEnabled();
});

test("a legacy run remains viewable and downloadable without binding it to a folder", async () => {
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:legacy-resource"),
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith("/download")
      ? new Response("historical content", {
          status: 200, headers: { "Content-Type": "text/markdown" },
        })
      : response(snapshot({
          source_course_id: null, status: "completed", resources: [documentResource],
        }))));
  render(<StudioHarness initial={{
    ...initialWorkspace, sourceCourseId: null, latestRunStatus: "completed",
  }} />);

  expect(await screen.findByText("神经网络讲解")).toBeInTheDocument();
  expect(screen.getByLabelText("知识来源")).toHaveValue("");
  expect(screen.getByRole("option", { name: "历史资源（未绑定文件夹）" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "下载" }));
  expect(await screen.findByRole("status")).toHaveTextContent("已开始下载");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("explicitly selecting a new folder leaves the unbound legacy run", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(snapshot({
    source_course_id: null, status: "completed", resources: [documentResource],
  }))));
  render(<StudioHarness initial={{
    ...initialWorkspace, sourceCourseId: null, latestRunStatus: "completed",
  }} />);
  await screen.findByText("神经网络讲解");
  fireEvent.change(screen.getByLabelText("知识来源"), { target: { value: otherCourse.id } });

  expect(screen.getByLabelText("知识来源")).toHaveValue(otherCourse.id);
  expect(screen.queryByText("神经网络讲解")).not.toBeInTheDocument();
  expect(screen.getByText("学习资源 尚未生成")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeEnabled();
});

test("studio restores the selected personal source and clears the old run when its topic changes", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(
    snapshot({ source_course_id: otherCourse.id, status: "completed", resources: [documentResource] }),
  )));
  render(<StudioHarness initial={{
    ...initialWorkspace,
    sourceCourseId: otherCourse.id,
    latestRunStatus: "completed",
    resourceCount: 1,
  }} />);

  expect(screen.getByLabelText("知识来源")).toHaveValue(otherCourse.id);
  await screen.findByText("神经网络讲解");
  fireEvent.change(screen.getByLabelText("学习主题"), { target: { value: "广度优先搜索" } });

  expect(screen.getByLabelText("学习主题")).toHaveValue("广度优先搜索");
  expect(screen.queryByText("神经网络讲解")).not.toBeInTheDocument();
  expect(screen.getByText("资源还没有生成")).toBeInTheDocument();
  expect(screen.getByText("学习资源 尚未生成")).toBeInTheDocument();
});

test("an unrelated restored run is never displayed as the selected topic", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(
    snapshot({ topic: "错误主题", status: "completed", resources: [documentResource] }),
  )));
  render(<StudioHarness />);

  expect(await screen.findByRole("alert")).toHaveTextContent(/重新生成/);
  expect(screen.queryByText("神经网络讲解")).not.toBeInTheDocument();
  expect(screen.getByText("学习资源 尚未生成")).toBeInTheDocument();
});

const path: LearningPath = {
  id: "path-1",
  learner_id: learner.id,
  title: "数据结构学习计划",
  adjustment_note: "基于个人资料",
  nodes: [{
    id: "personal-bfs",
    title: "学习广度优先搜索",
    topic: "广度优先搜索",
    status: "current",
    dependency: null,
    recommendation: "结合队列笔记练习",
    resource_types: ["document"],
  }],
};

test("a path node opens its own topic without restoring the previous topic's run", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/paths")) {
      const context = JSON.parse(String(init?.body ?? "{}"));
      return context.courseId === course.id && context.topic === "神经网络"
        ? response(path)
        : response({ detail: "wrong_personal_context" }, 422);
    }
    return response(snapshot({ status: "completed", resources: [documentResource] }));
  }));
  function Harness() {
    const [workspace, setWorkspace] = useState<WorkspaceState>({ ...initialWorkspace, latestRunStatus: "completed" });
    const [page, setPage] = useState("path");
    const update = useCallback((patch: Partial<WorkspaceState>) =>
      setWorkspace((value) => ({ ...value, ...patch })), []);
    return page === "path"
      ? <PathPage learner={learner} onNeedLearner={() => undefined} workspace={workspace}
          onWorkspaceChange={update} onNavigate={setPage} />
      : <StudioPage learner={learner} onNeedLearner={() => undefined} workspace={workspace}
          onWorkspaceChange={update} onNavigate={setPage} courses={[course]} />;
  }
  render(<Harness />);

  fireEvent.click(await screen.findByRole("button", { name: "查看匹配资源" }));

  expect(screen.getByLabelText("学习主题")).toHaveValue("广度优先搜索");
  expect(screen.getByText("资源还没有生成")).toBeInTheDocument();
  expect(screen.queryByText("神经网络讲解")).not.toBeInTheDocument();
});

test("personal path completion keeps the course and topic on the server request", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/personal-bfs")) {
      const context = JSON.parse(String(init?.body ?? "{}"));
      return context.courseId === course.id && context.topic === "神经网络" && context.completed
        ? response({ ...path, nodes: [{ ...path.nodes[0], status: "completed" }] })
        : response({ detail: "wrong_personal_context" }, 422);
    }
    return response(path);
  }));
  render(<PathPage learner={learner} onNeedLearner={() => undefined} workspace={initialWorkspace}
    onWorkspaceChange={() => undefined} onNavigate={() => undefined} />);

  fireEvent.click(await screen.findByRole("button", { name: "标记为完成" }));

  await waitFor(() => expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100"));
});

test("personal tutoring uses the selected folder and topic instead of the sample course", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const context = JSON.parse(String(init?.body ?? "{}"));
    return context.courseId === course.id && context.topic === "神经网络"
      ? response({ text: "队列笔记中记载了先进先出。", sources: [], refused: false, refusal_reason: null })
      : response({ detail: "wrong_personal_context" }, 422);
  }));
  render(<TutorPage learner={learner} onNeedLearner={() => undefined} workspace={initialWorkspace}
    courses={[course]} onNavigate={() => undefined} />);
  fireEvent.change(screen.getByPlaceholderText("向课程知识库提问"), { target: { value: "队列有什么特点？" } });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));

  expect(await screen.findByText("队列笔记中记载了先进先出。")).toBeInTheDocument();
  expect(screen.getByText(/回答来自《数据结构》/)).toBeInTheDocument();
  expect(screen.queryByText(/回答来自《人工智能导论》/)).not.toBeInTheDocument();
});

test("a personal assessment without a run offers quiz generation instead of sample questions", async () => {
  const fetchMock = vi.fn().mockResolvedValue(response({ questions: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const navigate = vi.fn();
  render(<AssessmentPage learner={learner} onNeedLearner={() => undefined}
    workspace={{ ...initialWorkspace, latestRunId: null }} onNavigate={navigate}
    onProfileUpdated={() => undefined} onAssessmentComplete={() => undefined} />);

  fireEvent.click(await screen.findByRole("button", { name: "生成学习测验" }));

  expect(navigate).toHaveBeenCalledWith("studio");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "提交并更新画像" })).not.toBeInTheDocument();
});

test("personal assessment retrieves and grades the quiz from the same generation run", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/assessments/questions")) {
      return url.searchParams.get("learnerId") === learner.id && url.searchParams.get("runId") === "run-1"
        ? response({ questions: [{
            id: "personal-q", stem: "BFS 使用什么？", options: ["队列", "栈"],
            knowledge_point: "广度优先搜索", explanation: "",
          }] })
        : response({ detail: "wrong_quiz_context" }, 422);
    }
    const body = JSON.parse(String(init?.body ?? "{}"));
    return body.runId === "run-1" && body.answers["personal-q"] === 0
      ? response({ score: 100, correct_count: 1, total: 1, mastery: { 广度优先搜索: 1 },
          updated_profile: learner.profile, recommendation: "个人测验已完成" })
      : response({ detail: "wrong_quiz_context" }, 422);
  }));
  render(<AssessmentPage learner={learner} onNeedLearner={() => undefined} workspace={initialWorkspace}
    onNavigate={() => undefined} onProfileUpdated={() => undefined} onAssessmentComplete={() => undefined} />);

  fireEvent.click(await screen.findByRole("button", { name: "A队列" }));
  fireEvent.click(screen.getByRole("button", { name: "提交并更新画像" }));

  expect(await screen.findByText("个人测验已完成")).toBeInTheDocument();
  expect(screen.getByText("100")).toBeInTheDocument();
});

test("an unavailable personal quiz offers regeneration", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ detail: "assessment_quiz_unavailable" }, 409)));
  render(<AssessmentPage learner={learner} onNeedLearner={() => undefined} workspace={initialWorkspace}
    onNavigate={() => undefined} onProfileUpdated={() => undefined} onAssessmentComplete={() => undefined} />);

  expect(await screen.findByRole("button", { name: "生成学习测验" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "提交并更新画像" })).not.toBeInTheDocument();
});

test("deleting the final asset refreshes both local content and parent folder metadata", async () => {
  let removed = false;
  const asset = {
    id: "asset-1", courseId: course.id, courseTitle: course.title, kind: "note",
    title: "队列笔记", status: "ready", summary: "先进先出", tags: [], knowledgeCount: 2,
  };
  vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      removed = true;
      return new Response(null, { status: 204 });
    }
    return response({ items: removed ? [] : String(_input).includes("/assets") ? [asset] : [] });
  }));
  vi.spyOn(window, "confirm").mockReturnValue(true);
  function Harness() {
    const [folder, setFolder] = useState(course);
    return <CourseDetailPage course={folder} onBack={() => undefined} onCapture={() => undefined}
      onOpenAsset={() => undefined} onAssetsChanged={() => setFolder({ ...course, assetCount: 0, knowledgeCount: 0 })} />;
  }
  render(<Harness />);
  fireEvent.click(await screen.findByRole("button", { name: "删除资料 队列笔记" }));

  await screen.findByText("这个文件夹还没有资料");
  expect(screen.getByText("0 份资料")).toBeInTheDocument();
  expect(screen.getByText("0 个知识片段")).toBeInTheDocument();
});

test("workspace context names the selected personal folder", () => {
  render(<WorkspaceBar learner={learner} workspace={initialWorkspace} active="studio"
    courseTitle={course.title} onNavigate={() => undefined} />);

  expect(screen.getByText("数据结构 · 神经网络")).toBeInTheDocument();
  expect(screen.queryByText(/人工智能导论/)).not.toBeInTheDocument();
});
