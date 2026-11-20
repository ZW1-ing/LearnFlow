import { Check, Download, Play, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { api } from "../api";
import type { LearningResource } from "../types";
import MindMap from "./MindMap";

interface Props {
  resources: LearningResource[];
}

const typeLabels: Record<string, string> = {
  document: "讲解文档",
  mindmap: "知识导图",
  quiz: "练习题目",
  codelab: "代码实验",
  slides: "演示课件",
  animation: "动画微课",
};

const order = ["document", "mindmap", "quiz", "codelab", "slides", "animation"];

function QuizView({ resource }: { resource: LearningResource }) {
  const questions = (resource.content.questions ?? []) as Array<{
    id: string;
    stem: string;
    options: string[];
    answer: number;
    explanation: string;
  }>;
  const [selected, setSelected] = useState<Record<string, number>>({});
  return (
    <div className="quiz-list">
      {questions.map((question, index) => (
        <article className="quiz-card" key={question.id}>
          <span className="resource-kicker">QUESTION {String(index + 1).padStart(2, "0")}</span>
          <h4>{question.stem}</h4>
          <div className="quiz-options">
            {question.options.map((option, optionIndex) => {
              const chosen = selected[question.id] === optionIndex;
              const revealed = selected[question.id] !== undefined;
              const correct = optionIndex === question.answer;
              return (
                <button
                  key={option}
                  className={`${chosen ? "chosen" : ""} ${revealed && correct ? "correct" : ""}`}
                  onClick={() =>
                    setSelected((current) => ({ ...current, [question.id]: optionIndex }))
                  }
                >
                  <span>{String.fromCharCode(65 + optionIndex)}</span>
                  {option}
                </button>
              );
            })}
          </div>
          {selected[question.id] !== undefined ? (
            <p className="quiz-explanation">
              {selected[question.id] === question.answer ? <Check size={16} /> : null}
              {question.explanation}
            </p>
          ) : null}
        </article>
      ))}
    </div>
  );
}

function SlidesView({ resource }: { resource: LearningResource }) {
  const slides = (resource.content.slides ?? []) as Array<{
    title: string;
    kicker: string;
    body: string;
  }>;
  return (
    <div className="slide-deck">
      {slides.map((slide, index) => (
        <article className="lesson-slide" key={`${slide.title}-${index}`}>
          <span>{slide.kicker}</span>
          <h4>{slide.title}</h4>
          <p>{slide.body}</p>
          <small>
            {index + 1} / {slides.length}
          </small>
        </article>
      ))}
    </div>
  );
}

export default function ResourcePanel({ resources }: Props) {
  const availableTypes = useMemo(
    () => order.filter((type) => resources.some((resource) => resource.type === type)),
    [resources],
  );
  const [activeType, setActiveType] = useState(availableTypes[0] ?? "document");
  const resource =
    resources.find((item) => item.type === activeType) ?? resources[0] ?? null;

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
      <div className="resource-tabs" role="tablist" aria-label="学习资源类型">
        {availableTypes.map((type) => (
          <button
            role="tab"
            aria-selected={type === activeType}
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
              <span className="resource-kicker">AGENT-CURATED RESOURCE</span>
              <h3>{resource.title}</h3>
            </div>
            <div className="resource-actions">
              <span className="verified">
                <ShieldCheck size={15} />
                已通过质检
              </span>
              {resource.id ? (
                <a href={api.resourceDownloadUrl(resource.id)} download>
                  <Download size={15} />
                  下载
                </a>
              ) : null}
            </div>
          </div>

          {resource.type === "document" ? (
            <div className="markdown-body">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {String(resource.content.markdown ?? "")}
              </ReactMarkdown>
            </div>
          ) : null}

          {resource.type === "mindmap" ? (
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

          {resource.type === "quiz" ? <QuizView resource={resource} /> : null}

          {resource.type === "codelab" ? (
            <div className="codelab">
              <p>{String(resource.content.task ?? "")}</p>
              <div className="code-grid">
                <div>
                  <span className="code-label">STARTER</span>
                  <pre>{String(resource.content.starter ?? "")}</pre>
                </div>
                <div>
                  <span className="code-label">REFERENCE</span>
                  <pre>{String(resource.content.solution ?? "")}</pre>
                </div>
              </div>
              <p className="code-output">
                预期输出 <code>{String(resource.content.expected_output ?? "")}</code>
              </p>
            </div>
          ) : null}

          {resource.type === "slides" ? <SlidesView resource={resource} /> : null}

          {resource.type === "animation" ? (
            <iframe
              className="animation-frame"
              title={resource.title}
              sandbox="allow-scripts"
              srcDoc={String(resource.content.html ?? "")}
            />
          ) : null}
        </article>
      ) : null}
    </div>
  );
}
