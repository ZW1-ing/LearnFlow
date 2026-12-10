import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import StudioPage from "../src/pages/StudioPage";
import type { Course, Learner } from "../src/types";
import { createDefaultWorkspace, type WorkspaceState } from "../src/workspace";

const learner: Learner = {
  id: "knowledge-first-learner",
  name: "资料学习者",
  course_id: "ai-intro",
  persona_id: null,
  profile: { dimensions: {}, mastery: {} },
};
const first: Course = {
  id: "folder-politics", title: "思政体验课", description: "", color: "#1f7a5a",
  assetCount: 2, knowledgeCount: 3, updatedAt: "2026-12-10T00:00:00Z",
};
const second: Course = { ...first, id: "folder-cpp", title: "C++程序设计" };
const folders = [first, second];
const ignore = () => undefined;

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200, headers: { "Content-Type": "application/json" },
  });
}

function Harness({ initial = createDefaultWorkspace(), person = learner }: {
  initial?: WorkspaceState; person?: Learner;
}) {
  const [workspace, setWorkspace] = useState(initial);
  const update = useCallback((patch: Partial<WorkspaceState>) => {
    setWorkspace((current) => ({ ...current, ...patch }));
  }, []);
  return <StudioPage learner={person} onNeedLearner={ignore} workspace={workspace}
    onWorkspaceChange={update} onNavigate={ignore} courses={folders} />;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("an empty profile can generate from the selected knowledge folder", async () => {
  let submitted: { topic: string; courseId: string } | null = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/knowledge/search")) return json({ items: [] });
    if (url.endsWith("/runs") && init?.method === "POST") {
      submitted = JSON.parse(String(init.body));
      return json({ id: "knowledge-first-run", status: "queued" });
    }
    if (url.endsWith("/runs/knowledge-first-run")) return json({
      id: "knowledge-first-run", learner_id: learner.id, source_course_id: first.id,
      topic: first.title, status: "partial", progress: 100, events: [],
      resources: [{
        id: "folder-document", type: "document", title: "思政体验课资料整理",
        knowledge_point: first.title, content: { markdown: "从自己的思政笔记提取的学习内容。" },
        metadata: {}, status: "verified",
      }],
    });
    throw new Error(`Unexpected request ${url}`);
  }));
  render(<Harness />);

  expect(screen.getByLabelText("学习主题")).toHaveValue("思政体验课");
  fireEvent.click(screen.getByRole("button", { name: "生成六类资源" }));

  expect(await screen.findByText("思政体验课资料整理")).toBeInTheDocument();
  expect(submitted).toEqual({ topic: "思政体验课", courseId: "folder-politics" });
});

test("the folder determines the starting topic even when the profile names another subject", () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ items: [] })));
  render(<Harness person={{ ...learner, profile: {
    dimensions: { 当前薄弱点: {
      value: "神经网络", evidence: "神经网络较弱", confidence: 0.88,
      updated_at: "2026-12-10T00:00:00Z",
    } }, mastery: {},
  } }} />);

  expect(screen.getByLabelText("学习主题")).toHaveValue("思政体验课");
});

test("switching knowledge folders resets the old topic and uses actual knowledge suggestions", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const courseId = new URL(String(input), "http://test").searchParams.get("courseId");
    return json({ items: [{ title: courseId === first.id ? "劳动实践" : "类与对象" }] });
  }));
  render(<Harness initial={{ ...createDefaultWorkspace(), sourceCourseId: first.id,
    activeTopic: "劳动实践" }} />);
  fireEvent.change(screen.getByLabelText("知识来源"), { target: { value: second.id } });

  expect(screen.getByLabelText("学习主题")).toHaveValue("C++程序设计");
  await waitFor(() => expect(document.querySelector('datalist option[value="类与对象"]')).not.toBeNull());
  expect(document.querySelector('datalist option[value="神经网络"]')).toBeNull();
  expect(document.querySelector('datalist option[value="劳动实践"]')).toBeNull();
});

test("a delayed response from the old folder cannot replace the new folder suggestions", async () => {
  let resolveFirst!: (value: Response) => void;
  const firstResponse = new Promise<Response>((resolve) => { resolveFirst = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const courseId = new URL(String(input), "http://test").searchParams.get("courseId");
    if (courseId === first.id) return firstResponse;
    return json({ items: [{ title: "类与对象" }] });
  }));
  render(<Harness initial={{ ...createDefaultWorkspace(), sourceCourseId: first.id,
    activeTopic: "劳动实践" }} />);
  fireEvent.change(screen.getByLabelText("知识来源"), { target: { value: second.id } });
  await waitFor(() => expect(document.querySelector('datalist option[value="类与对象"]')).not.toBeNull());

  await act(async () => { resolveFirst(json({ items: [{ title: "旧文件夹知识" }] })); });

  expect(document.querySelector('datalist option[value="类与对象"]')).not.toBeNull();
  expect(document.querySelector('datalist option[value="旧文件夹知识"]')).toBeNull();
});

test("a failed custom topic can be replaced by generating from the entire folder", async () => {
  let submitted: { topic: string; courseId: string } | null = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/knowledge/search")) return json({ items: [] });
    if (url.endsWith("/runs") && init?.method === "POST") {
      submitted = JSON.parse(String(init.body));
      return new Promise<Response>(() => undefined);
    }
    throw new Error(`Unexpected request ${url}`);
  }));
  render(<Harness initial={{ ...createDefaultWorkspace(), sourceCourseId: first.id,
    activeTopic: "神经网络", latestRunStatus: "failed" }} />);

  fireEvent.click(screen.getByRole("button", { name: "按整个文件夹生成" }));

  expect(screen.getByLabelText("学习主题")).toHaveValue("思政体验课");
  expect(submitted).toEqual({ topic: "思政体验课", courseId: "folder-politics" });
});

test("whole-folder generation starts a new context even when an older run needs recovery", async () => {
  const person = { ...learner, id: "recovery-knowledge-learner" };
  let submitted: { topic: string; courseId: string } | null = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/knowledge/search")) return json({ items: [] });
    if (url.endsWith("/runs") && init?.method === "POST") {
      submitted = JSON.parse(String(init.body));
      return new Promise<Response>(() => undefined);
    }
    return new Response(JSON.stringify({ detail: "progress_unavailable" }), {
      status: 503, headers: { "Content-Type": "application/json" },
    });
  }));
  render(<Harness person={person} initial={{ ...createDefaultWorkspace(), sourceCourseId: first.id,
    activeTopic: "神经网络", latestRunId: "older-run", latestRunStatus: "failed" }} />);
  await screen.findByRole("alert");
  const wholeFolder = screen.getByRole("button", { name: "按整个文件夹生成" });
  await waitFor(() => expect(wholeFolder).toBeEnabled());

  fireEvent.click(wholeFolder);

  expect(submitted).toEqual({ topic: "思政体验课", courseId: "folder-politics" });
});
