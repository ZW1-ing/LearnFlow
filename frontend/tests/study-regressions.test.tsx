import { act, fireEvent, render, screen } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { knowledgeApi } from "../src/api";
import ResourcePanel from "../src/components/ResourcePanel";
import ProfilePage from "../src/pages/ProfilePage";
import StudioPage from "../src/pages/StudioPage";
import TutorPage from "../src/pages/TutorPage";
import type { Course, Learner, LearningResource } from "../src/types";
import { createDefaultWorkspace, type WorkspaceState } from "../src/workspace";

const learner: Learner = {
  id: "study-learner",
  name: "学习同学",
  course_id: "ai-intro",
  persona_id: null,
  profile: {
    dimensions: {
      当前薄弱点: {
        value: "数据结构",
        confidence: 0.9,
        evidence: "我想补习数据结构",
        updated_at: "2026-12-05T00:00:00Z",
      },
    },
    mastery: {},
  },
};

const course: Course = {
  id: "personal-folder",
  title: "算法笔记",
  description: "",
  color: "#406787",
  updatedAt: "2026-12-05T00:00:00Z",
  assetCount: 1,
  knowledgeCount: 3,
};

const folders = [course];
const ignore = () => undefined;

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deferredResponse() {
  let resolve!: (value: Response) => void;
  const request = new Promise<Response>((finish) => { resolve = finish; });
  vi.stubGlobal("fetch", vi.fn(() => request));
  return resolve;
}

beforeEach(() => { vi.spyOn(knowledgeApi, "search").mockResolvedValue([]); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test("a learner can clear and replace the suggested Studio topic", () => {
  function Harness() {
    const [workspace, setWorkspace] = useState<WorkspaceState>(createDefaultWorkspace);
    const update = useCallback((patch: Partial<WorkspaceState>) => {
      setWorkspace((current) => ({ ...current, ...patch }));
    }, []);
    return <StudioPage learner={learner} onNeedLearner={ignore} workspace={workspace}
      onWorkspaceChange={update} onNavigate={ignore} courses={folders} />;
  }

  render(<Harness />);
  const input = screen.getByRole("combobox", { name: "学习主题" });
  expect(input).toHaveValue("算法笔记");

  fireEvent.change(input, { target: { value: "" } });
  expect(input).toHaveValue("");
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeDisabled();

  fireEvent.change(input, { target: { value: "快速排序" } });
  expect(input).toHaveValue("快速排序");
  expect(screen.getByRole("button", { name: "生成六类资源" })).toBeEnabled();
});

function renderTutor() {
  render(<TutorPage learner={learner} onNeedLearner={ignore}
    workspace={{ ...createDefaultWorkspace(), sourceCourseId: course.id }}
    onNavigate={ignore} courses={folders} />);
  return screen.getByPlaceholderText("向课程知识库提问");
}

test("confirming a Chinese IME candidate does not send a tutor question", async () => {
  const fetchQuestions = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const { question } = JSON.parse(String(init?.body));
    return json({ text: `已收到：${question}`, sources: [], refused: false, refusal_reason: null });
  });
  vi.stubGlobal("fetch", fetchQuestions);
  const input = renderTutor();
  fireEvent.change(input, { target: { value: "shuj" } });

  await act(async () => {
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  });

  expect(input).toHaveValue("shuj");
  expect(fetchQuestions).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "什么是数据结构？" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(await screen.findByText("已收到：什么是数据结构？")).toBeInTheDocument();
});

test.each(["辅导", "画像"] as const)("a failed %s request keeps the newer draft", async (page) => {
  const finish = deferredResponse();
  let input: HTMLElement;
  let submit: HTMLElement;
  if (page === "辅导") {
    input = renderTutor();
    submit = screen.getByRole("button", { name: "提问" });
  } else {
    render(<ProfilePage learner={learner} onProfileUpdated={ignore}
      onNeedLearner={ignore} onNavigate={ignore} />);
    input = screen.getByPlaceholderText("直接输入你的课程、目标、基础、薄弱点和学习偏好");
    submit = screen.getByRole("button", { name: "发送" });
  }

  fireEvent.change(input, { target: { value: "正在发送的消息" } });
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  fireEvent.change(input, { target: { value: "还在编辑的新消息" } });

  await act(async () => finish(json({ detail: "暂时无法连接" }, 503)));
  expect(input).toHaveValue("还在编辑的新消息");
  expect(submit).toBeEnabled();
});

test("a download error belongs to the resource that was downloaded", async () => {
  const finish = deferredResponse();
  const document: LearningResource = {
    id: "document-1",
    type: "document",
    title: "链表基础",
    knowledge_point: "链表",
    metadata: {},
    content: { markdown: "链表正文" },
    status: "verified",
  };
  const mindMap: LearningResource = {
    ...document,
    id: "mindmap-1",
    type: "mindmap",
    title: "链表导图",
    content: { root: { label: "链表", children: [] } },
  };
  render(<ResourcePanel resources={[document, mindMap]} />);

  fireEvent.click(screen.getByRole("button", { name: "下载" }));
  fireEvent.click(screen.getByRole("tab", { name: "知识导图" }));
  await act(async () => finish(json({ detail: "暂时无法下载" }, 503)));

  expect(screen.getByRole("heading", { name: "链表导图" })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下载" })).toBeEnabled();

  fireEvent.click(screen.getByRole("tab", { name: "讲解文档" }));
  expect(screen.getByRole("alert")).toHaveTextContent("下载失败");
});
