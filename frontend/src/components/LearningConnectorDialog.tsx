import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  FolderInput,
  LoaderCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Unplug,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";

import { ApiError, learningConnectorApi } from "../api";
import type {
  Course,
  LearningFolderMapping,
  LearningImportDetail,
  LearningImportJob,
  LearningImportPreview,
  LearningLogin,
  LearningPreviewCourse,
} from "../types";
import "./learning-connector.css";

interface Props {
  open: boolean;
  courses: Course[];
  onClose: () => void;
  onImported: () => void;
}

type Phase =
  | "loading"
  | "disabled"
  | "unreachable"
  | "disconnected"
  | "connected"
  | "qr"
  | "preview"
  | "mapping"
  | "progress";

type PreviewSource = "remote" | "zip";
interface PreviewSession {
  id: string;
  source: PreviewSource;
  blocked: boolean;
  paused?: boolean;
}
interface CourseReadState {
  status: "pending" | "reading" | "empty" | "resources" | "failed" | "paused";
  error?: string;
}
interface ChapterReadState {
  status: "reading" | "paused" | "failed";
  error?: string;
}
interface ChapterReadRequest {
  courseId: string;
  controller: AbortController | null;
}

const LOGIN_POLL_MS = 1500;
const JOB_POLL_MS = 1200;
const CONTENT_READ_TIMEOUT_MS = 100_000;
const ACTIVE_JOB_STATUSES = new Set([
  "queued",
  "reading",
  "downloading",
  "parsing",
]);

const ERROR_MESSAGES: Record<string, string> = {
  connector_disabled: "学习通连接功能尚未启用。",
  login_expired: "二维码已过期，请重新生成。",
  login_cancelled: "本次扫码已取消。",
  login_not_found: "扫码会话不存在，请重新生成二维码。",
  session_expired: "学习通会话已过期或账号已切换，请重新读取课程，或重新扫码连接。",
  verification_required: "学习通要求额外身份验证。请在学习通 App 完成验证，再重新扫码。",
  upstream_unavailable: "暂时无法访问学习通，请稍后重试。",
  upstream_timeout: "读取学习通资料超时，请稍后重试。",
  catalog_budget_exceeded: "课程资料较多，本次读取未完成，请稍后重试或使用 ZIP 导入。",
  upstream_changed: "学习通页面结构发生变化，请稍后重试或使用 ZIP 导入。",
  preview_not_found: "课程预览已过期，请重新读取。",
  invalid_preview: "读取结果与当前课程不一致，请重新读取课程。",
  incomplete_course_read: "课程资料尚未读取完整，请重试。",
  invalid_document_selection: "选中的文件已不在可导入清单中，请重新读取课程并选择文件。",
  rate_limited: "课程资料读取过于频繁，请稍后重试。",
  rate_limit_exceeded: "学习通读取次数已达上限，请稍后重试。",
  course_not_found: "目标知识文件夹不存在或无权访问。",
  nothing_selected: "请至少选择一门课程。",
  nothing_to_import: "所选课程没有可导入的文档或视频链接。",
  import_not_found: "同步任务不存在或已失效。",
  invalid_job_state: "当前同步任务状态不允许此操作。",
};

function errorMessage(caught: unknown): string {
  if (caught instanceof ApiError) {
    return ERROR_MESSAGES[caught.message] ?? `操作失败：${caught.message}`;
  }
  return caught instanceof Error ? caught.message : "操作失败，请稍后重试";
}

function boundedContentRead<T>(
  read: (signal: AbortSignal) => Promise<T>,
  controller: AbortController,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  let onAbort: () => void;
  const interrupted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new DOMException("资料读取已暂停", "AbortError"));
    controller.signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      reject(new ApiError("upstream_timeout", 504));
      controller.abort();
    }, CONTENT_READ_TIMEOUT_MS);
  });
  const request = Promise.resolve().then(() => {
    if (controller.signal.aborted) throw new DOMException("资料读取已暂停", "AbortError");
    return read(controller.signal);
  });
  return Promise.race([request, interrupted]).finally(() => {
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", onAbort);
  });
}

function readFailureScope(caught: unknown): "course" | "paused" | "blocked" {
  if (!(caught instanceof ApiError)) return "course";
  if (caught.status === 429 || caught.message === "upstream_changed") return "paused";
  return caught.status === 401 || caught.status === 410 ||
    ["session_expired", "verification_required", "preview_not_found", "invalid_preview", "connector_disabled"].includes(caught.message)
    ? "blocked" : "course";
}

function formatBytes(value: number): string {
  if (!value) return "大小待获取";
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function contentsLoaded(course: LearningPreviewCourse): boolean {
  return course.contentsLoaded ?? Boolean(course.documents.length || course.videoLinks.length);
}

function hasImportableContents(course: LearningPreviewCourse): boolean {
  return course.documents.some((file) => file.supported) || course.videoLinks.length > 0;
}

function selectedDocumentIds(course: LearningPreviewCourse, mapping?: LearningFolderMapping): string[] {
  const selection = mapping?.selectedDocumentIds;
  return course.documents
    .filter((file) => file.supported && (selection === undefined || selection.includes(file.id)))
    .map((file) => file.id);
}

function includesVideoLinks(course: LearningPreviewCourse, mapping?: LearningFolderMapping): boolean {
  return course.videoLinks.length > 0 && mapping?.includeVideoLinks !== false;
}

function courseReadLabel(course: LearningPreviewCourse, read?: CourseReadState): string {
  switch (read?.status) {
    case "reading":
      return "正在读取课程资料…";
    case "failed":
      return contentsLoaded(course) ? "刷新失败，缓存资料可能已过期" : "资料读取失败";
    case "pending":
      return contentsLoaded(course) ? "缓存资料待刷新 · 等待读取" : "资料尚未读取 · 等待读取";
    case "paused":
      return "资料尚未读取 · 等待读取，可手动重试";
    case "empty":
      return "资料目录为空";
    case "resources":
      return `${course.documents.length + course.videoLinks.length} 项资料 · ${course.documents.filter((file) => file.supported).length} 份可导入文档`;
    default:
      return "资料尚未读取";
  }
}

function excludedReason(reason: string | null): string {
  return {
    unsupported_file_type: "暂不支持导入此文件类型",
    external_link: "外部链接，暂不导入",
    download_not_allowed: "学习通未开放下载",
    file_too_large: "文件超过导入大小限制",
    source_unavailable: "未取得可下载原件",
  }[reason ?? ""] ?? "暂不支持导入";
}

function statusLabel(status: LearningImportJob["status"]): string {
  return {
    queued: "等待同步",
    reading: "正在读取课程",
    downloading: "正在下载资料",
    parsing: "正在提取知识",
    completed: "导入完成",
    partial_failed: "部分资料失败",
    cancelled: "已取消同步",
    session_expired: "学习通会话过期",
  }[status];
}

function isActiveJob(job: LearningImportJob | null): boolean {
  return Boolean(job && ACTIVE_JOB_STATUSES.has(job.status));
}

function cancelTicket(ticket: LearningLogin | null) {
  if (ticket) {
    // An expired or unreachable ticket must not prevent leaving this screen.
    void learningConnectorApi.cancelLogin(ticket.id).catch(() => {});
  }
}

export default function LearningConnectorDialog({
  open,
  courses,
  onClose,
  onImported,
}: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const activeLoginRef = useRef<LearningLogin | null>(null);
  const pollingRef = useRef<symbol | null>(null);
  const refreshingLoginRef = useRef(false);
  const jobRefreshRef = useRef<symbol | null>(null);
  const completedNoticeRef = useRef<string | null>(null);
  const courseReadRef = useRef<string | null>(null);
  const courseReadControllerRef = useRef<AbortController | null>(null);
  const courseReadQueueRef = useRef<string[]>([]);
  const chapterReadRef = useRef<ChapterReadRequest | null>(null);
  const previewSessionRef = useRef<PreviewSession | null>(null);
  const previewRef = useRef<LearningImportPreview | null>(null);
  const dialogGenerationRef = useRef(0);
  const [phase, setPhase] = useState<Phase>("loading");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [remoteNickname, setRemoteNickname] = useState<string | null>(null);
  const [login, setLogin] = useState<LearningLogin | null>(null);
  const [now, setNow] = useState(Date.now());
  const [preview, setPreview] = useState<LearningImportPreview | null>(null);
  const [previewSource, setPreviewSource] = useState<PreviewSource | null>(null);
  const [courseReadStates, setCourseReadStates] = useState<Record<string, CourseReadState>>({});
  const [courseReadBlocked, setCourseReadBlocked] = useState<string | null>(null);
  const [courseReadHardBlocked, setCourseReadHardBlocked] = useState(false);
  const [chapterReadStates, setChapterReadStates] = useState<Record<string, ChapterReadState>>({});
  const [chapterReadCourse, setChapterReadCourse] = useState<string | null>(null);
  const [selectedCourses, setSelectedCourses] = useState<Set<string>>(
    new Set(),
  );
  const [mappings, setMappings] = useState<
    Record<string, LearningFolderMapping>
  >({});
  const [jobDetail, setJobDetail] = useState<LearningImportDetail | null>(null);
  const [refreshingJob, setRefreshingJob] = useState(false);

  const updateLogin = useCallback((ticket: LearningLogin | null) => {
    activeLoginRef.current = ticket;
    setLogin(ticket);
  }, []);

  const stopCourseReads = useCallback(() => {
    previewSessionRef.current = null;
    courseReadRef.current = null;
    courseReadQueueRef.current = [];
    courseReadControllerRef.current?.abort();
    courseReadControllerRef.current = null;
    const chapterRead = chapterReadRef.current;
    chapterReadRef.current = null;
    chapterRead?.controller?.abort();
    setChapterReadCourse(null);
  }, []);

  const stopJobRefresh = useCallback(() => {
    jobRefreshRef.current = null;
    setRefreshingJob(false);
  }, []);

  const abandonWork = useCallback(() => {
    dialogGenerationRef.current += 1;
    const ticket = activeLoginRef.current;
    activeLoginRef.current = null;
    pollingRef.current = null;
    refreshingLoginRef.current = false;
    jobRefreshRef.current = null;
    stopCourseReads();
    cancelTicket(ticket);
  }, [stopCourseReads]);

  const close = useCallback(() => {
    abandonWork();
    onClose();
  }, [abandonWork, onClose]);

  const reset = useCallback(() => {
    dialogGenerationRef.current += 1;
    stopCourseReads();
    setPhase("loading");
    setBusy(null);
    setError(null);
    setNotice(null);
    setRemoteNickname(null);
    updateLogin(null);
    setPreview(null);
    previewRef.current = null;
    setPreviewSource(null);
    setCourseReadStates({});
    setCourseReadBlocked(null);
    setCourseReadHardBlocked(false);
    setChapterReadStates({});
    setSelectedCourses(new Set());
    setMappings({});
    setJobDetail(null);
    stopJobRefresh();
    pollingRef.current = null;
    refreshingLoginRef.current = false;
    completedNoticeRef.current = null;
  }, [stopCourseReads, stopJobRefresh, updateLogin]);

  const loadStatus = useCallback(async (
    isRequestCurrent?: () => boolean,
    disconnectedNotice?: string,
  ) => {
    const generation = dialogGenerationRef.current;
    const isCurrent = () =>
      dialogGenerationRef.current === generation && (isRequestCurrent?.() ?? true);
    if (!isCurrent()) return;
    setPhase("loading");
    setError(null);
    try {
      const result = await learningConnectorApi.status();
      if (!isCurrent()) return;
      if (!result.enabled) {
        setPhase("disabled");
        return;
      }
      if (result.connection?.status === "connected") {
        setRemoteNickname(result.connection.remoteNickname);
        setPhase("connected");
        return;
      }
      setRemoteNickname(null);
      setPhase("disconnected");
      if (disconnectedNotice) setNotice(disconnectedNotice);
    } catch (caught) {
      if (!isCurrent()) return;
      setError(errorMessage(caught));
      // A failed status probe is not the same as "not connected". Falling
      // through to 未连接 used to render a QR button that could only fail.
      setPhase("unreachable");
    }
  }, []);

  const recoverLogin = useCallback(async (isCurrent: () => boolean) => {
    if (!isCurrent()) return;
    // A one-time ticket can disappear after a successful login even when its
    // response never reaches this dialog. The durable connection is authoritative.
    updateLogin(null);
    setNotice(null);
    await loadStatus(isCurrent, "二维码已失效，请重新生成。");
  }, [loadStatus, updateLogin]);

  const reloadStatus = useCallback(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!open) return;
    reset();
    void loadStatus();
    return abandonWork;
  }, [open, reset, loadStatus, abandonWork]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      closeButtonRef.current?.focus();
    }
  }, [open, phase]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], details > summary, [tabindex]',
      )).filter((control) => {
        if (control.matches(":disabled, [tabindex='-1']") || control.closest("[hidden]")) return false;
        const collapsed = control.closest("details:not([open])");
        return !collapsed || control === collapsed.querySelector("summary");
      });
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!focusable.some((control) => control === active) ||
        (event.shiftKey ? active === first : active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [close, open]);

  useEffect(() => {
    if (!open || phase !== "qr") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, phase]);

  const pauseCourseQueue = useCallback((session: PreviewSession, caught: unknown) => {
    const scope = readFailureScope(caught);
    if (scope === "course") return;
    session.blocked = scope === "blocked";
    session.paused = scope === "paused";
    courseReadQueueRef.current = [];
    setCourseReadBlocked(errorMessage(caught));
    setCourseReadHardBlocked(session.blocked);
    if (session.paused) {
      setCourseReadStates((current) => Object.fromEntries(Object.entries(current).map(([id, state]) => [
        id, state.status === "pending" ? { status: "paused" } : state,
      ])));
    }
  }, []);

  const loadCourseDocuments = useCallback(
    async (courseId: string, manual = false): Promise<void> => {
      const session = previewSessionRef.current;
      if (!session || session.source !== "remote" || session.blocked || chapterReadRef.current) return;
      if (session.paused) {
        if (!manual) return;
        session.paused = false;
        setCourseReadBlocked(null);
      }
      const readKey = `${session.id}:${courseId}`;
      if (courseReadRef.current) {
        if (courseReadRef.current !== readKey && !courseReadQueueRef.current.includes(courseId)) {
          courseReadQueueRef.current.push(courseId);
          setCourseReadStates((current) => ({ ...current, [courseId]: { status: "pending" } }));
        }
        return;
      }
      const controller = new AbortController();
      courseReadControllerRef.current = controller;
      courseReadRef.current = readKey;
      setCourseReadStates((current) => ({ ...current, [courseId]: { status: "reading" } }));
      const isCurrent = () =>
        previewSessionRef.current === session && courseReadRef.current === readKey;
      try {
        const updated = await boundedContentRead(
          (signal) => learningConnectorApi.loadCourseDocuments(session.id, courseId, signal), controller,
        );
        if (!isCurrent()) return;
        const course = updated.courses.find((item) => item.id === courseId);
        if (updated.id !== session.id || !course) {
          throw new ApiError("invalid_preview", 409);
        }
        if (course.contentsLoaded === false) {
          throw new ApiError("incomplete_course_read", 502);
        }
        const current = previewRef.current;
        const refreshed = {
          ...updated,
          courses: updated.courses.map((item) => ({
            ...item,
            contentsLoaded: item.id === courseId
              ? item.contentsLoaded ?? true
              : item.contentsLoaded ?? current?.courses.find((previous) => previous.id === item.id)?.contentsLoaded,
          })),
        };
        previewRef.current = refreshed;
        setPreview(refreshed);
        setCourseReadStates((states) => ({
          ...states,
          [courseId]: { status: course.documents.length + course.videoLinks.length ? "resources" : "empty" },
        }));
      } catch (caught) {
        if (!isCurrent()) return;
        const message = errorMessage(caught);
        setCourseReadStates((current) => ({ ...current, [courseId]: { status: "failed", error: message } }));
        pauseCourseQueue(session, caught);
      } finally {
        if (isCurrent()) {
          courseReadRef.current = null;
          courseReadControllerRef.current = null;
          const nextCourse = !session.blocked && !session.paused ? courseReadQueueRef.current.shift() : undefined;
          if (nextCourse) void loadCourseDocuments(nextCourse);
        }
      }
    },
    [pauseCourseQueue],
  );

  const pauseChapterRead = useCallback(() => {
    const active = chapterReadRef.current;
    if (!active) return;
    chapterReadRef.current = null;
    active.controller?.abort();
    setChapterReadCourse(null);
    setChapterReadStates((current) => ({ ...current, [active.courseId]: { status: "paused" } }));
  }, []);

  const loadCourseChapters = useCallback(async (courseId: string): Promise<void> => {
    const session = previewSessionRef.current;
    if (!session || session.source !== "remote" || session.blocked || chapterReadRef.current ||
      courseReadRef.current || courseReadQueueRef.current.length) return;
    if (session.paused) {
      session.paused = false;
      setCourseReadBlocked(null);
    }
    const read: ChapterReadRequest = { courseId, controller: null };
    chapterReadRef.current = read;
    setChapterReadCourse(courseId);
    setChapterReadStates((current) => ({ ...current, [courseId]: { status: "reading" } }));
    const isCurrent = () => previewSessionRef.current === session && chapterReadRef.current === read;
    try {
      while (isCurrent()) {
        const previous = previewRef.current?.courses.find((course) => course.id === courseId);
        const previousOffset = previous?.chaptersRead ?? 0;
        const controller = new AbortController();
        read.controller = controller;
        const updated = await boundedContentRead(
          (signal) => learningConnectorApi.loadCourseChapters(session.id, courseId, signal), controller,
        );
        if (!isCurrent()) return;
        const course = updated.courses.find((item) => item.id === courseId);
        if (updated.id !== session.id || !course ||
          !Number.isInteger(course.chaptersRead) || !Number.isInteger(course.chaptersTotal) ||
          course.chaptersRead! < previousOffset || course.chaptersRead! > course.chaptersTotal! ||
          course.chaptersTotal! < 0 ||
          (course.chaptersNextOffset !== null && (
            course.chaptersNextOffset !== course.chaptersRead ||
            course.chaptersRead! >= course.chaptersTotal!
          )) || (course.chaptersNextOffset === null && course.chaptersRead !== course.chaptersTotal)) {
          throw new ApiError("invalid_preview", 409);
        }
        if (course.chaptersNextOffset !== null && course.chaptersRead === previousOffset) {
          throw new ApiError("upstream_changed", 502);
        }
        previewRef.current = updated;
        setPreview(updated);
        if (course.chaptersNextOffset === null) {
          setChapterReadStates((current) => {
            const next = { ...current };
            delete next[courseId];
            return next;
          });
          return;
        }
      }
    } catch (caught) {
      if (!isCurrent()) return;
      setChapterReadStates((current) => ({
        ...current, [courseId]: { status: "failed", error: errorMessage(caught) },
      }));
      pauseCourseQueue(session, caught);
    } finally {
      if (isCurrent()) {
        chapterReadRef.current = null;
        setChapterReadCourse(null);
      }
    }
  }, [pauseCourseQueue]);

  const openPreview = useCallback(
    (result: LearningImportPreview, source: PreviewSource) => {
      stopCourseReads();
      previewSessionRef.current = { id: result.id, source, blocked: false };
      previewRef.current = result;
      setPreview(result);
      setPreviewSource(source);
      setCourseReadBlocked(null);
      setCourseReadHardBlocked(false);
      setChapterReadStates({});
      setCourseReadStates(Object.fromEntries(result.courses.map((course) => [
        course.id,
        { status: source === "remote" ? "pending" : course.documents.length + course.videoLinks.length ? "resources" : "empty" } satisfies CourseReadState,
      ])));
      const initialMappings: Record<string, LearningFolderMapping> = {};
      for (const course of result.courses) {
        const existing = courses.find((item) => item.title === course.title);
        initialMappings[course.id] = existing
          ? {
              previewCourseId: course.id,
              mode: "merge",
              targetCourseId: existing.id,
            }
          : {
              previewCourseId: course.id,
              mode: "new",
              folderTitle: course.title,
            };
      }
      setSelectedCourses(new Set());
      setMappings(initialMappings);
      setPhase("preview");
      if (!result.courses.length) {
        setNotice("没有找到可导入的课程资料。");
      } else {
        setNotice(`已发现 ${result.courses.length} 门课程，请选择要导入的内容。`);
      }
      if (source === "remote") {
        courseReadQueueRef.current = result.courses.map((course) => course.id);
        const firstCourse = courseReadQueueRef.current.shift();
        if (firstCourse) void loadCourseDocuments(firstCourse);
      }
    },
    [courses, loadCourseDocuments, stopCourseReads],
  );

  const loadPreview = useCallback(async () => {
    const generation = dialogGenerationRef.current;
    setBusy("preview");
    setError(null);
    setNotice("正在读取课程和资料目录…");
    try {
      const result = await learningConnectorApi.createPreview();
      if (dialogGenerationRef.current !== generation) return;
      openPreview(result, "remote");
    } catch (caught) {
      if (dialogGenerationRef.current !== generation) return;
      setError(errorMessage(caught));
      setNotice(null);
      setPhase("connected");
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  }, [openPreview]);

  const pollLogin = useCallback(async () => {
    if (!login || activeLoginRef.current !== login || pollingRef.current || refreshingLoginRef.current) return;
    const generation = dialogGenerationRef.current;
    const request = Symbol();
    pollingRef.current = request;
    const isCurrent = () =>
      dialogGenerationRef.current === generation && pollingRef.current === request;
    try {
      const result = await learningConnectorApi.pollLogin(login.id);
      if (!isCurrent()) return;
      if (result.status === "connected") {
        setRemoteNickname(result.remoteNickname);
        updateLogin(null);
        setPhase("connected");
        setNotice("学习通连接成功，正在读取课程…");
        await loadPreview();
        return;
      }
      if (result.status === "confirming") {
        setError(null);
        setNotice(
          result.remoteNickname
            ? `${result.remoteNickname} 已在学习通确认，等待登录完成…`
            : "已扫码，请在学习通 App 中点击确认。",
        );
        return;
      }
      if (result.status === "pending") {
        setError(result.message ? ERROR_MESSAGES[result.message] ?? null : null);
        setNotice("等待使用学习通 App 扫码…");
        return;
      }
      const reason = result.message ?? result.status;
      if (["login_not_found", "login_expired", "expired"].includes(reason)) {
        await recoverLogin(isCurrent);
        return;
      }
      updateLogin(null);
      setPhase("disconnected");
      setNotice(null);
      setError(
        ERROR_MESSAGES[reason] ?? "扫码未完成，请重新生成二维码。",
      );
    } catch (caught) {
      if (!isCurrent()) return;
      // A vanished login surfaces as a thrown ApiError, not as a status field.
      const code = caught instanceof ApiError ? caught.message : null;
      if (code === "login_not_found" || code === "login_expired") {
        await recoverLogin(isCurrent);
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      if (isCurrent()) pollingRef.current = null;
    }
  }, [loadPreview, login, recoverLogin, updateLogin]);

  useEffect(() => {
    if (!open || phase !== "qr" || !login) return;
    void pollLogin();
    const timer = window.setInterval(() => {
      void pollLogin();
    }, LOGIN_POLL_MS);
    return () => window.clearInterval(timer);
  }, [login, open, phase, pollLogin]);

  const refreshJob = useCallback(async (jobId: string) => {
    if (jobRefreshRef.current) return;
    const generation = dialogGenerationRef.current;
    const request = Symbol();
    jobRefreshRef.current = request;
    setRefreshingJob(true);
    const isCurrent = () => dialogGenerationRef.current === generation && jobRefreshRef.current === request;
    try {
      const detail = await learningConnectorApi.getImport(jobId);
      if (!isCurrent()) return;
      setJobDetail(detail);
      setError(
        detail.job.errorMessage && detail.job.status !== "completed"
          ? detail.job.errorMessage
          : null,
      );
      if (
        detail.job.status === "completed" &&
        completedNoticeRef.current !== jobId
      ) {
        completedNoticeRef.current = jobId;
        setNotice("导入完成，资料已进入个人知识库。");
        onImported();
      }
    } catch (caught) {
      if (isCurrent()) setError(errorMessage(caught));
    } finally {
      if (isCurrent()) stopJobRefresh();
    }
  }, [onImported, stopJobRefresh]);

  useEffect(() => {
    const job = jobDetail?.job;
    if (!open || phase !== "progress" || !job || !isActiveJob(job) || busy) return;
    void refreshJob(job.id);
    const timer = window.setInterval(() => {
      void refreshJob(job.id);
    }, JOB_POLL_MS);
    return () => window.clearInterval(timer);
  }, [jobDetail?.job?.id, jobDetail?.job?.status, busy, open, phase, refreshJob]);

  const startLogin = async () => {
    if (busy) return;
    const generation = dialogGenerationRef.current;
    setBusy("login");
    setError(null);
    setNotice("正在向学习通申请一次性登录二维码…");
    try {
      const started = await learningConnectorApi.startLogin();
      if (dialogGenerationRef.current !== generation) {
        cancelTicket(started);
        return;
      }
      updateLogin(started);
      setPhase("qr");
      setNow(Date.now());
      setNotice("请使用学习通 App 扫描二维码。");
    } catch (caught) {
      if (dialogGenerationRef.current !== generation) return;
      setError(errorMessage(caught));
      setNotice(null);
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  };

  const uploadZip = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    const generation = dialogGenerationRef.current;
    setBusy("zip");
    setError(null);
    setNotice(`正在检查 ZIP 资料包《${file.name}》…`);
    try {
      const result = await learningConnectorApi.previewZip(file);
      if (dialogGenerationRef.current !== generation) return;
      openPreview(result, "zip");
    } catch (caught) {
      if (dialogGenerationRef.current !== generation) return;
      setError(errorMessage(caught));
      setNotice(null);
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  };

  const refreshLogin = async () => {
    if (!login || busy || refreshingLoginRef.current) return;
    const generation = dialogGenerationRef.current;
    refreshingLoginRef.current = true;
    pollingRef.current = null;
    const isCurrent = () =>
      dialogGenerationRef.current === generation && refreshingLoginRef.current;
    setBusy("login-refresh");
    setError(null);
    try {
      const refreshed = await learningConnectorApi.refreshLogin(login.id);
      if (!isCurrent()) return;
      updateLogin(refreshed);
      setNow(Date.now());
      setNotice("二维码已刷新，旧二维码立即失效。");
    } catch (caught) {
      if (!isCurrent()) return;
      if (caught instanceof ApiError && ["login_expired", "login_not_found"].includes(caught.message)) {
        await recoverLogin(isCurrent);
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      if (isCurrent()) {
        refreshingLoginRef.current = false;
        setBusy(null);
      }
    }
  };

  const disconnect = async () => {
    if (busy) return;
    if (!window.confirm("断开后会删除知序保存的学习通会话，已导入资料仍会保留。继续吗？")) {
      return;
    }
    const generation = dialogGenerationRef.current;
    setBusy("disconnect");
    setError(null);
    try {
      await learningConnectorApi.disconnect();
      if (dialogGenerationRef.current !== generation) return;
      setRemoteNickname(null);
      setPhase("disconnected");
      setNotice("学习通连接已断开，会话已删除。");
    } catch (caught) {
      if (dialogGenerationRef.current === generation) setError(errorMessage(caught));
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  };

  const leaveQr = () => {
    abandonWork();
    updateLogin(null);
    setBusy(null);
    setError(null);
    setNotice(null);
    setPhase("disconnected");
  };

  const toggleCourse = (courseId: string) => {
    setSelectedCourses((current) => {
      const next = new Set(current);
      if (next.has(courseId)) next.delete(courseId);
      else next.add(courseId);
      return next;
    });
    setError(null);
  };

  const toggleAll = () => {
    if (!preview) return;
    const importable = preview.courses
      .filter(hasImportableContents)
      .map((course) => course.id);
    setSelectedCourses((current) =>
      current.size === importable.length ? new Set() : new Set(importable),
    );
    setError(null);
  };

  const goToMapping = () => {
    if (!selectedCourses.size) {
      setError("请至少选择一门课程。");
      return;
    }
    setError(null);
    setPhase("mapping");
    setNotice("确认每门课程要新建文件夹还是合并到已有文件夹。");
  };

  const updateMapping = (
    courseId: string,
    patch: Partial<LearningFolderMapping>,
  ) => {
    setMappings((current) => ({
      ...current,
      [courseId]: {
        ...current[courseId],
        ...patch,
        previewCourseId: courseId,
      },
    }));
  };

  const toggleDocument = (course: LearningPreviewCourse, fileId: string) => {
    setMappings((current) => {
      const mapping = current[course.id];
      const selected = new Set(selectedDocumentIds(course, mapping));
      if (selected.has(fileId)) selected.delete(fileId);
      else selected.add(fileId);
      return { ...current, [course.id]: { ...mapping, selectedDocumentIds: [...selected] } };
    });
    setError(null);
  };

  const startImport = async () => {
    if (!preview || busy || courseReadRef.current || chapterReadRef.current || courseReadQueueRef.current.length || courseReadBlocked || importSelectionError) return;
    const generation = dialogGenerationRef.current;
    const selectedMappings = preview.courses
      .filter((course) => selectedCourses.has(course.id))
      .map((course) => {
        const mapping = mappings[course.id];
        return mapping?.selectedDocumentIds === undefined
          ? mapping
          : { ...mapping, selectedDocumentIds: selectedDocumentIds(course, mapping) };
      })
      .filter(Boolean);
    if (
      selectedMappings.some(
        (mapping) =>
          mapping.mode === "merge" && !mapping.targetCourseId?.trim(),
      )
    ) {
      setError("合并模式的课程必须选择一个已有文件夹。");
      return;
    }
    setBusy("import");
    setError(null);
    setNotice("正在创建后台同步任务…");
    try {
      const job = await learningConnectorApi.createImport(
        preview.id,
        selectedMappings,
      );
      if (dialogGenerationRef.current !== generation) return;
      setJobDetail({ job, items: [] });
      setPhase("progress");
      setNotice(`同步任务已启动，共 ${job.totalItems} 项。`);
    } catch (caught) {
      if (dialogGenerationRef.current !== generation) return;
      if (previewSource === "remote" && caught instanceof ApiError && caught.message === "session_expired") {
        stopCourseReads();
        await loadStatus();
        if (dialogGenerationRef.current !== generation) return;
      }
      setError(errorMessage(caught));
      setNotice(null);
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  };

  const cancelImport = async () => {
    if (!jobDetail || busy) return;
    const generation = dialogGenerationRef.current;
    stopJobRefresh();
    setBusy("job-cancel");
    setError(null);
    try {
      const job = await learningConnectorApi.cancelImport(jobDetail.job.id);
      if (dialogGenerationRef.current !== generation) return;
      setJobDetail((current) => (current ? { ...current, job } : current));
      setNotice("同步任务已取消，已完成资料会保留。");
    } catch (caught) {
      if (dialogGenerationRef.current === generation) setError(errorMessage(caught));
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  };

  const retryImport = async () => {
    if (!jobDetail || busy) return;
    const generation = dialogGenerationRef.current;
    stopJobRefresh();
    setBusy("job-retry");
    setError(null);
    try {
      const job = await learningConnectorApi.retryImport(jobDetail.job.id);
      if (dialogGenerationRef.current !== generation) return;
      setJobDetail((current) => (current ? { ...current, job } : current));
      setNotice("失败项已重新加入同步队列。");
    } catch (caught) {
      if (dialogGenerationRef.current === generation) setError(errorMessage(caught));
    } finally {
      if (dialogGenerationRef.current === generation) setBusy(null);
    }
  };

  const qrSeconds = login
    ? Math.max(
        0,
        Math.ceil((new Date(login.expiresAt).valueOf() - now) / 1000),
      )
    : 0;
  const selectedPreviewCourses = useMemo(
    () =>
      preview?.courses.filter((course) => selectedCourses.has(course.id)) ?? [],
    [preview, selectedCourses],
  );
  const selectionNeedsRefresh = previewSource === "remote" && selectedPreviewCourses.some((course) => {
    if (mappings[course.id]?.mode === "skip") return false;
    const status = courseReadStates[course.id]?.status;
    return status !== "empty" && status !== "resources";
  });
  const selectionHasImportableData = selectedPreviewCourses.some((course) => {
    const mapping = mappings[course.id];
    return mapping && mapping.mode !== "skip" &&
      (selectedDocumentIds(course, mapping).length > 0 || includesVideoLinks(course, mapping));
  });
  const selectionHasAvailableData = selectedPreviewCourses.some((course) =>
    mappings[course.id]?.mode !== "skip" && hasImportableContents(course),
  );
  const importSelectionError = selectionNeedsRefresh
    ? "所选课程尚未取得最新资料，请重试，或返回上一步取消选择。"
    : !selectionHasImportableData
      ? selectionHasAvailableData
        ? "没有选中可导入的文档或视频链接，请返回上一步调整选择。"
        : "所选课程当前没有可导入的文档或视频链接，请返回上一步重新选择。"
      : null;
  const job = jobDetail?.job ?? null;
  const readStates = Object.values(courseReadStates);
  const readSuccessCount = readStates.filter((read) => read.status === "empty" || read.status === "resources").length;
  const importableDocumentCount = preview?.courses.reduce(
    (total, course) => total + course.documents.filter((file) => file.supported).length, 0,
  ) ?? 0;
  const failedCourseIds = preview?.courses
    .filter((course) => courseReadStates[course.id]?.status === "failed")
    .map((course) => course.id) ?? [];
  const materialsInProgress = readStates.some((read) => read.status === "pending" || read.status === "reading");
  const readsInProgress = materialsInProgress || Boolean(chapterReadCourse);
  const retryCourseReads = (failedOnly: boolean) => {
    if (busy || courseReadBlocked || chapterReadRef.current || previewSource !== "remote" || !preview) return;
    const courseIds = failedOnly ? failedCourseIds : preview.courses.map((course) => course.id);
    for (const id of courseIds) void loadCourseDocuments(id);
  };

  const chapterControls = (course: LearningPreviewCourse) => {
    if (previewSource !== "remote") return null;
    const state = chapterReadStates[course.id];
    const active = chapterReadCourse === course.id;
    const known = course.chaptersTotal != null;
    const complete = known && course.chaptersNextOffset === null && course.chaptersRead === course.chaptersTotal;
    const started = (course.chaptersRead ?? 0) > 0 || state?.status === "paused" || state?.status === "failed";
    return (
      <div className="learning-chapter-actions">
        {known ? <p role="status">已读取 {course.chaptersRead ?? 0} / {course.chaptersTotal} 章</p> : null}
        {complete ? (
          <p>{course.chaptersTotal === 0 ? "暂无章节，章节附件已读取完整" : "章节附件已读取完整"}</p>
        ) : (
          <button
            className="text-button"
            type="button"
            onClick={() => void loadCourseChapters(course.id)}
            disabled={Boolean(busy) || courseReadHardBlocked || materialsInProgress || Boolean(chapterReadCourse)}
          >
            {active ? <LoaderCircle className="spin" size={14} /> : <FolderInput size={14} />}
            {active ? "正在读取章节附件" : started ? "继续读取章节附件" : "读取章节附件"}
          </button>
        )}
        {active ? <button className="text-button" type="button" onClick={pauseChapterRead}>暂停章节读取</button> : null}
        {state?.status === "paused" ? <p>章节读取已暂停，已读附件保留。</p> : null}
        {state?.error ? <p className="learning-inline-error" role="alert">{state.error}</p> : null}
      </div>
    );
  };

  if (!open) return null;

  return (
    <div className="capture-backdrop learning-connector-backdrop" role="presentation">
      <section
        ref={dialogRef}
        className="capture-dialog learning-connector-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="learning-connector-title"
      >
        <header className="capture-header learning-connector-header">
          <div>
            <span className="eyebrow">LEARNING PLATFORM CONNECTOR</span>
            <h2 id="learning-connector-title">从学习通导入课程资料</h2>
          </div>
          <button
            ref={closeButtonRef}
            className="capture-close"
            aria-label="关闭学习通导入"
            onClick={close}
            type="button"
          >
            <X size={19} />
          </button>
        </header>

        <p className="learning-connector-intro">
          使用你自己的学习通账号，在学习通 App 扫码确认。知序不会获取或保存你的学习通密码。
        </p>

        <div className="learning-privacy-note">
          <ShieldCheck size={18} />
          <span>
            仅导入本人有权限下载的资料；会话最多保留 24 小时，可随时断开。
          </span>
        </div>

        {notice ? (
          <div className="knowledge-notice" role="status">
            {notice}
          </div>
        ) : null}
        {error ? (
          <div className="error-panel learning-connector-error" role="alert">
            <AlertCircle size={18} />
            <p>{error}</p>
          </div>
        ) : null}
        {previewSource === "remote" && preview && (phase === "preview" || phase === "mapping") ? (
          <div className="learning-state-actions">
            <p role="status" aria-live="polite">
              {courseReadBlocked
                ? `读取已暂停：${courseReadBlocked}`
                : `${readsInProgress ? "读取中 · " : ""}已处理 ${readSuccessCount + failedCourseIds.length} / ${preview.courses.length} 门 · 成功 ${readSuccessCount} 门 · 失败 ${failedCourseIds.length} 门`}
            </p>
            {!courseReadBlocked && (failedCourseIds.length > 0 || !readsInProgress) ? (
              <button
                className="text-button"
                onClick={() => retryCourseReads(failedCourseIds.length > 0)}
                disabled={Boolean(busy)}
                type="button"
              >
                <RefreshCw size={14} />
                {failedCourseIds.length ? "重试失败课程" : "刷新全部资料"}
              </button>
            ) : null}
          </div>
        ) : null}
        <input
          ref={zipInputRef}
          className="learning-hidden-file-input"
          aria-label="选择 ZIP 资料包"
          tabIndex={-1}
          type="file"
          accept=".zip,application/zip"
          onChange={(event) => void uploadZip(event)}
        />

        {phase === "loading" ? (
          <div className="loading-panel">
            <LoaderCircle className="spin" size={20} />
            正在检查学习通连接状态
          </div>
        ) : null}

        {phase === "disabled" ? (
          <div className="learning-state-card">
            <span className="learning-state-icon">
              <Unplug size={30} />
            </span>
            <h3>学习通在线连接未开启</h3>
            <p>
              在线扫码需要服务器开启学习通连接器并配置加密密钥。
              不影响使用：把学习通的课程资料下载成 ZIP 压缩包，同样可以导入知识库。
            </p>
            <ol className="learning-zip-steps">
              <li>在学习通里打开课程，把要用的文档下载到电脑</li>
              <li>按课程建文件夹，把文档放进去，整体压缩成 ZIP</li>
              <li>点下面的按钮选择这个 ZIP，预览后即可导入</li>
            </ol>
            <button
              className="primary-button"
              onClick={() => zipInputRef.current?.click()}
              disabled={Boolean(busy)}
              type="button"
            >
              {busy === "zip" ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <FolderInput size={17} />
              )}
              {busy === "zip" ? "正在检查资料包" : "选择 ZIP 资料包"}
            </button>
          </div>
        ) : null}

        {phase === "unreachable" ? (
          <div className="learning-state-card">
            <span className="learning-state-icon warn">
              <AlertCircle size={28} />
            </span>
            <h3>暂时读不到连接器状态</h3>
            <p>
              可能是网络中断或服务正在重启。学习通扫码依赖后端连接器，
              状态不可用时无法生成二维码。
            </p>
            {error ? (
              <p className="learning-inline-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="learning-state-actions">
              <button
                className="primary-button"
                onClick={() => void reloadStatus()}
                disabled={Boolean(busy)}
              >
                <RefreshCw size={17} />
                重新检查
              </button>
              <button
                className="secondary-button"
                onClick={() => zipInputRef.current?.click()}
                disabled={Boolean(busy)}
                type="button"
              >
                {busy === "zip" ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <FolderInput size={17} />
                )}
                {busy === "zip" ? "正在检查资料包" : "改用 ZIP 资料包"}
              </button>
            </div>
          </div>
        ) : null}

        {phase === "disconnected" ? (
          <div className="learning-state-card">
            <span className="learning-state-icon">
              <QrCode size={30} />
            </span>
            <h3>邀请学习通扫码授权</h3>
            <p>
              点击生成一次性二维码，再使用学习通 App 扫码并确认登录。
            </p>
            <div className="learning-state-actions">
              <button
                className="primary-button"
                onClick={() => void startLogin()}
                disabled={Boolean(busy)}
              >
                {busy === "login" ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <QrCode size={17} />
                )}
                {busy === "login" ? "正在生成二维码" : "生成学习通二维码"}
              </button>
              <button
                className="secondary-button"
                onClick={() => zipInputRef.current?.click()}
                disabled={Boolean(busy)}
                type="button"
              >
                {busy === "zip" ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <FolderInput size={17} />
                )}
                {busy === "zip" ? "正在检查资料包" : "导入 ZIP 资料包"}
              </button>
            </div>
          </div>
        ) : null}

        {phase === "connected" ? (
          <div className="learning-state-card">
            <span className="learning-state-icon success">
              <Check size={28} />
            </span>
            <h3>
              {remoteNickname
                ? `已连接：${remoteNickname}`
                : "学习通连接成功"}
            </h3>
            <p>读取课程目录后可预览文件，再选择要导入的知识文件夹。</p>
            <div className="learning-state-actions">
              <button
                className="primary-button"
                onClick={() => void loadPreview()}
                disabled={Boolean(busy)}
              >
                {busy === "preview" ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <FolderInput size={17} />
                )}
                {busy === "preview" ? "正在读取课程" : "读取课程资料"}
              </button>
              <button
                className="text-button"
                onClick={() => void disconnect()}
                disabled={Boolean(busy)}
              >
                {busy === "disconnect" ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <Unplug size={16} />
                )}
                断开学习通
              </button>
              <button
                className="secondary-button"
                onClick={() => zipInputRef.current?.click()}
                disabled={Boolean(busy)}
                type="button"
              >
                {busy === "zip" ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <FolderInput size={16} />
                )}
                导入 ZIP 资料包
              </button>
            </div>
          </div>
        ) : null}

        {phase === "qr" && login ? (
          <div className="learning-qr-layout">
            <div className="learning-qr-card">
              <img
                src={learningConnectorApi.qrUrl(login.id, login.revision)}
                alt="学习通扫码登录二维码"
                width={240}
                height={240}
              />
              <strong>
                {qrSeconds > 0
                  ? `二维码 ${Math.floor(qrSeconds / 60)
                      .toString()
                      .padStart(2, "0")}:${(qrSeconds % 60)
                      .toString()
                      .padStart(2, "0")} 后失效`
                  : "二维码已失效"}
              </strong>
            </div>
            <div className="learning-qr-instructions">
              <h3>打开学习通 App</h3>
              <ol>
                <li>点击首页右上角扫一扫</li>
                <li>扫描此处的二维码；若知序在同一部手机上打开，可用电脑打开知序来显示二维码。</li>
                <li>在手机上确认登录</li>
              </ol>
              <p>二维码仅绑定当前知序账号，不会在其他账号间复用。</p>
              <div className="learning-state-actions">
                <button
                  className="secondary-button"
                  onClick={() => void refreshLogin()}
                  disabled={Boolean(busy)}
                >
                  {busy === "login-refresh" ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : (
                    <RefreshCw size={16} />
                  )}
                  刷新二维码
                </button>
                <button
                  className="text-button"
                  onClick={() => void pollLogin()}
                  disabled={Boolean(busy) || Boolean(pollingRef.current)}
                >
                  {pollingRef.current ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : null}
                  刷新扫码状态
                </button>
                <button className="text-button" onClick={leaveQr} type="button">
                  <ArrowLeft size={16} />
                  取消扫码，返回
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {phase === "preview" && preview ? (
          <div className="learning-preview">
            <div className="learning-step-heading">
              <div>
                <span className="eyebrow">STEP 1 / COURSE PREVIEW</span>
                <h3>选择要导入的课程</h3>
                <p>
                  {readSuccessCount} / {preview.courses.length} 门资料已读取 ·{" "}
                  {importableDocumentCount} 份可导入文档 · {preview.totalVideoLinks}{" "}
                  个视频链接 · 预计 {formatBytes(preview.totalBytes)}
                </p>
                <p>选中课程后可展开文件清单，取消勾选不需要的文档。视频只能保存链接笔记。</p>
                {previewSource === "remote" ? <p>资料目录与章节附件分别读取。确认导入后，可在资料页查看原文和图片。</p> : null}
              </div>
              <button
                className="text-button"
                onClick={toggleAll}
                type="button"
              >
                {selectedCourses.size ? "取消全选" : "全选文档"}
              </button>
            </div>
            <div className="learning-course-list">
              {preview.courses.map((course) => {
                const importable = hasImportableContents(course);
                const read = courseReadStates[course.id];
                const loaded = read?.status === "empty" || read?.status === "resources";
                const selected = selectedCourses.has(course.id);
                const mapping = mappings[course.id];
                const selectedFiles = new Set(selectedDocumentIds(course, mapping));
                return (
                  <article
                    className="learning-course-option"
                    key={course.id}
                  >
                    <label>
                      <input
                        type="checkbox"
                        aria-label={`选择课程 ${course.title}`}
                        checked={selected}
                        disabled={!importable && !selected}
                        onChange={() => toggleCourse(course.id)}
                      />
                      <span>
                        <strong>{course.title}</strong>
                        <small>
                          {course.teacher || "教师信息待获取"} ·{" "}
                          {courseReadLabel(course, read)}
                          {course.videoLinks.length
                            ? ` · ${course.videoLinks.length} 个视频链接`
                            : ""}
                        </small>
                        {read?.error ? (
                          <small className="learning-inline-error" role="alert">{read.error}</small>
                        ) : null}
                      </span>
                    </label>
                    <details onToggle={(event) => {
                      if (event.currentTarget.open && previewSource === "remote" && read?.status === "pending") {
                        void loadCourseDocuments(course.id);
                      }
                    }}>
                      <summary>查看文件清单</summary>
                      <ul>
                        {course.documents.map((file) => (
                          <li key={file.id}>
                            {selected && file.supported ? (
                              <label className="learning-file-option">
                                <input
                                  type="checkbox"
                                  aria-label={`导入文件 ${file.name}`}
                                  checked={selectedFiles.has(file.id)}
                                  onChange={() => toggleDocument(course, file.id)}
                                />
                                <span>{file.name}</span>
                              </label>
                            ) : <span>{file.name}</span>}
                            <small>
                              {file.source === "chapter" ? "章节附件 · " : ""}
                              {file.supported
                                ? formatBytes(file.sizeBytes)
                                : `${file.sizeBytes ? `${formatBytes(file.sizeBytes)} · ` : ""}${excludedReason(file.excludedReason)}`}
                            </small>
                          </li>
                        ))}
                        {selected && course.videoLinks.length > 0 ? (
                          <li>
                            <label className="learning-file-option">
                              <input
                                type="checkbox"
                                checked={includesVideoLinks(course, mapping)}
                                onChange={(event) => updateMapping(course.id, {
                                  includeVideoLinks: event.target.checked,
                                })}
                              />
                              <span>保留视频链接笔记</span>
                            </label>
                          </li>
                        ) : null}
                        {course.videoLinks.map((link) => (
                          <li key={link}>
                            <span>视频链接（不下载）</span>
                            <small>{link}</small>
                          </li>
                        ))}
                        {!course.documents.length &&
                        !course.videoLinks.length ? (
                          <li>
                            <span>{read?.status === "reading" ? "正在读取课程资料…" : read?.status === "failed" ? "课程资料读取失败，请重试" : loaded ? "此课程的资料目录为空" : "课程资料待读取"}</span>
                          </li>
                        ) : null}
                      </ul>
                    </details>
                    {previewSource === "remote" ? <button
                      className="text-button learning-load-docs"
                      onClick={() => void loadCourseDocuments(course.id, true)}
                      disabled={Boolean(busy) || courseReadHardBlocked || Boolean(chapterReadCourse) || read?.status === "reading" || read?.status === "pending"}
                      type="button"
                    >
                      {read?.status === "reading" ? (
                        <>
                          <LoaderCircle className="spin" size={14} />
                          正在读取
                        </>
                      ) : (
                        <>
                          <RefreshCw size={14} />
                          {read?.status === "failed" || read?.status === "paused" ? "重试读取" : read?.status === "pending" ? "等待读取" : loaded ? "刷新资料" : "读取资料"}
                        </>
                      )}
                    </button> : null}
                    {chapterControls(course)}
                  </article>
                );
              })}
            </div>
            <footer className="learning-dialog-actions">
              <button
                className="text-button"
                onClick={() => {
                  stopCourseReads();
                  setNotice(null);
                  if (previewSource === "zip" || courseReadBlocked) void loadStatus();
                  else setPhase("connected");
                }}
                type="button"
              >
                返回
              </button>
              <button
                className="primary-button"
                onClick={goToMapping}
                type="button"
              >
                下一步：设置文件夹
                <ArrowRight size={16} />
              </button>
            </footer>
          </div>
        ) : null}

        {phase === "mapping" && preview ? (
          <div className="learning-preview">
            <div className="learning-step-heading">
              <div>
                <span className="eyebrow">STEP 2 / FOLDER MAPPING</span>
                <h3>资料要放到哪里？</h3>
                <p>每门学习通课程可新建文件夹，或合并到已有文件夹。</p>
              </div>
            </div>
            {importSelectionError ? (
              <p className="learning-inline-error" role="alert">{importSelectionError}</p>
            ) : null}
            <div className="learning-mapping-list">
              {selectedPreviewCourses.map((course) => {
                const mapping = mappings[course.id];
                const read = courseReadStates[course.id];
                return (
                  <div className="learning-mapping-row" key={course.id}>
                    <div>
                      <strong>{course.title}</strong>
                      <div role="status"><small>{courseReadLabel(course, read)}</small></div>
                      {mapping?.mode !== "skip" ? (
                        <small>已选 {selectedDocumentIds(course, mapping).length} 份文档{includesVideoLinks(course, mapping) ? " · 保留视频链接笔记" : ""}</small>
                      ) : null}
                      {read?.error ? (
                        <p className="learning-inline-error" role="alert">{read.error}</p>
                      ) : null}
                      {previewSource === "remote" ? (
                        <button
                          className="text-button"
                          onClick={() => void loadCourseDocuments(course.id, true)}
                          disabled={Boolean(busy) || courseReadHardBlocked || Boolean(chapterReadCourse) || read?.status === "reading" || read?.status === "pending"}
                          type="button"
                        >
                          {read?.status === "reading"
                            ? <LoaderCircle className="spin" size={14} />
                            : <RefreshCw size={14} />}
                          {read?.status === "failed" || read?.status === "paused" ? "重试读取" : read?.status === "reading" ? "正在读取" : read?.status === "pending" ? "等待读取" : "刷新资料"}
                        </button>
                      ) : null}
                      {chapterControls(course)}
                    </div>
                    <select
                      aria-label={`${course.title} 导入方式`}
                      value={mapping?.mode ?? "new"}
                      onChange={(event) =>
                        updateMapping(course.id, {
                          mode: event.target.value as
                            | "new"
                            | "merge"
                            | "skip",
                          targetCourseId:
                            event.target.value === "merge"
                              ? mappings[course.id]?.targetCourseId ??
                                courses[0]?.id ??
                                null
                              : mappings[course.id]?.targetCourseId,
                        })
                      }
                    >
                      <option value="new">新建文件夹</option>
                      <option value="merge" disabled={!courses.length}>
                        合并到已有文件夹
                      </option>
                      <option value="skip">暂不导入</option>
                    </select>
                    {mapping?.mode === "new" ? (
                      <input
                        aria-label={`${course.title} 新文件夹名称`}
                        value={mapping.folderTitle ?? course.title}
                        onChange={(event) =>
                          updateMapping(course.id, {
                            folderTitle: event.target.value,
                          })
                        }
                        maxLength={80}
                      />
                    ) : null}
                    {mapping?.mode === "merge" ? (
                      <select
                        aria-label={`${course.title} 目标文件夹`}
                        value={mapping.targetCourseId ?? ""}
                        onChange={(event) =>
                          updateMapping(course.id, {
                            targetCourseId: event.target.value,
                          })
                        }
                      >
                        <option value="">请选择文件夹</option>
                        {courses.map((target) => (
                          <option value={target.id} key={target.id}>
                            {target.title}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <footer className="learning-dialog-actions">
              <button
                className="text-button"
                onClick={() => setPhase("preview")}
                disabled={busy === "import"}
                type="button"
              >
                上一步
              </button>
              <button
                className="primary-button"
                onClick={() => void startImport()}
                disabled={Boolean(busy) || readsInProgress || Boolean(courseReadBlocked) || Boolean(importSelectionError)}
                type="button"
              >
                {busy === "import" ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <Check size={17} />
                )}
                {busy === "import" ? "正在创建同步任务" : "确认导入"}
              </button>
            </footer>
          </div>
        ) : null}

        {phase === "progress" && job ? (
          <div className="learning-progress">
            <div className="learning-progress-heading">
              <div>
                <span className="eyebrow">STEP 3 / BACKGROUND IMPORT</span>
                <h3>{statusLabel(job.status)}</h3>
                <p>
                  完成 {job.completedItems} · 跳过 {job.skippedItems} · 失败{" "}
                  {job.failedItems} · 共 {job.totalItems}
                </p>
                {isActiveJob(job) ? <p>关闭窗口后会继续同步；如需停止，请选择取消同步。</p> : null}
              </div>
              <strong>{job.progress}%</strong>
            </div>
            <div
              className="learning-progress-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={job.progress}
            >
              <span style={{ width: `${job.progress}%` }} />
            </div>

            <div className="learning-progress-list">
              {jobDetail?.items.map((item) => (
                <div
                  className={`learning-progress-item ${item.status}`}
                  key={item.id}
                >
                  <span>
                    {item.status === "completed" ? (
                      <Check size={16} />
                    ) : item.status === "failed" ? (
                      <AlertCircle size={16} />
                    ) : (
                      <LoaderCircle className="spin" size={16} />
                    )}
                    {item.title}
                  </span>
                  <small>
                    {item.errorMessage ??
                      {
                        queued: "等待处理",
                        downloading: "正在下载",
                        parsing: "正在提取知识",
                        completed: "已导入",
                        skipped: "内容未变化，已跳过",
                        failed: "导入失败",
                      }[item.status]}
                  </small>
                </div>
              ))}
            </div>

            <footer className="learning-dialog-actions">
              {isActiveJob(job) ? (
                <button
                  className="text-button"
                  onClick={() => void cancelImport()}
                  disabled={Boolean(busy)}
                >
                  {busy === "job-cancel" ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : null}
                  取消同步
                </button>
              ) : job.status === "partial_failed" ||
                job.status === "session_expired" ? (
                <button
                  className="secondary-button"
                  onClick={() => void retryImport()}
                  disabled={Boolean(busy)}
                >
                  {busy === "job-retry" ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : (
                    <RefreshCw size={16} />
                  )}
                  重试失败项
                </button>
              ) : (
                <span />
              )}
              <div className="learning-state-actions">
                <button
                  className="text-button"
                  onClick={() => void refreshJob(job.id)}
                  disabled={Boolean(busy) || refreshingJob}
                >
                  {refreshingJob ? (
                    <LoaderCircle className="spin" size={16} />
                  ) : (
                    <RefreshCw size={16} />
                  )}
                  刷新进度
                </button>
                {job.status === "completed" ? (
                  <button
                    className="primary-button"
                    onClick={() => {
                      if (completedNoticeRef.current !== job.id) onImported();
                      close();
                    }}
                    type="button"
                  >
                    查看导入资料
                    <ArrowRight size={16} />
                  </button>
                ) : (
                  <button className="secondary-button" onClick={close} type="button">
                    关闭窗口
                  </button>
                )}
              </div>
            </footer>
          </div>
        ) : null}
      </section>
    </div>
  );
}
