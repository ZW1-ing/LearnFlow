import {
  AlertCircle,
  ArrowRight,
  BookOpenCheck,
  Files,
  LibraryBig,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { ApiError, authApi } from "../api";
import AuthFlowArtwork from "../components/AuthFlowArtwork";
import type { AuthContext } from "../types";

interface Props {
  onAuthenticated: (context: AuthContext) => void;
  initialError?: string | null;
  headerAction?: ReactNode;
}

type Mode = "login" | "register";

const flow = [
  { icon: Files, title: "收集资料" },
  { icon: LibraryBig, title: "整理知识" },
  { icon: Sparkles, title: "生成学习资源" },
];

function authErrorMessage(caught: unknown): string {
  if (caught instanceof ApiError && caught.status === 429) {
    return "请求过于频繁，请稍后重试";
  }
  if (caught instanceof ApiError && caught.status === 401) {
    return "邮箱或密码不正确";
  }
  if (caught instanceof ApiError && caught.status === 409) {
    return "该邮箱已经注册，请直接登录";
  }
  return caught instanceof Error
    ? caught.message
    : "暂时无法连接账号服务，请稍后重试";
}

export default function AuthPage({
  onAuthenticated,
  initialError = null,
  headerAction,
}: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelTitle = useRef<HTMLHeadingElement>(null);
  const focusOnModeChange = useRef(false);

  useEffect(() => {
    if (!focusOnModeChange.current) return;
    focusOnModeChange.current = false;
    panelTitle.current?.focus();
  }, [mode]);

  const switchMode = (nextMode: Mode) => {
    focusOnModeChange.current = true;
    setMode(nextMode);
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (
      mode === "register" &&
      password !== confirmPassword
    ) {
      setError("两次输入的密码不一致");
      return;
    }
    if (
      mode === "register" &&
      (password.length < 10 || password.length > 128)
    ) {
      setError("密码长度应为 10 到 128 个字符");
      return;
    }

    setBusy(true);
    try {
      const context =
        mode === "login"
          ? await authApi.login(email.trim(), password, remember)
          : await authApi.register(name.trim(), email.trim(), password);
      onAuthenticated(context);
    } catch (caught) {
      setError(authErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-shell">
      <div className="auth-frame">
        <header className="auth-header">
          <div className="auth-brand">
            <span className="brand-mark"><BookOpenCheck size={21} strokeWidth={1.75} aria-hidden="true" /></span>
            <strong>知序 <span>LearnFlow</span></strong>
          </div>
          <div className="auth-header-actions">
            <span className="auth-private"><ShieldCheck size={15} aria-hidden="true" /> 私人知识空间</span>
            {headerAction}
          </div>
        </header>

        <section className="auth-story" aria-labelledby="auth-story-title">
          <div className="auth-story-copy">
            <span className="auth-kicker">从资料到知识</span>
            <h1 id="auth-story-title">
              把资料理清。<br /><em>把知识留下。</em>
            </h1>
            <p>收好课件、笔记和照片，再用它们生成讲解、导图和练习。</p>
          </div>
          <div className="auth-showcase">
            <AuthFlowArtwork className="auth-flow-art" />
            <ol className="auth-flow" aria-label="学习流程">
              {flow.map(({ icon: Icon, title }) => (
                <li key={title}><Icon size={15} strokeWidth={1.75} aria-hidden="true" />{title}</li>
              ))}
            </ol>
          </div>
        </section>

        <section className="auth-entry" aria-labelledby="auth-panel-title">
          <div className="auth-panel">
            <div className="auth-panel-header">
              <span className="auth-panel-icon">
                {mode === "login" ? <LockKeyhole size={21} aria-hidden="true" /> : <UserRound size={21} aria-hidden="true" />}
              </span>
              <h2 id="auth-panel-title" ref={panelTitle} tabIndex={-1}>
                {mode === "login" ? "登录你的知识空间" : "创建个人账号"}
              </h2>
              <p>{mode === "login" ? "用邮箱登录，继续整理资料和学习。" : "注册后即可收藏资料，并生成自己的学习资源。"}</p>
            </div>

            <form className="auth-form" onSubmit={submit} aria-busy={busy}>
              {mode === "register" ? (
                <label>
                  姓名
                  <span className="auth-field">
                    <UserRound size={16} aria-hidden="true" />
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="name"
                      placeholder="输入你的姓名"
                      required
                      maxLength={80}
                    />
                  </span>
                </label>
              ) : null}
              <label>
                邮箱
                <span className="auth-field">
                  <Mail size={16} aria-hidden="true" />
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    placeholder="输入邮箱地址"
                    required
                    maxLength={254}
                  />
                </span>
              </label>
              <label>
                密码
                <span className="auth-field">
                  <LockKeyhole size={16} aria-hidden="true" />
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    placeholder={mode === "login" ? "输入密码" : "至少 10 个字符"}
                    required
                    minLength={mode === "register" ? 10 : 1}
                    maxLength={128}
                  />
                </span>
              </label>
              {mode === "register" ? (
                <label>
                  确认密码
                  <span className="auth-field">
                    <LockKeyhole size={16} aria-hidden="true" />
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      autoComplete="new-password"
                      placeholder="再输入一次密码"
                      required
                      minLength={10}
                      maxLength={128}
                    />
                  </span>
                </label>
              ) : (
                <label className="auth-remember">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                  />
                  <span>记住我，下次自动登录</span>
                </label>
              )}

              {error ?? initialError ? (
                <div className="auth-error" role="alert"><AlertCircle size={17} aria-hidden="true" />{error ?? initialError}</div>
              ) : null}

              <button
                className="primary-button auth-submit"
                type="submit"
                disabled={busy || !email.trim() || !password || (mode === "register" && !name.trim())}
              >
                {busy ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : null}
                <span>{busy ? "正在验证" : mode === "login" ? "登录" : "注册并进入"}</span>
                {!busy ? <ArrowRight className="auth-submit-arrow" size={17} aria-hidden="true" /> : null}
              </button>
            </form>

            <div className="auth-panel-footer">
              <span>{mode === "login" ? "还没有账号？" : "已有账号？"}</span>
              <button
                className="auth-switch"
                type="button"
                onClick={() => switchMode(mode === "login" ? "register" : "login")}
              >
                {mode === "login" ? "创建账号" : "返回登录"}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>
          <p className="auth-privacy"><LockKeyhole size={13} aria-hidden="true" />资料仅在你的个人空间内可见</p>
        </section>
      </div>
    </main>
  );
}
