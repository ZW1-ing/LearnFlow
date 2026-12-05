import {
  AlertCircle,
  Check,
  Download,
  LoaderCircle,
  Play,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { api } from "../api";
import type { LearningResource } from "../types";
import MindMap from "./MindMap";
import { AnimationView, CodelabView, QuizView, SlidesView } from "./ResourceViews";

interface Props {
  resources: LearningResource[];
  incomplete?: boolean;
}

type DownloadStatus = "loading" | "success" | "error";

const typeLabels: Record<string, string> = {
  document: "讲解文档",
  mindmap: "知识导图",
  quiz: "练习题目",
  codelab: "代码实验",
  slides: "演示课件",
  animation: "动画微课",
};

const order = ["document", "mindmap", "quiz", "codelab", "slides", "animation"];
const provenanceLabels: Record<string, string> = {
  model: "AI 生成",
  extractive: "资料摘录整理",
  offline: "离线示例",
  template: "示例模板",
};
const downloadExtensions: Record<string, string> = {
  document: "md",
  mindmap: "json",
  quiz: "json",
  codelab: "py",
  slides: "html",
  animation: "html",
};

interface ResourceSource {
  assetId: string;
  assetTitle: string;
  courseTitle: string;
  title: string;
  excerpt: string;
}

function QuizPanel({ resource }: { resource: LearningResource }) {
  const questions = (resource.content.questions ?? []) as Array<{
    id: string;
    stem: string;
    options: string[];
    answer: number;
    explanation: string;
  }>;
  return <QuizView questions={questions} />;
}

function SlidesPanel({ resource }: { resource: LearningResource }) {
  const slides = (resource.content.slides ?? []) as Array<{
    title: string;
    kicker: string;
    body: string;
  }>;
  return <SlidesView slides={slides} />;
}

export default function ResourcePanel({ resources, incomplete = false }: Props) {
  const availableTypes = useMemo(
    () => order.filter((type) => resources.some((resource) => resource.type === type)),
    [resources],
  );
  const [activeType, setActiveType] = useState(availableTypes[0] ?? "document");
  const [downloads, setDownloads] = useState(() => new Map<string, DownloadStatus>());
  const inFlightDownloads = useRef(new Set<string>());
  const selectedType = availableTypes.includes(activeType)
    ? activeType
    : availableTypes[0] ?? "document";
  const resource =
    resources.find((item) => item.type === selectedType) ?? resources[0] ?? null;
  const downloadStatus = resource?.id ? downloads.get(resource.id) : undefined;
  const sources =
    (resource?.metadata.sources as ResourceSource[] | undefined) ?? [];
  const missingTypes = order.filter((type) => !availableTypes.includes(type));
  const verified = resource?.status === "verified";
  const provenance = provenanceLabels[String(resource?.metadata.generated_by)] ?? "来源未标注";

  const downloadResource = async (item: LearningResource) => {
    const id = item.id;
    if (!id || item.status !== "verified" || inFlightDownloads.current.has(id)) return;
    const setStatus = (status: DownloadStatus) => setDownloads((current) => new Map(current).set(id, status));
    inFlightDownloads.current.add(id);
    setStatus("loading");
    try {
      const response = await fetch(api.resourceDownloadUrl(id), {
        credentials: "include",
      });
      if (!response.ok) throw new Error(`download_failed_${response.status}`);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `${item.title}.${downloadExtensions[item.type] ?? "bin"}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      setStatus("success");
    } catch {
      setStatus("error");
    } finally {
      inFlightDownloads.current.delete(id);
    }
  };

  if (!resources.length) {
    return (
      <div className="resource-empty">
        <Play size={22} />
        <div>
          <strong>资源还没有生成</strong>
          <p>选择知识点并启动多智能体编排。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="resource-panel">
      {incomplete && missingTypes.length ? (
        <div className="resource-unavailable" role="status">
          <AlertCircle size={18} />
          <p>
            本次暂缺：{missingTypes.map((type) => typeLabels[type]).join("、")}。
            已完成的资源可以正常查看和下载。请查看协作时间线，补充资料或配置可用的 AI 服务后重试。
          </p>
        </div>
      ) : null}
      <div className="resource-tabs" role="tablist" aria-label="学习资源类型">
        {availableTypes.map((type) => (
          <button
            role="tab"
            aria-selected={type === selectedType}
            key={type}
            onClick={() => setActiveType(type)}
          >
            {typeLabels[type]}
          </button>
        ))}
      </div>

      {resource ? (
        <article className="resource-body">
          <div className="resource-heading">
            <div>
              <span className="resource-provenance">{provenance}</span>
              <h3>{resource.title}</h3>
            </div>
            <div className="resource-actions">
              {verified ? <span className="verified">
                <ShieldCheck size={15} />
                格式与引用已检查
              </span> : null}
              {resource.id && verified ? (
                <button
                  className="resource-action-button"
                  disabled={downloadStatus === "loading"}
                  onClick={() => downloadResource(resource)}
                >
                  {downloadStatus === "loading" ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : (
                    <Download size={15} />
                  )}
                  下载
                </button>
              ) : null}
            </div>
          </div>

          {downloadStatus === "success" ? (
            <p className="resource-download-feedback" role="status">
              <Check size={15} />
              已开始下载
            </p>
          ) : null}
          {downloadStatus === "error" ? (
            <p className="resource-download-error" role="alert">
              <AlertCircle size={15} />
              下载失败，请确认后端服务正常后重试。
            </p>
          ) : null}

          {!verified ? (
            <div className="resource-unavailable" role="alert">
              <AlertCircle size={18} />
              <p>{String(resource.content.message ?? "这份资源尚未完成，请查看协作时间线后重试。")}</p>
            </div>
          ) : null}

          {verified && sources.length ? (
            <section className="resource-citations" aria-label="知识来源">
              <strong>知识来源</strong>
              <div>
                {sources.map((source) => (
                  <span key={`${source.assetId}-${source.title}`}>
                    {source.courseTitle} · {source.assetTitle}
                  </span>
                ))}
              </div>
            </section>
          ) : null}

          {verified && resource.type === "document" ? (
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {String(resource.content.markdown ?? "")}
              </ReactMarkdown>
            </div>
          ) : null}

          {verified && resource.type === "mindmap" ? (
            <MindMap
              root={
                resource.content.root as {
                  id?: string;
                  label: string;
                  children?: Array<{ id?: string; label: string }>;
                }
              }
            />
          ) : null}

          {verified && resource.type === "quiz" ? <QuizPanel resource={resource} /> : null}

          {verified && resource.type === "codelab" ? (
            <CodelabView
              task={String(resource.content.task ?? "")}
              starter={String(resource.content.starter ?? "")}
              solution={String(resource.content.solution ?? "")}
              expectedOutput={String(resource.content.expected_output ?? "")}
              explanation={String(resource.content.explanation ?? "")}
              language={String(resource.content.language ?? "python")}
            />
          ) : null}

          {verified && resource.type === "slides" ? <SlidesPanel resource={resource} /> : null}

          {verified && resource.type === "animation" ? (
            <AnimationView
              html={String(resource.content.html ?? "")}
              title={resource.title}
            />
          ) : null}
        </article>
      ) : null}
    </div>
  );
}
