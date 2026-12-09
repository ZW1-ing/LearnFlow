import { AlertCircle, LoaderCircle, MessageSquareText, Send, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api } from "../api";
import ProfileRadar from "../components/ProfileRadar";
import type { Learner, ProfileUpdate } from "../types";
import type { WorkspaceTarget } from "../workspace";

interface Props {
  learner: Learner | null;
  onProfileUpdated: (update: ProfileUpdate) => void;
  onNeedLearner: () => void;
  onCreatePersonalLearner?: () => void;
  creatingPersonalLearner?: boolean;
  learnerCreationError?: string | null;
  onNavigate: (target: WorkspaceTarget) => void;
}

interface Message {
  role: "assistant" | "student";
  text: string;
}

interface ProfileChatState {
  learnerId: string | null;
  messages: Message[];
}

const PROFILE_CHAT_PREFIX = "learnflow_profile_chat";
const MAX_PROFILE_MESSAGES = 120;

function profileChatStorageKey(learnerId: string): string {
  return `${PROFILE_CHAT_PREFIX}:${learnerId}`;
}

function welcomeMessage(): Message {
  return {
    role: "assistant",
    text: "告诉我你正在学的课程、目标、已有基础和喜欢的学习方式。我会边聊边更新画像，不需要填长表单。",
  };
}

function loadProfileChat(learnerId: string | null): Message[] {
  if (!learnerId) return [welcomeMessage()];
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(profileChatStorageKey(learnerId)) ?? "null",
    ) as unknown;
    if (!Array.isArray(parsed)) return [welcomeMessage()];
    const messages = parsed.filter((item): item is Message => {
      if (!item || typeof item !== "object") return false;
      const message = item as Partial<Message>;
      return (message.role === "assistant" || message.role === "student")
        && typeof message.text === "string";
    });
    return messages.length
      ? messages.slice(-MAX_PROFILE_MESSAGES)
      : [welcomeMessage()];
  } catch {
    return [welcomeMessage()];
  }
}

function saveProfileChat(learnerId: string, messages: Message[]): void {
  window.localStorage.setItem(
    profileChatStorageKey(learnerId),
    JSON.stringify(messages.slice(-MAX_PROFILE_MESSAGES)),
  );
}

export const PROFILE_DIMENSION_ORDER = [
  "先修知识",
  "学习目标",
  "认知风格",
  "当前薄弱点",
  "资源偏好",
  "学习节奏",
  "编程基础",
  "兴趣方向",
] as const;

const PROFILE_SUGGESTIONS = [
  "我想了解监督学习",
  "我每周只能学3小时",
  "我喜欢看视频",
] as const;

export default function ProfilePage({
  learner,
  onProfileUpdated,
  onNeedLearner,
  onCreatePersonalLearner,
  creatingPersonalLearner = false,
  learnerCreationError = null,
  onNavigate,
}: Props) {
  const [chat, setChat] = useState<ProfileChatState>(() => ({
    learnerId: learner?.id ?? null,
    messages: loadProfileChat(learner?.id ?? null),
  }));
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chatLogRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const dimensions = learner?.profile.dimensions ?? {};
  const knownDimensions = PROFILE_DIMENSION_ORDER.filter((name) => Boolean(dimensions[name]));
  const missingDimensions = PROFILE_DIMENSION_ORDER.filter((name) => !dimensions[name]);

  useEffect(() => {
    if (!learner || chat.learnerId === learner.id) return;
    const restored = loadProfileChat(learner.id);
    saveProfileChat(learner.id, restored);
    setChat({ learnerId: learner.id, messages: restored });
    setDraft("");
    setSending(false);
    setError(null);
  }, [chat.learnerId, learner?.id]);

  useEffect(() => {
    if (!learner || chat.learnerId !== learner.id) return;
    saveProfileChat(learner.id, chat.messages);
  }, [chat, learner?.id]);

  useEffect(() => {
    const log = chatLogRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [chat.messages, sending]);

  const updateMessages = (change: (current: Message[]) => Message[]) => {
    setChat((current) => current.learnerId === learner?.id
      ? { ...current, messages: change(current.messages) }
      : current);
  };

  const messages = learner && chat.learnerId === learner.id
    ? chat.messages
    : [welcomeMessage()];

  if (!learner) {
    return (
      <div className="empty-page">
        <MessageSquareText size={28} />
        <h2>建立你的个人学习画像</h2>
        <p>
          通过一段简短对话记录基础、目标、薄弱点和偏好，不需要填写长表单。
        </p>
        {learnerCreationError ? (
          <p className="inline-error">
            <AlertCircle size={15} />
            {learnerCreationError}
          </p>
        ) : null}
        <button
          className="primary-button"
          disabled={creatingPersonalLearner}
          onClick={onCreatePersonalLearner ?? onNeedLearner}
        >
          {creatingPersonalLearner ? (
            <LoaderCircle className="spin" size={17} />
          ) : null}
          {creatingPersonalLearner ? "正在建立画像" : "建立我的学习画像"}
        </button>
      </div>
    );
  }

  const send = async () => {
    const message = draft.trim();
    if (!message || sending) return;
    setDraft("");
    setError(null);
    setSending(true);
    updateMessages((current) => [...current, { role: "student", text: message }]);
    try {
      const update = await api.chatProfile(learner.id, message);
      onProfileUpdated(update);
      const assistantText = update.changed_dimensions.length
        ? `${update.assistant_message} 本次更新：${update.changed_dimensions.join("、")}。`
        : "这次没有识别到可更新的画像信息。可以更具体地说明，例如“链表比较薄弱”或“每周学习6小时”。";
      updateMessages((current) => [
        ...current,
        { role: "assistant", text: assistantText },
      ]);
      if (update.changed_dimensions.length) {
        const changed = update.profile.dimensions[update.changed_dimensions[0]];
        setDraft(changed ? changed.value : "");
        window.setTimeout(() => composerRef.current?.focus(), 0);
      }
    } catch (caught) {
      setDraft((nextDraft) => nextDraft || message);
      updateMessages((current) => current.slice(0, -1));
      setError(caught instanceof Error ? caught.message : "画像更新失败");
    } finally {
      setSending(false);
    }
  };

  const profileDimensions = Object.entries(dimensions);

  return (
    <div className="profile-layout">
      <section className="chat-panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">PROFILE INTERVIEW</span>
            <h2>让系统先认识你</h2>
          </div>
          <span className="soft-badge">{profileDimensions.length} / {PROFILE_DIMENSION_ORDER.length} 维画像</span>
        </div>

        <div className="chat-log" role="log" aria-live="polite" ref={chatLogRef}>
          {messages.map((message, index) => (
            <div className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>
              <span>{message.role === "assistant" ? "知序" : learner.name}</span>
              <p>{message.text}</p>
            </div>
          ))}
          {sending ? (
            <div className="chat-message assistant">
              <span>知序</span>
              <p className="typing-line">
                <LoaderCircle className="spin" size={15} />
                正在提取画像证据
              </p>
            </div>
          ) : null}
        </div>

        {error ? (
          <p className="inline-error">
            <AlertCircle size={15} />
            {error}
          </p>
        ) : null}

        <div className="profile-dimension-checklist" aria-label="画像完成进度">
          <div>
            <strong>{PROFILE_DIMENSION_ORDER.length - missingDimensions.length} / {PROFILE_DIMENSION_ORDER.length} 个信息项</strong>
            <span>{missingDimensions.length ? `还缺：${missingDimensions.slice(0, 2).join("、")}` : "信息已齐全，可生成资源。"}</span>
          </div>
          <div className="profile-dimension-dots" aria-hidden="true">
            {PROFILE_DIMENSION_ORDER.map((name) => <i className={dimensions[name] ? "complete" : ""} key={name} />)}
          </div>
        </div>

        <div className="profile-suggestions" aria-label="补充画像建议">
          {PROFILE_SUGGESTIONS.map((suggestion) => (
            <button key={suggestion} disabled={sending} onClick={() => { setDraft(suggestion); composerRef.current?.focus(); }}>
              <Sparkles size={13} aria-hidden="true" />
              {suggestion}
            </button>
          ))}
        </div>

        <div className="chat-composer">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              const { isComposing, keyCode } = event.nativeEvent;
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !isComposing && keyCode !== 229) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="描述你的学习情况"
            ref={composerRef}
            rows={3}
          />
          <div className="composer-footer">
            <span>⌘ / Ctrl + Enter 发送</span>
            <button
              className="send-button"
              aria-label="发送"
              disabled={!draft.trim() || sending}
              onClick={send}
            >
              <Send size={18} />
            </button>
          </div>
        </div>

        {knownDimensions.length >= PROFILE_DIMENSION_ORDER.length ? (
          <div className="profile-next-action">
            <div>
              <strong>画像信息已足够</strong>
              <span>用当前画像生成一套个性化学习资源。</span>
            </div>
            <button className="primary-button" onClick={() => onNavigate("studio")}>
              用画像生成资源
            </button>
          </div>
        ) : null}
      </section>

      <aside className="profile-side">
        <div className="radar-card">
          <div className="mini-heading">
            <div>
              <span className="eyebrow">LEARNING COORDINATES</span>
              <h3>学习坐标</h3>
            </div>
            <ShieldCheck size={19} />
          </div>
          <ProfileRadar profile={learner.profile} />
        </div>

        <div className="dimension-list">
          {profileDimensions.map(([name, dimension]) => (
            <article key={name}>
              <div>
                <strong>{name}</strong>
                <span>{Math.round(dimension.confidence * 100)}% 置信度</span>
              </div>
              <p>{dimension.value}</p>
              <small>依据：{dimension.evidence}</small>
            </article>
          ))}
        </div>
      </aside>
    </div>
  );
}
