import type { Learner } from "./types";

export type WorkspaceTarget =
  | "home"
  | "profile"
  | "studio"
  | "path"
  | "tutor"
  | "assessment";

export type RunStatus =
  | "idle"
  | "queued"
  | "running"
  | "completed"
  | "partial"
  | "failed";

export interface ArchivedRun {
  runId: string;
  sourceCourseId: string | null;
  topic: string;
  status: RunStatus;
  resourceCount: number;
  pathGenerated: boolean;
  lastAssessmentScore: number | null;
  lastAssessmentAt: string | null;
}

export interface RunContext {
  sourceCourseId?: string | null;
  activeTopic: string;
}

export interface WorkspaceState {
  courseId: "ai-intro";
  sourceCourseId?: string | null;
  activeTopic: string;
  latestRunId: string | null;
  latestRunStatus: RunStatus;
  resourceCount: number;
  pathGenerated: boolean;
  lastAssessmentScore: number | null;
  lastAssessmentAt: string | null;
  runHistory?: ArchivedRun[];
  pendingCaptureCourseId?: string | null;
}

export interface NextAction {
  target: WorkspaceTarget;
  label: string;
  reason: string;
}

const STORAGE_KEY = "learnflow_workspace";
const RUN_STATUSES: RunStatus[] = [
  "idle",
  "queued",
  "running",
  "completed",
  "partial",
  "failed",
];
const MAX_ARCHIVED_RUNS = 8;

function sameRunContext(run: ArchivedRun, context: RunContext): boolean {
  return run.topic.trim() === context.activeTopic.trim()
    && run.sourceCourseId === (context.sourceCourseId ?? null);
}

function normalizeRunHistory(value: unknown): ArchivedRun[] {
  if (!Array.isArray(value)) return [];
  const runs: ArchivedRun[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const run = item as Partial<ArchivedRun>;
    if (
      typeof run.runId !== "string" || !run.runId
      || typeof run.topic !== "string"
      || (run.sourceCourseId !== null && typeof run.sourceCourseId !== "string")
      || !RUN_STATUSES.includes(run.status as RunStatus)
      || !Number.isFinite(run.resourceCount)
    ) continue;
    runs.push({
      runId: run.runId,
      sourceCourseId: run.sourceCourseId ?? null,
      topic: run.topic,
      status: run.status as RunStatus,
      resourceCount: run.resourceCount as number,
      pathGenerated: run.pathGenerated === true,
      lastAssessmentScore: typeof run.lastAssessmentScore === "number"
        ? run.lastAssessmentScore
        : null,
      lastAssessmentAt: typeof run.lastAssessmentAt === "string"
        ? run.lastAssessmentAt
        : null,
    });
  }
  return runs.slice(0, MAX_ARCHIVED_RUNS);
}

export function createDefaultWorkspace(): WorkspaceState {
  return {
    courseId: "ai-intro",
    sourceCourseId: null,
    // Empty means "let the profile decide". A hardcoded topic silently
    // ignored whatever the learner said in the interview.
    activeTopic: "",
    latestRunId: null,
    latestRunStatus: "idle",
    resourceCount: 0,
    pathGenerated: false,
    lastAssessmentScore: null,
    lastAssessmentAt: null,
    runHistory: [],
    pendingCaptureCourseId: null,
  };
}

export function archiveCurrentRun(state: WorkspaceState): ArchivedRun[] {
  const history = normalizeRunHistory(state.runHistory);
  if (!state.latestRunId) return history;
  const current: ArchivedRun = {
    runId: state.latestRunId,
    sourceCourseId: state.sourceCourseId ?? null,
    topic: state.activeTopic,
    status: state.latestRunStatus,
    resourceCount: state.resourceCount,
    pathGenerated: state.pathGenerated,
    lastAssessmentScore: state.lastAssessmentScore,
    lastAssessmentAt: state.lastAssessmentAt,
  };
  const currentContext: RunContext = {
    sourceCourseId: current.sourceCourseId,
    activeTopic: current.topic,
  };
  return [
    current,
    ...history.filter((run) => !sameRunContext(run, currentContext)),
  ].slice(0, MAX_ARCHIVED_RUNS);
}

/**
 * Index a run that was accepted while the user was already viewing another
 * context. Keeping it by folder/topic lets the normal context transition
 * restore it later instead of silently dropping the accepted request.
 */
export function archiveRunForContext(
  state: WorkspaceState,
  context: RunContext,
  runId: string,
  status: RunStatus,
): ArchivedRun[] {
  const history = normalizeRunHistory(state.runHistory);
  const archived: ArchivedRun = {
    runId,
    sourceCourseId: context.sourceCourseId ?? null,
    topic: context.activeTopic,
    status,
    resourceCount: 0,
    pathGenerated: false,
    lastAssessmentScore: null,
    lastAssessmentAt: null,
  };
  return [
    archived,
    ...history.filter((run) => !sameRunContext(run, context)),
  ].slice(0, MAX_ARCHIVED_RUNS);
}

export function findArchivedRun(
  history: ArchivedRun[] | undefined,
  context: RunContext,
): ArchivedRun | null {
  return normalizeRunHistory(history).find((run) => sameRunContext(run, context)) ?? null;
}

export function removeArchivedRun(
  history: ArchivedRun[] | undefined,
  context: RunContext,
): ArchivedRun[] {
  return normalizeRunHistory(history).filter((run) => !sameRunContext(run, context));
}

/**
 * Switch study context without losing the run that belongs to the old context.
 * The old run is indexed locally and restored by its exact folder/topic pair.
 */
export function transitionRunContext(
  state: WorkspaceState,
  context: RunContext,
): Partial<WorkspaceState> {
  const runHistory = archiveCurrentRun(state);
  const archived = findArchivedRun(runHistory, context);
  return {
    activeTopic: context.activeTopic,
    sourceCourseId: context.sourceCourseId ?? null,
    runHistory,
    ...(archived ? {
      latestRunId: archived.runId,
      latestRunStatus: archived.status,
      resourceCount: archived.resourceCount,
      pathGenerated: archived.pathGenerated,
      lastAssessmentScore: archived.lastAssessmentScore,
      lastAssessmentAt: archived.lastAssessmentAt,
    } : {
      latestRunId: null,
      latestRunStatus: "idle" as const,
      resourceCount: 0,
      pathGenerated: false,
      lastAssessmentScore: null,
      lastAssessmentAt: null,
    }),
  };
}

/**
 * Reserve a context for a brand-new run so an older archived run cannot be
 * restored over the task that is about to be created.
 */
export function beginRunContext(
  state: WorkspaceState,
  context: RunContext,
): Partial<WorkspaceState> {
  return {
    ...transitionRunContext(state, context),
    runHistory: removeArchivedRun(archiveCurrentRun(state), context),
    latestRunId: null,
    latestRunStatus: "idle" as const,
    resourceCount: 0,
    pathGenerated: false,
    lastAssessmentScore: null,
    lastAssessmentAt: null,
  };
}

export function workspaceStorageKey(userId?: string): string {
  return userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY;
}

export function loadWorkspace(storageKey = STORAGE_KEY): WorkspaceState {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(storageKey) ?? "null",
    ) as Partial<WorkspaceState> | null;
    if (
      !parsed ||
      parsed.courseId !== "ai-intro" ||
      typeof parsed.activeTopic !== "string" ||
      !RUN_STATUSES.includes(parsed.latestRunStatus as RunStatus) ||
      !Number.isFinite(parsed.resourceCount)
    ) {
      return createDefaultWorkspace();
    }
    return {
      ...createDefaultWorkspace(),
      ...parsed,
      sourceCourseId:
        typeof parsed.sourceCourseId === "string" && parsed.sourceCourseId.trim()
          ? parsed.sourceCourseId.trim()
          : null,
      runHistory: normalizeRunHistory(parsed.runHistory),
      pendingCaptureCourseId:
        typeof parsed.pendingCaptureCourseId === "string"
        && parsed.pendingCaptureCourseId.trim()
          ? parsed.pendingCaptureCourseId.trim()
          : null,
    };
  } catch {
    return createDefaultWorkspace();
  }
}

export function saveWorkspace(
  state: WorkspaceState,
  storageKey = STORAGE_KEY,
): void {
  window.localStorage.setItem(storageKey, JSON.stringify(state));
}

export function clearWorkspace(storageKey = STORAGE_KEY): void {
  window.localStorage.removeItem(storageKey);
}

export function deriveNextAction(
  learner: Learner | null,
  workspace: WorkspaceState,
): NextAction {
  if (!learner) {
    return {
      target: "home",
      label: "建立学习画像",
      reason: "先记录你的学习目标、基础和偏好",
    };
  }

  if (Object.keys(learner.profile.dimensions).length === 0) {
    return {
      target: "profile",
      label: "开始学习画像",
      reason: "先记录一点学习情况，后续可随时补充",
    };
  }

  if (
    workspace.latestRunStatus === "queued" ||
    workspace.latestRunStatus === "running"
  ) {
    return {
      target: "studio",
      label: "恢复生成进度",
      reason: `${workspace.activeTopic}资源正在生成`,
    };
  }

  if (workspace.latestRunStatus === "failed") {
    return {
      target: "studio",
      label: "重试资源生成",
      reason: "最近一次资源运行失败",
    };
  }

  if (!workspace.latestRunId || workspace.resourceCount === 0) {
    return {
      target: "studio",
      label: "生成个性化资源",
      reason: `尚未生成${workspace.activeTopic}学习资源`,
    };
  }

  if (!workspace.pathGenerated) {
    return {
      target: "path",
      label: "规划学习路径",
      reason: "资源已就绪，下一步是确定学习顺序",
    };
  }

  if (workspace.lastAssessmentScore === null) {
    return {
      target: "assessment",
      label: "完成学习评估",
      reason: "路径已生成，尚未检验掌握情况",
    };
  }

  return {
    target: "tutor",
    label: "进入智能辅导",
    reason: "已完成一次评估，可针对薄弱点继续提问",
  };
}
