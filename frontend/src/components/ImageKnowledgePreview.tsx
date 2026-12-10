import { useEffect, useState } from "react";

import { knowledgeApi } from "../api";

type PreviewTask = { run: () => Promise<void>; signal: AbortSignal };
export type ImagePreviewQueue = (run: () => Promise<void>, signal: AbortSignal) => void;

// Keep each source's read and optional translation in one of three shared slots.
export function createImagePreviewQueue(): ImagePreviewQueue {
  const pending: PreviewTask[] = [];
  let active = 0;
  const startNext = () => {
    while (active < 3 && pending.length) {
      const task = pending.shift()!;
      if (task.signal.aborted) continue;
      active += 1;
      void task.run().finally(() => {
        active -= 1;
        startNext();
      });
    }
  };
  return (run, signal) => {
    pending.push({ run, signal });
    startNext();
  };
}

interface Props {
  assetId: string;
  queue: ImagePreviewQueue;
}

export default function ImageKnowledgePreview({ assetId, queue }: Props) {
  const [state, setState] = useState<{
    phase: "loading" | "translating" | "ready" | "failed";
    text: string;
  }>({ phase: "loading", text: "" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ phase: "loading", text: "" });
    queue(async () => {
      try {
        let asset = await knowledgeApi.getAsset(assetId, controller.signal);
        if (controller.signal.aborted) return;
        if (asset.needsTranslation && !asset.chineseContent?.trim()) {
          setState({ phase: "translating", text: "" });
          asset = await knowledgeApi.translateAsset(assetId, controller.signal);
          if (controller.signal.aborted) return;
          if (!asset.chineseContent?.trim()) throw new Error("translation_unavailable");
        }
        const body = asset.chineseContent?.trim()
          || (!asset.needsTranslation ? asset.readableContent?.trim() : "") || "";
        const normalized = body.replace(/\s+/g, " ").trim();
        setState({ phase: "ready", text: normalized.length > 260 ? `${normalized.slice(0, 260)}…` : normalized });
      } catch {
        if (!controller.signal.aborted) setState({ phase: "failed", text: "" });
      }
    }, controller.signal);
    return () => controller.abort();
  }, [assetId, queue, attempt]);

  const message = state.phase === "loading" ? "正在读取中文概览…"
    : state.phase === "translating" ? "正在翻译为中文…"
      : state.phase === "failed" ? "中文概览暂不可用，请重新翻译。"
        : state.text || "暂未提取到可靠文字，可查看原图。";

  return (
    <>
      <small className="folder-knowledge-preview-kind">图片资料概览</small>
      <p className="folder-knowledge-excerpt"
        role={state.phase === "failed" ? "alert" : state.phase === "ready" ? undefined : "status"}>
        {message}
      </p>
      {state.phase === "failed" ? (
        <button className="secondary-button folder-knowledge-retry" type="button" onClick={() => setAttempt((value) => value + 1)}>
          重新翻译
        </button>
      ) : null}
    </>
  );
}
