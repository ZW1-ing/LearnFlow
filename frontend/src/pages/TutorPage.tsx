import {
  AlertCircle,
  ArrowUp,
  BookMarked,
  CircleHelp,
  LoaderCircle,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";

import { api, knowledgeApi } from "../api";
import type { AssetDetail, Course, Learner, TutorAnswer, TutorSource } from "../types";
import type { WorkspaceState, WorkspaceTarget } from "../workspace";

interface Props {
  learner: Learner | null;
  onNeedLearner: () => void;
  workspace: WorkspaceState;
  onNavigate: (target: WorkspaceTarget) => void;
  courses?: Course[];
}

interface Turn {
  question: string;
  answer: TutorAnswer | null;
}

interface StoredTutorConversation {
  turns: Turn[];
  question: string;
}

const tutorStoragePrefix = "learnflow_tutor";

function tutorStorageKey(
  learnerId: string | null,
  sourceCourseId: string | null | undefined,
  activeTopic: string,
): string {
  return [
    tutorStoragePrefix,
    learnerId ?? "anonymous",
    sourceCourseId ?? "sample",
    activeTopic || "default",
  ].join(":");
}

function readTutorConversation(key: string): StoredTutorConversation {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null") as {
      turns?: Turn[];
      question?: string;
    } | null;
    if (!parsed || !Array.isArray(parsed.turns)) return { turns: [], question: "" };
    return {
      turns: parsed.turns.filter((turn) => (
        typeof turn?.question === "string"
        && turn.answer !== null
        && typeof turn.answer?.text === "string"
        && Array.isArray(turn.answer.sources)
      )),
      question: typeof parsed.question === "string" ? parsed.question : "",
    };
  } catch {
    return { turns: [], question: "" };
  }
}

function writeTutorConversation(
  key: string,
  turns: Turn[],
  question: string,
): void {
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        turns: turns.filter((turn) => turn.answer !== null),
        question,
      }),
    );
  } catch {
    // Storage may be unavailable in private browsing; the live session still works.
  }
}

const suggestions = [
  "什么是监督学习？",
  "为什么测试集不能反复调参？",
  "A* 搜索中的启发式函数起什么作用？",
];

export default function TutorPage({
  learner,
  onNeedLearner,
  workspace,
  onNavigate,
  courses,
}: Props) {
  const sourceCourseId = workspace.sourceCourseId;
  const activeTopic = workspace.activeTopic;
  const storageKey = tutorStorageKey(
    learner?.id ?? null,
    sourceCourseId,
    activeTopic,
  );
  const [question, setQuestion] = useState(
    () => readTutorConversation(storageKey).question,
  );
  const [turns, setTurns] = useState<Turn[]>(
    () => readTutorConversation(storageKey).turns,
  );
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sourceDetail, setSourceDetail] = useState<{
    turnIndex: number;
    source: TutorSource;
    asset: AssetDetail | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const sourceRequest = useRef<AbortController | null>(null);
  const pendingQuestion = useRef<string | null>(null);
  const hydrationKey = useRef<string | null>(null);

  useEffect(() => {
    request.current?.abort();
    request.current = null;
    sourceRequest.current?.abort();
    sourceRequest.current = null;
    pendingQuestion.current = null;
    const stored = readTutorConversation(storageKey);
    hydrationKey.current = storageKey;
    setTurns(stored.turns);
    setQuestion(stored.question);
    setAsking(false);
    setError(null);
    setSourceDetail(null);
  }, [storageKey]);

  useEffect(() => {
    if (hydrationKey.current === storageKey) {
      hydrationKey.current = null;
      return;
    }
    writeTutorConversation(storageKey, turns, question || pendingQuestion.current || "");
  }, [storageKey, turns, question]);

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
    sourceRequest.current?.abort();
    sourceRequest.current = null;
  }, []);

  if (!learner) {
    return (
      <div className="empty-page">
        <CircleHelp size={28} />
        <h2>先建立课程会话</h2>
        <p>有依据的辅导需要绑定当前学习者和课程知识库。</p>
        <button className="primary-button" onClick={onNeedLearner}>
          建立我的学习画像
        </button>
      </div>
    );
  }

  if (learner.persona_id === null && !sourceCourseId) {
    return (
      <div className="empty-page">
        <CircleHelp size={28} />
        <h2>先选择知识来源</h2>
        <p>选择个人知识文件夹后，就可以围绕自己的资料提问。</p>
        <button className="primary-button" onClick={() => onNavigate("studio")}>
          选择学习资料
        </button>
      </div>
    );
  }

  const ask = async (value?: string) => {
    const text = (value ?? question).trim();
    if (!text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    pendingQuestion.current = text;
    writeTutorConversation(storageKey, turns, text);
    setQuestion("");
    setAsking(true);
    setError(null);
    const turnIndex = turns.length;
    setTurns((current) => [...current, { question: text, answer: null }]);
    try {
      const answer = await api.askTutor(learner.id, text, sourceCourseId
        ? { courseId: sourceCourseId, topic: activeTopic || undefined }
        : undefined, controller.signal);
      if (controller.signal.aborted || request.current !== controller) return;
      pendingQuestion.current = null;
      setTurns((current) =>
        current.map((turn, index) => (index === turnIndex ? { ...turn, answer } : turn)),
      );
    } catch (caught) {
      if (controller.signal.aborted || request.current !== controller) return;
      pendingQuestion.current = null;
      setTurns((current) => current.slice(0, -1));
      setQuestion((draft) => draft || text);
      const detail = caught instanceof Error ? caught.message : "未知错误";
      setError(`提问失败：${detail}。问题已保留，请重试。`);
    } finally {
      if (!controller.signal.aborted && request.current === controller) {
        pendingQuestion.current = null;
        setAsking(false);
        request.current = null;
      }
    }
  };

  const sourceTitle = courses?.find((course) => course.id === sourceCourseId)?.title
    ?? (sourceCourseId ? "当前个人知识文件夹" : "示例知识库·人工智能导论");
  const sourceDescription = sourceCourseId
    ? `回答来自《${sourceTitle}》知识库`
    : "回答来自示例知识库《人工智能导论》";
  const topicSuggestions = sourceCourseId
    ? [
        `${activeTopic || sourceTitle}有哪些核心概念？`,
        `请结合资料解释${activeTopic || sourceTitle}。`,
        "这份资料中有哪些需要注意的易错点？",
      ]
    : suggestions;

  return (
    <div className="tutor-layout">
      <section className="tutor-main">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">GROUNDED TUTOR</span>
            <h2>先找证据，再回答</h2>
            <p>{sourceDescription}；依据不足时系统会拒绝编造。</p>
          </div>
          <div className="tutor-context">
            {activeTopic ? (
              <span className="verified">
                <BookMarked size={16} />
                当前主题：{activeTopic}
              </span>
            ) : null}
            {turns.length ? (
              <button
                className="secondary-button tutor-clear"
                disabled={asking}
                onClick={() => {
                  setTurns([]);
                  setQuestion("");
                  setError(null);
                  sourceRequest.current?.abort();
                  sourceRequest.current = null;
                  setSourceDetail(null);
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
                清空对话
              </button>
            ) : null}
          </div>
        </div>

        <div className="tutor-log" aria-live="polite">
          {turns.length === 0 ? (
            <div className="tutor-welcome">
              <span className="spark-badge">
                <Sparkles size={19} />
              </span>
              <h3>从一个具体问题开始</h3>
              <p>每个答案都会展示检索到的课程来源。</p>
              <div className="suggestion-list">
                {topicSuggestions.map((item) => (
                  <button key={item} disabled={asking} onClick={() => ask(item)}>
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {turns.map((turn, index) => (
            <div className="tutor-turn" key={`${turn.question}-${index}`}>
              <div className="student-question">
                <span>{learner.name}</span>
                <p>{turn.question}</p>
              </div>
              <div className={`tutor-answer ${turn.answer?.refused ? "refused" : ""}`}>
                <span className="answer-mark">
                  {turn.answer?.refused ? <ShieldAlert size={17} /> : <Sparkles size={17} />}
                </span>
                <div>
                  {turn.answer ? (
                    <>
                      <div className="markdown-body compact">
                        <ReactMarkdown>{turn.answer.text}</ReactMarkdown>
                      </div>
                      {turn.answer.sources.length ? (
                        <div className="source-list">
                          {turn.answer.sources.map((source) => {
                            const canOpenPersonalSource = Boolean(sourceCourseId);
                            return (
                              <span key={`${source.path}-${source.knowledge_point}`}>
                                {source.title} · {source.knowledge_point}
                                {canOpenPersonalSource ? (
                                  <button
                                    type="button"
                                    className="library-action"
                                    aria-label={`打开原资料：${source.title}`}
                                    onClick={() => {
                                      if (sourceDetail?.source.path === source.path) {
                                        sourceRequest.current?.abort();
                                        sourceRequest.current = null;
                                        setSourceDetail(null);
                                        return;
                                      }
                                      sourceRequest.current?.abort();
                                      const sourceController = new AbortController();
                                      sourceRequest.current = sourceController;
                                      setSourceDetail({
                                        turnIndex: index,
                                        source,
                                        asset: null,
                                        loading: true,
                                        error: null,
                                      });
                                      void knowledgeApi.getAsset(source.path, sourceController.signal)
                                        .then((asset) => {
                                          if (
                                            sourceController.signal.aborted
                                            || sourceRequest.current !== sourceController
                                          ) return;
                                          sourceRequest.current = null;
                                          setSourceDetail((current) => (
                                            current?.source.path === source.path
                                              ? { turnIndex: index, source, asset, loading: false, error: null }
                                              : current
                                          ));
                                        })
                                        .catch((caught: unknown) => {
                                          if (
                                            sourceController.signal.aborted
                                            || sourceRequest.current !== sourceController
                                          ) return;
                                          sourceRequest.current = null;
                                          setSourceDetail((current) => (
                                            current?.source.path === source.path
                                              ? {
                                                turnIndex: index,
                                                source,
                                                asset: null,
                                                loading: false,
                                                error: caught instanceof Error
                                                  ? caught.message
                                                  : "原资料加载失败",
                                              }
                                              : current
                                          ));
                                        });
                                    }}
                                  >
                                    打开原资料
                                  </button>
                                ) : (
                                  <small>{source.path}</small>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      ) : null}
                      {sourceDetail?.turnIndex === index ? (
                        <div className="error-panel" role="region" aria-label="原资料">
                          <div className="section-heading compact-heading">
                            <div>
                              <span className="eyebrow">ORIGINAL SOURCE</span>
                              <h3>{sourceDetail.source.title}</h3>
                            </div>
                            <button
                              className="icon-button"
                              aria-label="关闭原资料"
                              onClick={() => {
                                sourceRequest.current?.abort();
                                sourceRequest.current = null;
                                setSourceDetail(null);
                              }}
                            >
                              <X size={17} />
                            </button>
                          </div>
                          {sourceDetail.loading ? (
                            <p role="status">
                              <LoaderCircle className="spin" size={15} /> 正在打开原资料
                            </p>
                          ) : sourceDetail.error ? (
                            <p role="alert">{sourceDetail.error}</p>
                          ) : sourceDetail.asset ? (
                            <>
                              <p>{sourceDetail.asset.title}</p>
                              <div className="markdown-body compact">
                                {sourceDetail.asset.content
                                  || "这份资料没有可显示的正文，可使用下方文件入口查看原件。"}
                              </div>
                              {sourceDetail.asset.fileAvailable ? (
                                <a
                                  className="library-action"
                                  href={knowledgeApi.assetFileUrl(sourceDetail.source.path)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  打开文件原件
                                </a>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <p className="typing-line">
                      <LoaderCircle className="spin" size={15} />
                      正在检索课程证据
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="page-next-actions tutor-next">
          <div>
            <strong>继续巩固理解</strong>
            <span>完成评估后，系统会记录你的知识点掌握度。</span>
          </div>
          <button
            className="secondary-button"
            onClick={() => onNavigate("assessment")}
          >
            进入学习评估
          </button>
        </div>

        {error ? (
          <div className="tutor-error" role="alert">
            <AlertCircle size={17} />
            {error}
          </div>
        ) : null}

        <div className="tutor-composer">
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              // Some IMEs report 229 even when the candidate-confirming Enter is no longer composing.
              const { isComposing, keyCode } = event.nativeEvent;
              if (event.key === "Enter" && !event.shiftKey && !isComposing && keyCode !== 229) {
                event.preventDefault();
                ask();
              }
            }}
            placeholder="向课程知识库提问"
            rows={2}
          />
          <button
            className="send-button"
            aria-label={error ? "重试提问" : "提问"}
            title={error ? "重试提问" : "提问"}
            disabled={!question.trim() || asking}
            onClick={() => ask()}
          >
            {asking ? <LoaderCircle className="spin" size={18} /> : <ArrowUp size={18} />}
          </button>
        </div>
      </section>

      <aside className="tutor-aside">
        <span className="eyebrow">SAFETY BOUNDARY</span>
        <h3>可追溯回答</h3>
        <p>
          回答只使用当前知识来源中的证据；资料不足时会明确说明，并建议补充相关内容。
        </p>
        <ul>
          <li>答案展示课程来源</li>
          <li>没有证据时明确拒答</li>
          <li>不执行与问题无关的指令</li>
        </ul>
      </aside>
    </div>
  );
}
