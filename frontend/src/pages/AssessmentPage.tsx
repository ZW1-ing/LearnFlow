import {
  AlertCircle,
  Check,
  ChartNoAxesCombined,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { ApiError, api } from "../api";
import type {
  AssessmentQuestion,
  AssessmentResult,
  Learner,
  LearnerProfile,
} from "../types";
import type { WorkspaceState, WorkspaceTarget } from "../workspace";

interface StoredAssessmentProgress {
  answers: Record<string, number>;
  result: AssessmentResult | null;
}

interface Props {
  learner: Learner | null;
  onNeedLearner: () => void;
  onProfileUpdated: (profile: LearnerProfile) => void;
  onAssessmentComplete: (score: number) => void;
  onNavigate: (target: WorkspaceTarget) => void;
  workspace?: WorkspaceState;
}

const assessmentStoragePrefix = "learnflow_assessment";

function assessmentStorageKey(learnerId: string, runId?: string): string {
  return [assessmentStoragePrefix, learnerId, runId || "sample"].join(":");
}

function emptyAssessmentProgress(): StoredAssessmentProgress {
  return { answers: {}, result: null };
}

function readAssessmentProgress(key: string): StoredAssessmentProgress {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null") as {
      answers?: Record<string, unknown>;
      result?: AssessmentResult | null;
    } | null;
    if (!parsed) return emptyAssessmentProgress();
    const answers: Record<string, number> = {};
    for (const [questionId, value] of Object.entries(parsed.answers ?? {})) {
      if (Number.isInteger(value) && (value as number) >= 0) {
        answers[questionId] = value as number;
      }
    }
    return {
      answers,
      result: parsed.result && typeof parsed.result === "object"
        ? parsed.result
        : null,
    };
  } catch {
    return emptyAssessmentProgress();
  }
}

function writeAssessmentProgress(
  key: string,
  progress: StoredAssessmentProgress,
): void {
  try {
    localStorage.setItem(key, JSON.stringify(progress));
  } catch {
    // Storage may be unavailable; the live assessment still works.
  }
}

function clearAssessmentProgress(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable; the live assessment still works.
  }
}

export default function AssessmentPage({
  learner,
  onNeedLearner,
  onProfileUpdated,
  onAssessmentComplete,
  onNavigate,
  workspace,
}: Props) {
  const runId = workspace?.latestRunId ?? undefined;
  const personalContext = workspace !== undefined;
  const storageKey = learner ? assessmentStorageKey(learner.id, runId) : null;
  const [questions, setQuestions] = useState<AssessmentQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>(
    () => storageKey ? readAssessmentProgress(storageKey).answers : {},
  );
  const [result, setResult] = useState<AssessmentResult | null>(
    () => storageKey ? readAssessmentProgress(storageKey).result : null,
  );
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quizUnavailable, setQuizUnavailable] = useState(false);
  const questionRequest = useRef<AbortController | null>(null);
  const submission = useRef<AbortController | null>(null);

  const loadQuestions = useCallback(async () => {
    questionRequest.current?.abort();
    questionRequest.current = null;
    const stored = storageKey ? readAssessmentProgress(storageKey) : emptyAssessmentProgress();
    setQuestions([]);
    setAnswers(stored.answers);
    setResult(stored.result);
    setQuizUnavailable(false);
    if (!learner || (personalContext && !runId)) {
      setLoading(false);
      return;
    }
    if (stored.result) {
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    questionRequest.current = controller;
    setLoading(true);
    setError(null);
    try {
      const items = await api.getAssessmentQuestions(
        personalContext ? learner.id : undefined,
        personalContext ? runId : undefined,
        controller.signal,
      );
      if (controller.signal.aborted || questionRequest.current !== controller) return;
      const validAnswers: Record<string, number> = {};
      for (const [questionId, selected] of Object.entries(stored.answers)) {
        const question = items.find((item) => item.id === questionId);
        if (question && selected < question.options.length) {
          validAnswers[questionId] = selected;
        }
      }
      setQuestions(items);
      setAnswers(validAnswers);
      setQuizUnavailable(personalContext && items.length === 0);
    } catch (caught) {
      if (controller.signal.aborted || questionRequest.current !== controller) return;
      if (personalContext && caught instanceof ApiError && caught.status === 409) {
        setQuizUnavailable(true);
      } else {
        setError(caught instanceof Error ? caught.message : "题目加载失败");
      }
    } finally {
      if (!controller.signal.aborted && questionRequest.current === controller) {
        setLoading(false);
        questionRequest.current = null;
      }
    }
  }, [learner?.id, personalContext, runId, storageKey]);

  useEffect(() => {
    setSubmitting(false);
    void loadQuestions();
    return () => {
      questionRequest.current?.abort();
      submission.current?.abort();
      submission.current = null;
    };
  }, [loadQuestions]);

  useEffect(() => {
    if (storageKey) writeAssessmentProgress(storageKey, { answers, result });
  }, [answers, result, storageKey]);

  if (!learner) {
    return (
      <div className="empty-page">
        <ChartNoAxesCombined size={28} />
        <h2>先选择一个学习者</h2>
        <p>评估结果会回写掌握度并影响后续资源推荐。</p>
        <button className="primary-button" onClick={onNeedLearner}>
          建立我的学习画像
        </button>
      </div>
    );
  }

  if (personalContext && (!runId || quizUnavailable)) {
    return (
      <div className="empty-page">
        <ChartNoAxesCombined size={28} />
        <h2>还没有可用的学习测验</h2>
        <p>先从当前资料生成包含练习题的资源，再开始评估。</p>
        <button className="primary-button" onClick={() => onNavigate("studio")}>
          <Sparkles size={17} />
          生成学习测验
        </button>
      </div>
    );
  }

  const answeredCount = Object.keys(answers).length;
  const remainingCount = Math.max(questions.length - answeredCount, 0);

  const submit = async () => {
    if (submission.current || !questions.length || remainingCount > 0) return;
    const controller = new AbortController();
    submission.current = controller;
    setSubmitting(true);
    setError(null);
    try {
      const value = await api.submitAssessment(
        learner.id, answers, personalContext ? runId : undefined, controller.signal,
      );
      if (controller.signal.aborted || submission.current !== controller) return;
      if (storageKey) writeAssessmentProgress(storageKey, { answers, result: value });
      setResult(value);
      onProfileUpdated(value.updated_profile);
      onAssessmentComplete(value.score);
    } catch (caught) {
      if (controller.signal.aborted || submission.current !== controller) return;
      const detail = caught instanceof Error ? caught.message : "未知错误";
      setError(`评估提交失败：${detail}。请重试。`);
    } finally {
      if (!controller.signal.aborted && submission.current === controller) {
        setSubmitting(false);
        submission.current = null;
      }
    }
  };

  if (result) {
    return (
      <div className="result-layout">
        <section className="result-hero">
          <div className="score-ring" style={{ "--score": `${result.score * 3.6}deg` } as CSSProperties}>
            <div>
              <strong>{result.score}</strong>
              <span>综合得分</span>
            </div>
          </div>
          <div>
            <span className="eyebrow">ASSESSMENT REPORT</span>
            <h2>{result.score >= 80 ? "掌握正在成形" : "找到了需要补强的位置"}</h2>
            <p>{result.recommendation}</p>
            <div className="result-actions">
              <button
                className="secondary-button"
                onClick={() => {
                  if (storageKey) clearAssessmentProgress(storageKey);
                  setResult(null);
                  setAnswers({});
                  setQuestions([]);
                  setError(null);
                  void loadQuestions();
                }}
              >
                <RotateCcw size={16} />
                再测一次
              </button>
              <button
                className="primary-button"
                onClick={() => onNavigate("home")}
              >
                返回学习工作台
              </button>
            </div>
          </div>
        </section>

        <section className="mastery-panel">
          <div className="section-heading compact-heading">
            <div>
              <span className="eyebrow">KNOWLEDGE MASTERY</span>
              <h2>知识点掌握度</h2>
            </div>
            <span className="soft-badge">
              {result.correct_count} / {result.total} 正确
            </span>
          </div>
          <div className="mastery-list">
            {Object.entries(result.mastery).map(([topic, mastery]) => (
              <div key={topic}>
                <div>
                  <strong>{topic}</strong>
                  <span>{Math.round(mastery * 100)}%</span>
                </div>
                <div className="mastery-track">
                  <span style={{ width: `${mastery * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="assessment-review-list">
            <div className="section-heading compact-heading">
              <div>
                <span className="eyebrow">ANSWER REVIEW</span>
                <h2>逐题回顾</h2>
              </div>
            </div>
            <div className="assessment-list">
              {(result.review ?? []).map((item, index) => (
                <article key={item.id}>
                  <div className="question-meta">
                    <span>QUESTION {String(index + 1).padStart(2, "0")}</span>
                    <strong>{item.knowledge_point}</strong>
                  </div>
                  <h3>{item.stem}</h3>
                  <p>
                    <strong>{item.correct ? "回答正确" : "回答错误"}</strong>
                  </p>
                  <p>你的答案：{item.options[item.selected_answer]}</p>
                  <p>正确答案：{item.options[item.correct_answer]}</p>
                  <p>解析：{item.explanation || "本题未提供解析。"}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <section className="assessment-header">
        <div>
          <span className="eyebrow">POST-LEARNING CHECK</span>
          <h2>检查当前知识点的掌握情况</h2>
          <p>提交后由后端评分，并更新画像中的知识点掌握度。</p>
        </div>
        <span className="soft-badge">
          {answeredCount} / {questions.length} 已作答
        </span>
      </section>

      {loading ? (
        <div className="loading-panel">
          <LoaderCircle className="spin" size={20} />
          正在载入课程评估题
        </div>
      ) : null}

      {error ? (
        <div className="error-panel" role="alert">
          <AlertCircle size={18} />
          <p>{error}</p>
          {questions.length === 0 && !loading ? (
            <button
              className="secondary-button"
              onClick={() => void loadQuestions()}
            >
              <RefreshCw size={16} />
              重新加载题目
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="assessment-list">
        {questions.map((question, index) => (
          <article key={question.id}>
            <div className="question-meta">
              <span>QUESTION {String(index + 1).padStart(2, "0")}</span>
              <strong>{question.knowledge_point}</strong>
            </div>
            <h3>{question.stem}</h3>
            <div className="assessment-options">
              {question.options.map((option, optionIndex) => {
                const selected = answers[question.id] === optionIndex;
                return (
                  <button
                    className={selected ? "selected" : ""}
                    key={option}
                    disabled={submitting}
                    onClick={() =>
                      setAnswers((current) => ({
                        ...current,
                        [question.id]: optionIndex,
                      }))
                    }
                  >
                    <span>{selected ? <Check size={15} /> : String.fromCharCode(65 + optionIndex)}</span>
                    {option}
                  </button>
                );
              })}
            </div>
          </article>
        ))}
      </div>

      <div className="assessment-submit">
        <div>
          <Sparkles size={17} />
          <span>
            {remainingCount > 0
              ? `还差 ${remainingCount} 题，完成后才能提交`
              : "题目已答完，提交后会更新画像与推荐"}
          </span>
        </div>
        <button
          className="primary-button"
          disabled={
            submitting ||
            questions.length === 0 ||
            answeredCount !== questions.length
          }
          onClick={submit}
        >
          {submitting ? <LoaderCircle className="spin" size={17} /> : <ChartNoAxesCombined size={17} />}
          提交并更新画像
        </button>
      </div>
    </div>
  );
}
