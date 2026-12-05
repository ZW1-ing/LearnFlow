import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import LearningConnectorDialog from "../src/components/LearningConnectorDialog";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

function renderConnector(onImported = vi.fn()) {
  function Harness() {
    const [open, setOpen] = useState(false);
    return <>
      <button onClick={() => setOpen(true)}>打开学习通导入</button>
      <LearningConnectorDialog open={open} courses={[]} onClose={() => setOpen(false)} onImported={onImported} />
      <button>下一项</button>
    </>;
  }
  render(<Harness />);
  const opener = screen.getByRole("button", { name: "打开学习通导入" });
  opener.focus();
  fireEvent.click(opener);
  return { opener, onImported };
}

afterEach(() => vi.unstubAllGlobals());

test("keyboard focus enters the modal, skips its hidden ZIP picker, and returns on Escape", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ enabled: false, connection: null })));
  const { opener } = renderConnector();
  const close = screen.getByRole("button", { name: "关闭学习通导入" });
  const selectZip = await screen.findByRole("button", { name: "选择 ZIP 资料包" });
  expect(close).toHaveFocus();
  expect(screen.getByLabelText("选择 ZIP 资料包")).toHaveAttribute("tabindex", "-1");
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(selectZip).toHaveFocus();
  fireEvent.keyDown(selectZip, { key: "Tab" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});

test.each(["close", "return"])("can %s from QR immediately while QR cancellation and polling are still pending", async (operation) => {
  const poll = deferred();
  const cancel = deferred();
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/status")) return json({ enabled: true, connection: null });
    if (url.endsWith("/chaoxing/login")) return json({
      id: "ticket-1", status: "pending", expiresAt: new Date(Date.now() + 60_000).toISOString(), revision: 0,
    }, 201);
    if (url.endsWith("/login/ticket-1")) return init?.method === "DELETE" ? cancel.promise : poll.promise;
    return json({ detail: "not_found" }, 404);
  }));
  const { opener } = renderConnector();
  fireEvent.click(await screen.findByRole("button", { name: "生成学习通二维码" }));
  await screen.findByRole("img", { name: "学习通扫码登录二维码" });
  await waitFor(() => expect(calls.some((call) => call.startsWith("GET ") && call.endsWith("/login/ticket-1"))).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: operation === "close" ? "关闭学习通导入" : "取消扫码，返回" }));
  expect(calls.filter((call) => call.startsWith("DELETE ") && call.endsWith("/login/ticket-1"))).toHaveLength(1);
  if (operation === "close") {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  } else {
    expect(screen.getByRole("button", { name: "导入 ZIP 资料包" })).toBeEnabled();
    expect(screen.queryByRole("img", { name: "学习通扫码登录二维码" })).not.toBeInTheDocument();
  }
  await act(async () => {
    poll.resolve(json({ status: "connected", remoteNickname: "已离开的扫码会话" }));
    cancel.resolve(new Response(null, { status: 204 }));
  });
  expect(calls.some((call) => call.endsWith("/chaoxing/previews"))).toBe(false);
});

test("locks mapping while submitting, then closes an active import without cancelling or applying its late poll", async () => {
  const create = deferred();
  const poll = deferred();
  const apiCalls: string[] = [];
  const course = {
    id: "zip-course", title: "复习课", teacher: "",
    documents: [{ id: "notes", name: "笔记.md", extension: ".md", sizeBytes: 20, supported: true, excludedReason: null }],
    videoLinks: [],
  };
  const job = { id: "job-1", previewId: "zip-preview", status: "queued", progress: 0, totalItems: 1, completedItems: 0, failedItems: 0, skippedItems: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    apiCalls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/status")) return json({ enabled: false, connection: null });
    if (url.endsWith("/zip/previews")) return json({ id: "zip-preview", courses: [course], totalDocuments: 1, totalVideoLinks: 0, totalBytes: 20 });
    if (url.endsWith("/learning/imports")) return create.promise;
    if (url.endsWith("/learning/imports/job-1")) return poll.promise;
    return json({ detail: "not_found" }, 404);
  }));
  const { opener, onImported } = renderConnector();
  await screen.findByRole("button", { name: "选择 ZIP 资料包" });
  fireEvent.change(screen.getByLabelText("选择 ZIP 资料包"), { target: { files: [new File(["PK"], "笔记.zip")] } });
  fireEvent.click(await screen.findByRole("checkbox", { name: "选择课程 复习课" }));
  fireEvent.click(screen.getByRole("button", { name: "下一步：设置文件夹" }));
  fireEvent.click(screen.getByRole("button", { name: "确认导入" }));
  expect(screen.getByRole("button", { name: "上一步" })).toBeDisabled();
  await act(async () => create.resolve(json(job, 201)));
  await waitFor(() => expect(apiCalls.some((call) => call.endsWith("/learning/imports/job-1"))).toBe(true));
  expect(screen.getByRole("button", { name: "取消同步" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "关闭窗口" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
  expect(apiCalls.some((call) => call.endsWith("/cancel"))).toBe(false);
  fireEvent.click(opener);
  await screen.findByRole("button", { name: "选择 ZIP 资料包" });
  await act(async () => poll.resolve(json({ job: { ...job, status: "completed", completedItems: 1, progress: 100 }, items: [] })));
  expect(onImported).not.toHaveBeenCalled();
  expect(screen.queryByText("导入完成", { exact: true })).not.toBeInTheDocument();
});
