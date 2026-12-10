import {
  ArrowRight,
  BookOpenCheck,
  BrainCircuit,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  FolderKanban,
  GraduationCap,
  Home,
  LayoutGrid,
  LibraryBig,
  LoaderCircle,
  LogOut,
  LockKeyhole,
  Plus,
  Route,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { api, authApi, knowledgeApi, setApiAccount } from "./api";
import { broadcastLogout, clearIdentityCaches, logoutSignalTime } from "./authSession";
import CaptureDialog from "./components/CaptureDialog";
import MotionControl from "./components/MotionControl";
import ThemeControl from "./components/ThemeControl";
import WorkspaceBar from "./components/WorkspaceBar";
import AssetDetailPage from "./pages/AssetDetailPage";
import AssessmentPage from "./pages/AssessmentPage";
import AuthPage from "./pages/AuthPage";
import CourseDetailPage from "./pages/CourseDetailPage";
import CoursesPage from "./pages/CoursesPage";
import KnowledgeDashboardPage from "./pages/KnowledgeDashboardPage";
import KnowledgePage from "./pages/KnowledgePage";
import PathPage from "./pages/PathPage";
import ProfilePage from "./pages/ProfilePage";
import StudioPage from "./pages/StudioPage";
import TutorPage from "./pages/TutorPage";
import type {
  AssetDetail,
  AuthContext,
  Course,
  CourseInput,
  KnowledgeOverview,
  Learner,
  LearnerProfile,
  ProfileUpdate,
} from "./types";
import {
  clearWorkspace,
  createDefaultWorkspace,
  deriveNextAction,
  loadWorkspace,
  saveWorkspace,
  type NextAction,
  type WorkspaceState,
  type WorkspaceTarget,
  workspaceStorageKey,
} from "./workspace";
import { useMotionPreference } from "./useMotionPreference";
import { useThemePreference } from "./useThemePreference";

type AppTarget = WorkspaceTarget | "courses" | "knowledge";

type ReturnPosition = { scrollY: number; opener?: HTMLElement; openerId?: string };
type FolderCreateOrigin = {
  page: AppTarget;
  folderId: string | null;
  assetId: string | null;
  capture: boolean;
  position: ReturnPosition;
};

function rememberPosition(opener?: HTMLElement, openerId?: string): ReturnPosition {
  return { scrollY: window.scrollY, opener, openerId };
}

function targetFromLocation(): AppTarget {
  const value = window.location.hash.replace(/^#/, "");
  return value === "profile"
    || value === "studio"
    || value === "path"
    || value === "tutor"
    || value === "assessment"
    || value === "courses"
    || value === "knowledge"
    ? value
    : "home";
}

function replaceLocationTarget(target: AppTarget): void {
  const url = new URL(window.location.href);
  url.hash = target === "home" ? "" : target;
  window.history.replaceState(null, "", url);
}

function pushLocationTarget(target: AppTarget): void {
  if (targetFromLocation() === target) return;
  const url = new URL(window.location.href);
  url.hash = target === "home" ? "" : target;
  window.history.pushState(null, "", url);
}

const knowledgeNavigation = [
  { id: "home" as const, label: "知识首页", icon: Home },
  { id: "courses" as const, label: "知识文件夹", icon: FolderKanban },
  { id: "knowledge" as const, label: "知识库", icon: LibraryBig },
];

const learningTools = [
  { id: "profile", label: "学习画像", description: "找到优势和薄弱点", icon: BrainCircuit, tone: "blue" },
  { id: "studio", label: "智能生成", description: "用资料生成学习内容", icon: Sparkles, tone: "violet" },
  { id: "path", label: "学习计划", description: "安排下一步怎么学", icon: Route, tone: "green" },
  { id: "tutor", label: "智能辅导", description: "围绕资料提问", icon: GraduationCap, tone: "teal" },
  {
    id: "assessment",
    label: "效果评估",
    description: "练习并查看掌握度",
    icon: ChartNoAxesCombined,
    tone: "gold",
  },
] as const;

type LearningToolStatusState = "ready" | "working" | "pending" | "blocked";

type LearningToolStatuses = Record<
  (typeof learningTools)[number]["id"],
  { value: string; state: LearningToolStatusState }
>;

function learningToolStatuses(
  learner: Learner | null,
  workspace: WorkspaceState,
  courses: Course[],
): LearningToolStatuses {
  const dimensions = learner ? Object.keys(learner.profile.dimensions).length : 0;
  const resourcesReady =
    workspace.resourceCount === 6 && workspace.latestRunStatus === "completed";
  const knowledgeReady = courses.some((course) => course.knowledgeCount > 0
    && (!workspace.sourceCourseId || course.id === workspace.sourceCourseId));
  return {
    profile: learner
      ? dimensions >= 8
        ? { value: `${dimensions}/8`, state: "ready" }
        : dimensions > 0
          ? { value: `${dimensions}/8`, state: "working" }
          : { value: "可选", state: "pending" }
      : { value: "可选", state: "pending" },
    studio:
      workspace.latestRunStatus === "queued" || workspace.latestRunStatus === "running"
        ? { value: "生成中", state: "working" }
        : workspace.latestRunStatus === "failed"
          ? { value: "生成失败", state: "pending" }
          : workspace.resourceCount > 0
            ? {
                value: `${workspace.resourceCount}/6`,
                state: resourcesReady ? "ready" : "working",
              }
            : { value: knowledgeReady ? "待生成" : "待资料", state: "pending" },
    path: workspace.pathGenerated
      ? { value: "已规划", state: "ready" }
      : knowledgeReady
        ? { value: "待规划", state: "pending" }
        : { value: "待资料", state: "pending" },
    tutor: knowledgeReady
      ? { value: "可提问", state: "ready" }
      : { value: "待资料", state: "blocked" },
    assessment:
      workspace.lastAssessmentScore !== null
        ? { value: `${workspace.lastAssessmentScore}分`, state: "ready" }
        : workspace.latestRunStatus === "queued" || workspace.latestRunStatus === "running"
          ? { value: "生成中", state: "working" }
          : workspace.latestRunStatus === "failed"
            ? { value: "生成失败", state: "pending" }
            : workspace.pathGenerated && workspace.resourceCount > 0
              ? { value: "待评估", state: "pending" }
              : { value: "待测验", state: "pending" },
  };
}

function LearningToolLinks({
  active,
  onNavigate,
  statuses,
}: {
  active: AppTarget;
  onNavigate: (target: AppTarget) => void;
  statuses: LearningToolStatuses;
}) {
  const listId = useId();
  return (
    <div className="learning-tools-list">
      {learningTools.map(({ id, label, description, icon: Icon, tone }) => {
        const current = active === id;
        const labelId = `${listId}-${id}`;
        const descriptionId = `${labelId}-description`;
        const statusId = `${labelId}-status`;
        const status = statuses[id];
        const Indicator = current ? Check : ChevronRight;
        return (
          <button
            key={id}
            type="button"
            className="learning-tool-link"
            data-tool-tone={tone}
            data-status-state={status.state}
            aria-labelledby={labelId}
            aria-describedby={`${descriptionId} ${statusId}`}
            aria-current={current ? "page" : undefined}
            onClick={() => onNavigate(id)}
          >
            <span className="learning-tool-icon" aria-hidden="true"><Icon size={17} strokeWidth={1.8} /></span>
            <span className="learning-tool-copy">
              <span id={labelId} className="learning-tool-title">{label}</span>
              <span id={descriptionId} className="learning-tool-description">{description}</span>
            </span>
            <span className="learning-tool-meta">
              <small id={statusId} className="learning-tool-status">{status.value}</small>
              <span className="learning-tool-indicator" aria-hidden="true">
                <Indicator size={12} strokeWidth={2} />
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function LearningToolNextAction({
  action,
  disabled,
  onClick,
}: {
  action: NextAction;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="learning-tool-next-action"
      disabled={disabled}
      aria-label={`下一步：${action.label}。${action.reason}`}
      title={action.reason}
      onClick={onClick}
    >
      <span>
        <small>下一步</small>
        <strong>{action.label}</strong>
      </span>
      <ArrowRight size={16} aria-hidden="true" />
    </button>
  );
}

const headings: Record<AppTarget, { title: string; subtitle: string }> = {
  home: { title: "个人知识工作台", subtitle: "个人知识工作空间" },
  courses: { title: "知识文件夹", subtitle: "个人知识文件夹" },
  knowledge: { title: "知识库", subtitle: "个人知识检索" },
  profile: { title: "学习画像", subtitle: "学习画像与依据" },
  studio: { title: "智能生成", subtitle: "多智能体资源工作台" },
  path: { title: "学习计划", subtitle: "自适应学习路径" },
  tutor: { title: "智能辅导", subtitle: "基于资料的智能辅导" },
  assessment: { title: "效果评估", subtitle: "掌握程度与学习反馈" },
};

const LEARNER_STORAGE_PREFIX = "learnflow_learner";

function learnerStorageKey(userId: string): string {
  return `${LEARNER_STORAGE_PREFIX}:${userId}`;
}

function messageFor(caught: unknown, fallback: string): string {
  return caught instanceof Error ? caught.message : fallback;
}

function App() {
  const motion = useMotionPreference();
  const theme = useThemePreference();
  const [authStatus, setAuthStatus] = useState<
    "loading" | "anonymous" | "authenticated"
  >("loading");
  const [authContext, setAuthContext] = useState<AuthContext | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [active, setActiveState] = useState<AppTarget>(targetFromLocation);
  const [learner, setLearner] = useState<Learner | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceState>(
    createDefaultWorkspace(),
  );
  const [overview, setOverview] = useState<KnowledgeOverview | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(true);
  const [knowledgeError, setKnowledgeError] = useState<string | null>(null);
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null);
  const [courseRevision, setCourseRevision] = useState(0);
  const [folderCreateOrigin, setFolderCreateOrigin] = useState<FolderCreateOrigin | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureCourseId, setCaptureCourseId] = useState<string | undefined>();
  const [creatingLearner, setCreatingLearner] = useState(false);
  const [learnerCreationError, setLearnerCreationError] = useState<
    string | null
  >(null);
  const [restoringLearner, setRestoringLearner] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [modelMode, setModelMode] = useState<string | null>(null);
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  const [knowledgeSearch, setKnowledgeSearch] = useState({ query: "", tag: null as string | null });
  const [mobile, setMobile] = useState(
    () => typeof window.matchMedia === "function" && window.matchMedia("(max-width: 900px)").matches,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const authUserId = useRef<string | null>(null);
  const sessionGeneration = useRef(0);
  const sessionStartedAt = useRef(0);
  const renderedSession = sessionGeneration.current;
  const knowledgeRequest = useRef(0);
  const menuRef = useRef<HTMLElement>(null);
  const mobileToolsTrigger = useRef<HTMLButtonElement>(null);
  const menuNavigating = useRef(false);
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const topbarCapture = useRef<HTMLButtonElement>(null);
  const captureOpener = useRef<HTMLElement | null>(null);
  const pendingReturn = useRef<ReturnPosition | null>(null);
  const assetReturn = useRef<ReturnPosition | null>(null);
  const courseReturn = useRef<{ page: "home" | "courses"; position: ReturnPosition } | null>(null);

  const clearSession = useCallback(() => {
    sessionGeneration.current += 1;
    clearIdentityCaches();
    setSigningOut(false);
    setSessionError(null);
    setAuthError(null);
    setApiAccount(null);
    authUserId.current = null;
    knowledgeRequest.current += 1;
    setAuthContext(null);
    setAuthStatus("anonymous");
    setLearner(null);
    setWorkspace(createDefaultWorkspace());
    setOverview(null);
    setCourses([]);
    setKnowledgeLoading(false);
    setKnowledgeError(null);
    setActiveState("home");
    replaceLocationTarget("home");
    setActiveAssetId(null);
    setActiveCourseId(null);
    setCaptureOpen(false);
    setFolderCreateOrigin(null);
    pendingReturn.current = null;
    assetReturn.current = null;
    courseReturn.current = null;
    setMenuOpen(false);
    setRestoringLearner(false);
    setRestoreError(null);
    setCreatingLearner(false);
    setLearnerCreationError(null);
    setKnowledgeSearch({ query: "", tag: null });
  }, []);

  useLayoutEffect(() => {
    const position = pendingReturn.current;
    if (!position) return;
    pendingReturn.current = null;
    const opener = position.opener?.isConnected ? position.opener
      : position.openerId ? document.getElementById(position.openerId) : null;
    if (!captureOpen) (opener ?? workspaceHeading.current)?.focus({ preventScroll: true });
    if (window.scrollY !== position.scrollY) window.scrollTo(0, position.scrollY);
  }, [active, activeAssetId, activeCourseId, captureOpen, folderCreateOrigin]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 900px)");
    const update = () => {
      setMobile(media.matches);
      if (!media.matches) setMenuOpen(false);
    };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!menuOpen || !mobile) return;
    const trigger = mobileToolsTrigger.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
      if (event.key !== "Tab") return;
      const controls = menuRef.current?.querySelectorAll<HTMLButtonElement>("button");
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKey);
      const navigating = menuNavigating.current;
      menuNavigating.current = false;
      if (navigating) window.scrollTo(0, 0);
      const destination = navigating || !trigger?.isConnected ? workspaceHeading.current : trigger;
      destination?.focus({ preventScroll: true });
    };
  }, [menuOpen, mobile]);

  useEffect(() => {
    let activeRequest = true;
    const generation = sessionGeneration.current;
    authApi
      .me()
      .then((context) => {
        if (!activeRequest || generation !== sessionGeneration.current) return;
        if (!context) {
          setAuthStatus("anonymous");
          return;
        }
        authUserId.current = context.user.id;
        setApiAccount(context.user.id);
        setRestoringLearner(true);
        setAuthContext(context);
        setAuthStatus("authenticated");
      })
      .catch((caught) => {
        if (!activeRequest || generation !== sessionGeneration.current) return;
        setAuthError(messageFor(caught, "账号服务暂时不可用"));
        setAuthStatus("anonymous");
      });
    return () => {
      activeRequest = false;
    };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      clearSession();
      broadcastLogout(Date.now());
    };
    const handleStorage = (event: StorageEvent) => {
      const startedAt = logoutSignalTime(event);
      if (startedAt !== null && startedAt >= sessionStartedAt.current) clearSession();
    };
    window.addEventListener("learnflow:unauthorized", handleUnauthorized);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("learnflow:unauthorized", handleUnauthorized);
      window.removeEventListener("storage", handleStorage);
    };
  }, [clearSession]);

  useEffect(() => {
    const handleHistory = () => setActiveState(targetFromLocation());
    window.addEventListener("popstate", handleHistory);
    return () => window.removeEventListener("popstate", handleHistory);
  }, []);

  useEffect(() => {
    if (!authContext) return;
    const owner = authContext.user.id;
    const generation = sessionGeneration.current;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && authUserId.current === owner
      && sessionGeneration.current === generation;
    setRestoringLearner(true);
    setRestoreError(null);
    setLearnerCreationError(null);
    api.getCurrentLearner(controller.signal)
      .then(async ({ learner: restored, latestRun }) => {
        let resourceCount = 0;
        if (latestRun) {
          try {
            const snapshot = await api.getRun(latestRun.id, controller.signal);
            resourceCount = snapshot.resources.filter((resource) => resource.status === "verified").length;
          } catch {
            if (!isCurrent()) return;
          }
        }
        if (!isCurrent()) return;
        setLearner(restored);
        const key = learnerStorageKey(owner);
        try {
          if (restored) localStorage.setItem(key, JSON.stringify(restored));
          else localStorage.removeItem(key);
        } catch { /* The server profile remains usable without browser storage. */ }
        const storageKey = workspaceStorageKey(owner);
        const cached = loadWorkspace(storageKey);
        let hasSavedContext = false;
        try { hasSavedContext = localStorage.getItem(storageKey) !== null; } catch { /* Use server state. */ }
        const intentionallySelected = hasSavedContext &&
          cached.latestRunId === null && cached.latestRunStatus === "idle";
        const pendingCreation = !cached.latestRunId &&
          (cached.latestRunStatus === "queued" || cached.latestRunStatus === "running");
        const matchingCreation = latestRun &&
          latestRun.topic === cached.activeTopic &&
          (latestRun.source_course_id ?? null) === (cached.sourceCourseId ?? null);
        const recoveredRun = intentionallySelected || (pendingCreation && !matchingCreation)
          ? null : latestRun;
        setWorkspace(restored ? {
          ...createDefaultWorkspace(),
          ...(intentionallySelected || pendingCreation || cached.latestRunId === recoveredRun?.id ? cached : {}),
          ...(pendingCreation && !recoveredRun ? {
            latestRunId: null,
            latestRunStatus: "failed" as const,
            resourceCount: 0,
          } : {}),
          ...(recoveredRun ? {
            sourceCourseId: recoveredRun.source_course_id ?? null,
            activeTopic: recoveredRun.topic,
            latestRunId: recoveredRun.id,
            latestRunStatus: recoveredRun.status as WorkspaceState["latestRunStatus"],
            resourceCount,
          } : {}),
        } : createDefaultWorkspace());
      })
      .catch((caught) => {
        if (isCurrent()) setRestoreError(messageFor(caught, "学习状态恢复失败，请重试"));
      })
      .finally(() => {
        if (isCurrent()) setRestoringLearner(false);
      });
    return () => controller.abort();
  }, [authContext, restoreAttempt]);

  useEffect(() => {
    if (!authContext || restoringLearner || restoreError
      || authUserId.current !== authContext.user.id || sessionGeneration.current !== renderedSession) return;
    const key = workspaceStorageKey(authContext.user.id);
    try {
      if (learner) saveWorkspace(workspace, key);
      else clearWorkspace(key);
    } catch { /* Browser caching is optional. */ }
  }, [authContext, learner, restoringLearner, restoreError, workspace, renderedSession]);

  useEffect(() => {
    const controller = new AbortController();
    api.getHealth(controller.signal)
      .then((health) => {
        if (controller.signal.aborted) return;
        setServiceOnline(health.status === "ok");
        setModelMode(health.model_mode);
      })
      .catch((caught) => {
        if (controller.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError")) return;
        setServiceOnline(false);
      });
    return () => controller.abort();
  }, []);

  const loadKnowledge = useCallback(async () => {
    const owner = authContext?.user.id;
    if (!owner || authUserId.current !== owner) return;
    const requestId = ++knowledgeRequest.current;
    const isCurrent = () => authUserId.current === owner && knowledgeRequest.current === requestId;
    setKnowledgeLoading(true);
    setKnowledgeError(null);
    try {
      const [nextOverview, nextCourses] = await Promise.all([
        knowledgeApi.getOverview(),
        knowledgeApi.listCourses(),
      ]);
      if (!isCurrent()) return;
      setOverview(nextOverview);
      setCourses(nextCourses);
    } catch (caught) {
      if (isCurrent()) setKnowledgeError(messageFor(caught, "个人知识空间暂时无法加载"));
    } finally {
      if (isCurrent()) setKnowledgeLoading(false);
    }
  }, [authContext?.user.id]);

  useEffect(() => {
    if (authStatus === "authenticated") void loadKnowledge();
  }, [authStatus, loadKnowledge]);

  const persistLearner = (value: Learner | null) => {
    if (!authContext || authUserId.current !== authContext.user.id
      || sessionGeneration.current !== renderedSession) return;
    setLearner(value);
    const key = learnerStorageKey(authContext.user.id);
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch { /* Browser caching is optional. */ }
  };

  const createPersonalLearner = async (target: AppTarget = "profile") => {
    const owner = authContext?.user.id;
    const generation = sessionGeneration.current;
    const isCurrent = () => authUserId.current === owner && sessionGeneration.current === generation;
    if (creatingLearner || restoringLearner || restoreError || !owner) return;
    setCreatingLearner(true);
    setLearnerCreationError(null);
    try {
      const created = await api.createPersonalLearner(
        authContext?.user.name ?? "我的学习空间",
      );
      if (!isCurrent()) return;
      persistLearner(created);
      const source = courses.find((course) => course.id === workspace.sourceCourseId)
        ?? courses.find((course) => course.knowledgeCount > 0)
        ?? courses[0];
      setWorkspace({ ...createDefaultWorkspace(), sourceCourseId: source?.id ?? null });
      setActiveState(target);
      pushLocationTarget(target);
    } catch (caught) {
      if (isCurrent()) setLearnerCreationError(messageFor(caught, "学习会话创建失败，请重试"));
    } finally {
      if (isCurrent()) setCreatingLearner(false);
    }
  };

  const updateProfile = (update: ProfileUpdate | LearnerProfile) => {
    if (!learner) return;
    const profile = "profile" in update ? update.profile : update;
    persistLearner({ ...learner, profile });
  };

  const handleAuthenticated = (context: AuthContext) => {
    if (sessionGeneration.current !== renderedSession) return;
    sessionGeneration.current += 1;
    sessionStartedAt.current = Date.now();
    authUserId.current = context.user.id;
    setApiAccount(context.user.id);
    knowledgeRequest.current += 1;
    setOverview(null);
    setCourses([]);
    setLearner(null);
    setWorkspace(createDefaultWorkspace());
    setRestoringLearner(true);
    setRestoreError(null);
    setAuthContext(context);
    setAuthStatus("authenticated");
    setAuthError(null);
    setActiveState("home");
    replaceLocationTarget("home");
  };

  const logout = async () => {
    if (signingOut) return;
    const generation = sessionGeneration.current;
    const startedAt = Date.now();
    setSigningOut(true);
    setSessionError(null);
    try {
      await authApi.logout();
      if (sessionGeneration.current !== generation) return;
      clearSession();
      broadcastLogout(startedAt);
    } catch (caught) {
      if (sessionGeneration.current === generation) setSessionError(messageFor(caught, "退出登录失败，请重试"));
    } finally {
      if (sessionGeneration.current === generation) setSigningOut(false);
    }
  };

  const navigate = useCallback((target: AppTarget) => {
    if (folderCreateOrigin?.capture) setCaptureOpen(false);
    setMenuOpen(false);
    setActiveState(target);
    pushLocationTarget(target);
    setActiveAssetId(null);
    setFolderCreateOrigin(null);
    assetReturn.current = null;
    courseReturn.current = null;
    setActiveCourseId(null);
    if (target === "knowledge") setKnowledgeSearch({ query: "", tag: null });
    if (target === "home" || target === "knowledge") {
      void loadKnowledge();
    }
  }, [folderCreateOrigin?.capture, loadKnowledge]);

  const openCourse = (courseId: string, opener?: HTMLButtonElement) => {
    const source = active === "home" ? "home" : "courses";
    courseReturn.current = { page: source, position: rememberPosition(opener, opener?.id) };
    setActiveCourseId(courseId);
    setActiveAssetId(null);
    setActiveState("courses");
    if (window.scrollY > 0) window.scrollTo(0, 0);
  };

  const closeCourse = () => {
    const origin = courseReturn.current;
    courseReturn.current = null;
    pendingReturn.current = origin?.position ?? rememberPosition();
    setActiveCourseId(null);
    setActiveState(origin?.page ?? "courses");
    void loadKnowledge();
  };

  const openAsset = (assetId: string, opener?: HTMLElement) => {
    if (!activeAssetId) assetReturn.current = rememberPosition(opener, opener?.id);
    setActiveAssetId(assetId);
    if (window.scrollY > 0) window.scrollTo(0, 0);
  };

  const closeAsset = () => {
    pendingReturn.current = assetReturn.current;
    assetReturn.current = null;
    setActiveAssetId(null);
  };

  const openCapture = (courseId?: string, opener?: HTMLElement) => {
    captureOpener.current = opener ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : topbarCapture.current);
    setCaptureCourseId(
      courseId ?? activeCourseId ?? courses[0]?.id ?? undefined,
    );
    setCaptureOpen(true);
  };

  const createCourse = async (input: CourseInput) => {
    const created = await knowledgeApi.createCourse(input);
    await loadKnowledge();
    return created;
  };

  const updateCourse = async (courseId: string, input: CourseInput) => {
    const updated = await knowledgeApi.updateCourse(courseId, input);
    await loadKnowledge();
    return updated;
  };

  const openCourseCreate = (opener?: HTMLButtonElement, fromCapture = false) => {
    setFolderCreateOrigin({
      page: active,
      folderId: activeCourseId,
      assetId: activeAssetId,
      capture: fromCapture,
      position: rememberPosition(opener, opener?.id),
    });
    setActiveCourseId(null);
    setActiveAssetId(null);
    setActiveState("courses");
  };

  const closeCourseCreate = (createdId?: string) => {
    if (!folderCreateOrigin) return;
    setFolderCreateOrigin(null);
    // Saving from the dashboard keeps the folder list and its creation notice open.
    if (createdId && !folderCreateOrigin.capture) return;
    pendingReturn.current = folderCreateOrigin.position;
    setActiveCourseId(folderCreateOrigin.folderId);
    setActiveAssetId(folderCreateOrigin.assetId);
    setActiveState(folderCreateOrigin.page);
    if (createdId && folderCreateOrigin.capture) setCaptureCourseId(createdId);
  };

  const deleteCourse = async (courseId: string) => {
    await knowledgeApi.deleteCourse(courseId);
    if (activeCourseId === courseId) setActiveCourseId(null);
    await loadKnowledge();
  };

  const assetCreated = (asset: AssetDetail) => {
    if (authUserId.current !== authContext?.user.id || sessionGeneration.current !== renderedSession) return;
    setCourseRevision((value) => value + 1);
    void loadKnowledge();
    if (!activeCourseId) setCaptureCourseId(asset.courseId);
  };

  const updateWorkspace = useCallback((patch: Partial<WorkspaceState>) => {
    if (sessionGeneration.current !== renderedSession) return;
    setWorkspace((current) => ({ ...current, ...patch }));
  }, [renderedSession]);

  const openKnowledgeSearch = (query = "", tag: string | null = null) => {
    navigate("knowledge");
    setKnowledgeSearch({ query, tag });
  };

  if (signingOut) {
    return (
      <main className="auth-loading" role="status">
        <LoaderCircle className="spin" size={24} aria-hidden="true" />
        正在退出登录
      </main>
    );
  }

  if (authStatus === "loading") {
    return (
      <main className="auth-loading">
        <LoaderCircle className="spin" size={24} />
        正在验证你的私有工作空间
      </main>
    );
  }

  if (authStatus === "anonymous") {
    return (
      <AuthPage
        initialError={authError}
        onAuthenticated={handleAuthenticated}
        headerAction={<ThemeControl {...theme} />}
      />
    );
  }

  const activeCourse =
    courses.find((course) => course.id === activeCourseId) ?? null;
  const learningCourse =
    courses.find((course) => course.id === workspace.sourceCourseId) ?? null;
  const currentHeading = activeAssetId
    ? { title: "资料详情", subtitle: "知识来源" }
    : headings[active];
  const showWorkspaceBar =
    Boolean(learner) &&
    !activeAssetId &&
    active !== "home" &&
    active !== "courses" &&
    active !== "knowledge";
  const learningPage = learningTools.some(({ id }) => id === active);
  const toolStatuses = learningToolStatuses(learner, workspace, courses);
  const toolNextAction: NextAction = restoreError
    ? {
        target: "home",
        label: "恢复学习状态",
        reason: "学习状态恢复失败，请先重新恢复",
      }
    : deriveNextAction(learner, workspace);
  const toolActionDisabled = restoringLearner || creatingLearner;
  const runToolAction = () => {
    if (toolActionDisabled) return;
    if (restoreError) {
      setRestoreAttempt((value) => value + 1);
      return;
    }
    if (!learner) void createPersonalLearner(toolNextAction.target);
    else navigate(toolNextAction.target);
  };
  const learningReady = !restoringLearner && !restoreError;
  const modeLabel = serviceOnline === false
    ? "连接中断"
    : modelMode === "live"
      ? "AI 已配置"
      : modelMode === "mock"
        ? "在线 · 基础模式"
        : "连接中";
  const modeTitle = serviceOnline === false
    ? "暂时无法连接知序服务，请检查网络后刷新"
    : modelMode === "live"
      ? "AI 服务已配置；每份资源会标明实际生成方式"
      : modelMode === "mock"
        ? "知识库在线；当前未配置大模型，使用本地规则整理资料"
        : "正在检查服务状态";
  const onDashboard = active === "home" && !activeAssetId && (Boolean(overview) || (!knowledgeLoading && !knowledgeError));
  const hasLibraryPage = active === "home" || active === "courses" || active === "knowledge";
  const pageName = active === "courses" && activeCourse ? "course-detail" : active;

  return (
    <div className="app-shell" data-motion={motion.state}>
      {!mobile ? <aside className="sidebar">
        <button className="brand" onClick={() => navigate("home")}>
          <span className="brand-mark">
            <BookOpenCheck size={25} strokeWidth={1.8} />
          </span>
          <span>
            <strong>知序 LearnFlow</strong>
            <small>个人学习空间</small>
          </span>
        </button>

        <nav aria-label="主要导航">
          <div className="nav-group">
            <span className="nav-group-label">知识空间</span>
            {knowledgeNavigation.map(({ id, label, icon: Icon }) => (
              <button
                className={active === id ? "nav-item active" : "nav-item"}
                key={id}
                onClick={() => navigate(id)}
                aria-current={active === id ? "page" : undefined}
              >
                <Icon size={19} strokeWidth={1.75} />
                {label}
              </button>
            ))}
          </div>
          <div className="sidebar-learning-tools" role="group" aria-labelledby="sidebar-learning-tools-title">
            <div className="sidebar-tools-heading">
              <span id="sidebar-learning-tools-title">学习工具</span>
              {restoreError || restoringLearner ? (
                <span className="sidebar-tools-status">
                  {restoreError ? "恢复失败" : "同步中"}
                </span>
              ) : null}
            </div>
            <LearningToolLinks active={active} onNavigate={navigate} statuses={toolStatuses} />
            <LearningToolNextAction
              action={toolNextAction}
              disabled={toolActionDisabled}
              onClick={runToolAction}
            />
          </div>
        </nav>

        <div className="sidebar-note">
          <LockKeyhole size={17} />
          <div>
            <strong>私有知识空间</strong>
            <span>
              {overview?.courseCount ?? 0} 个文件夹 ·{" "}
              {overview?.assetCount ?? 0} 份资料
            </span>
          </div>
        </div>
      </aside> : (
        <nav className="mobile-navigation" aria-label="主要导航">
          {knowledgeNavigation.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id}
                className={active === item.id ? "active" : ""}
                aria-current={active === item.id ? "page" : undefined}
                onClick={() => navigate(item.id)}>
                <Icon size={21} />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            ref={mobileToolsTrigger}
            className={learningPage ? "active" : ""}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}>
            <LayoutGrid size={21} aria-hidden="true" /><span>学习工具</span>
          </button>
        </nav>
      )}

      <main className="workspace">
        <header className="topbar" data-home={active === "home" && !activeAssetId}>
          <div>
            <span className="workspace-brand">知序 LearnFlow</span>
            <span className="eyebrow topbar-eyebrow">{currentHeading.subtitle}</span>
            <h1 ref={workspaceHeading} tabIndex={-1}>{currentHeading.title}</h1>
          </div>
          <div className="topbar-actions">
            {!onDashboard ? <MotionControl className="workspace-motion-control" paused={motion.state === "paused"} onToggle={motion.toggle} /> : null}
            <ThemeControl {...theme} />
            <button
              className="primary-button topbar-capture"
              ref={topbarCapture}
              aria-label="打开添加知识"
              onClick={(event) => openCapture(undefined, event.currentTarget)}
              title="添加资料、照片或笔记"
            >
              <Plus size={17} />
              <span className="capture-label">添加知识</span>
            </button>
            <button
              className="learner-chip"
              aria-label={`${authContext!.user.name} 我的学习画像`}
              onClick={() => navigate("profile")}
            >
              <span>{authContext!.user.name.slice(0, 1)}</span>
              <div>
                <strong>{authContext!.user.name}</strong>
                <small>{authContext!.workspace.name}</small>
              </div>
              <BrainCircuit size={14} />
            </button>
            <button
              className="logout-button"
              aria-label="退出登录"
              title="退出登录"
              disabled={signingOut}
              onClick={() => void logout()}
            >
              {signingOut ? <LoaderCircle className="spin" size={17} /> : <LogOut size={17} />}
            </button>
            <div
              className="mode-chip"
              data-mode={serviceOnline === false ? "offline" : modelMode}
              aria-label={modeTitle}
              aria-live="polite"
              title={modeTitle}
            >
              <span className="status-dot" />
              {modeLabel}
            </div>
          </div>
        </header>

        {sessionError ? <div className="error-panel" role="alert">{sessionError}</div> : null}

        {showWorkspaceBar && learningReady ? (
          <WorkspaceBar
            learner={learner!}
            workspace={workspace}
            active={active as WorkspaceTarget}
            onNavigate={navigate}
            courseTitle={learningCourse?.title}
          />
        ) : null}

        {!activeAssetId && learningPage && restoringLearner ? (
          <div className="loading-panel" role="status">
            <LoaderCircle className="spin" size={20} />
            正在恢复学习状态
          </div>
        ) : null}
        {!activeAssetId && learningPage && restoreError ? (
          <div className="error-panel" role="alert">
            <span>{restoreError}</span>
            <button className="secondary-button" onClick={() => setRestoreAttempt((value) => value + 1)}>
              重新恢复学习状态
            </button>
          </div>
        ) : null}

        {activeAssetId ? (
          <div className="workspace-page" data-page="asset-detail" key={activeAssetId}>
            <AssetDetailPage assetId={activeAssetId} onBack={closeAsset} />
          </div>
        ) : null}

        {hasLibraryPage ? <div className="workspace-page" key={pageName} data-page={pageName} hidden={Boolean(activeAssetId)}>
        {active === "home" ? (
          <KnowledgeDashboardPage
            overview={overview}
            loading={knowledgeLoading}
            error={knowledgeError}
            onCapture={(opener) => openCapture(undefined, opener)}
            onOpenCourse={openCourse}
            onOpenAsset={openAsset}
            onOpenKnowledge={() => navigate("knowledge")}
            onSearch={openKnowledgeSearch}
            onOpenCourses={() => navigate("courses")}
            onCreateCourse={openCourseCreate}
            onRefresh={() => void loadKnowledge()}
            motionControl={<MotionControl className="dashboard-motion-control" paused={motion.state === "paused"} onToggle={motion.toggle} />}
          />
        ) : null}

        {active === "courses" ? (
          activeCourse ? (
            <CourseDetailPage
              key={`${activeCourse.id}-${courseRevision}`}
              course={activeCourse}
              onBack={closeCourse}
              backLabel={courseReturn.current?.page === "home" ? "返回知识首页" : undefined}
              onCapture={openCapture}
              onOpenAsset={openAsset}
              onAssetsChanged={() => void loadKnowledge()}
            />
          ) : (
            <CoursesPage
              courses={courses}
              loading={knowledgeLoading}
              error={knowledgeError}
              onCreate={createCourse}
              onUpdate={updateCourse}
              onOpen={openCourse}
              onRefresh={() => void loadKnowledge()}
              onDelete={deleteCourse}
              startCreating={Boolean(folderCreateOrigin)}
              createBackLabel={folderCreateOrigin?.capture ? "返回添加知识" : undefined}
              onCreateClosed={closeCourseCreate}
            />
          )
        ) : null}

        {active === "knowledge" ? (
          <KnowledgePage
            key={`${knowledgeSearch.query}:${knowledgeSearch.tag ?? ""}`}
            tags={overview?.topTags ?? []}
            onOpenAsset={openAsset}
            onCapture={(opener) => openCapture(undefined, opener)}
            revision={courseRevision}
            initialQuery={knowledgeSearch.query}
            initialTag={knowledgeSearch.tag}
          />
        ) : null}
        </div> : null}

        {!activeAssetId && learningPage && learningReady ? <div className="workspace-page" key={active} data-page={active}>
        {learnerCreationError && active !== "profile" ? (
          <p className="inline-error" role="alert">{learnerCreationError}</p>
        ) : null}
        {active === "profile" ? (
          <ProfilePage
            learner={learner}
            onProfileUpdated={updateProfile}
            onNeedLearner={() => void createPersonalLearner()}
            onCreatePersonalLearner={() => void createPersonalLearner()}
            creatingPersonalLearner={creatingLearner || restoringLearner}
            learnerCreationError={learnerCreationError}
            onNavigate={navigate}
          />
        ) : null}

        {active === "studio" ? (
          <StudioPage
            learner={learner}
            onNeedLearner={() => void createPersonalLearner("studio")}
            workspace={workspace}
            onWorkspaceChange={updateWorkspace}
            onNavigate={navigate}
            courses={courses}
            onCapture={openCapture}
            onCreateCourse={openCourseCreate}
          />
        ) : null}

        {active === "path" ? (
          <PathPage
            learner={learner}
            onNeedLearner={() => void createPersonalLearner("path")}
            onWorkspaceChange={updateWorkspace}
            onNavigate={navigate}
            workspace={workspace}
          />
        ) : null}

        {active === "tutor" ? (
          <TutorPage
            learner={learner}
            onNeedLearner={() => void createPersonalLearner("tutor")}
            workspace={workspace}
            onNavigate={navigate}
            courses={courses}
          />
        ) : null}

        {active === "assessment" ? (
          <AssessmentPage
            learner={learner}
            onNeedLearner={() => void createPersonalLearner("assessment")}
            onProfileUpdated={updateProfile}
            onAssessmentComplete={(score) =>
              updateWorkspace({
                lastAssessmentScore: score,
                lastAssessmentAt: new Date().toISOString(),
              })
            }
            onNavigate={(target) => {
              if (target === "home") pendingReturn.current = { scrollY: 0 };
              navigate(target);
            }}
            workspace={workspace}
          />
        ) : null}
        </div> : null}
      </main>

      {menuOpen && mobile ? (
        <div className="mobile-menu-backdrop" onClick={() => setMenuOpen(false)}>
          <section className="mobile-menu" role="dialog" aria-modal="true"
            aria-labelledby="mobile-menu-title" ref={menuRef}
            onClick={(event) => event.stopPropagation()}>
            <header>
              <div>
                <h2 id="mobile-menu-title">学习工具</h2>
                <p>从整理资料到巩固练习</p>
              </div>
              <button className="icon-button" aria-label="关闭学习工具" title="关闭"
                onClick={() => setMenuOpen(false)}><X size={21} /></button>
            </header>
            <nav aria-label="学习功能">
              <LearningToolLinks
                active={active}
                statuses={toolStatuses}
                onNavigate={(target) => {
                  menuNavigating.current = true;
                  navigate(target);
                }}
              />
              <LearningToolNextAction
                action={toolNextAction}
                disabled={toolActionDisabled}
                onClick={() => {
                  if (toolActionDisabled) return;
                  menuNavigating.current = true;
                  runToolAction();
                }}
              />
            </nav>
            <small>
              {serviceOnline === false
                ? "服务连接中断"
                : modelMode === "live"
                  ? "AI 服务已配置"
                  : "在线知识库 · 本地规则模式"}
            </small>
          </section>
        </div>
      ) : null}

      {captureOpen ? (
        <CaptureDialog
          active={!folderCreateOrigin?.capture}
          opener={captureOpener.current}
          courses={courses}
          coursesLoading={knowledgeLoading}
          coursesError={knowledgeError}
          initialCourseId={captureCourseId}
          onRetryCourses={() => void loadKnowledge()}
          onCreateCourse={() => openCourseCreate(undefined, true)}
          onClose={() => {
            setCaptureOpen(false);
            void loadKnowledge();
          }}
          onCreated={assetCreated}
          onViewAsset={(assetId) => {
            setCaptureOpen(false);
            openAsset(assetId, captureOpener.current ?? undefined);
          }}
        />
      ) : null}
    </div>
  );
}

export default App;
