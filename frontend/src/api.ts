import type {
  AgentEvent,
  AssetDetail,
  AssessmentQuestion,
  AssessmentResult,
  AuthContext,
  Course,
  CourseInput,
  CurrentLearner,
  GenerationRun,
  KnowledgeAsset,
  KnowledgeAssetPage,
  KnowledgeChunk,
  KnowledgeList,
  KnowledgeOverview,
  KnowledgeSearchResult,
  Learner,
  LearningConnectorStatus,
  LearningFolderMapping,
  LearningImportDetail,
  LearningImportJob,
  LearningImportPreview,
  LearningLogin,
  LearningLoginResult,
  LearningContext,
  LearningPath,
  Persona,
  ProfileUpdate,
  RunSnapshot,
  TutorAnswer,
} from "./types";
import { resolveApiBase } from "./config";

const API_BASE = resolveApiBase(
  import.meta.env.VITE_API_BASE_URL,
  import.meta.env.DEV,
);

let activeAccount: string | null = null;
let accountGeneration = 0;

export function setApiAccount(userId: string | null): void {
  if (activeAccount === userId) return;
  activeAccount = userId;
  accountGeneration += 1;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const generation = accountGeneration;
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (
    response.status === 401 &&
    generation === accountGeneration &&
    !init?.signal?.aborted &&
    !path.startsWith("/auth/") &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new Event("learnflow:unauthorized"));
  }
  if (!response.ok) {
    await throwRequestError(response);
  }
  return response.json() as Promise<T>;
}

async function throwRequestError(response: Response): Promise<never> {
  const body = await response.json().catch(() => ({}));
  throw new ApiError(
    body.detail ?? `请求失败：${response.status}`,
    response.status,
  );
}

async function formRequest<T>(
  path: string,
  body: FormData,
  method = "POST",
  signal?: AbortSignal,
): Promise<T> {
  const generation = accountGeneration;
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    body,
    credentials: "include",
    signal,
  });
  if (
    response.status === 401 &&
    generation === accountGeneration &&
    !signal?.aborted &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new Event("learnflow:unauthorized"));
  }
  if (!response.ok) await throwRequestError(response);
  return response.json() as Promise<T>;
}

async function emptyRequest(path: string, method = "DELETE"): Promise<void> {
  const generation = accountGeneration;
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: "include",
  });
  if (
    response.status === 401 &&
    generation === accountGeneration &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new Event("learnflow:unauthorized"));
  }
  if (!response.ok) await throwRequestError(response);
}

export const authApi = {
  async me(): Promise<AuthContext | null> {
    const response = await fetch(`${API_BASE}/auth/me`, {
      credentials: "include",
    });
    if (response.status === 401) return null;
    if (!response.ok) await throwRequestError(response);
    return response.json() as Promise<AuthContext>;
  },

  login(email: string, password: string, remember = false): Promise<AuthContext> {
    return request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, remember }),
    });
  },

  register(
    name: string,
    email: string,
    password: string,
  ): Promise<AuthContext> {
    return request("/auth/register", {
      method: "POST",
      body: JSON.stringify({
        name,
        email,
        password,
      }),
    });
  },

  logout(): Promise<void> {
    return emptyRequest("/auth/logout", "POST");
  },
};

export const api = {
  getHealth(signal?: AbortSignal): Promise<{ status: string; model_mode: string }> {
    return request("/health", { signal });
  },

  getCurrentLearner(signal?: AbortSignal): Promise<CurrentLearner> {
    return request("/learners/current", { signal });
  },

  async getPersonas(): Promise<Persona[]> {
    const payload = await request<{ personas: Persona[] }>("/personas");
    return payload.personas;
  },

  createLearner(personaId: string): Promise<Learner> {
    return request("/learners", {
      method: "POST",
      body: JSON.stringify({ persona_id: personaId }),
    });
  },

  createPersonalLearner(name = "我的学习空间"): Promise<Learner> {
    return request("/learners", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  chatProfile(learnerId: string, message: string): Promise<ProfileUpdate> {
    return request(`/learners/${learnerId}/profile/chat`, {
      method: "POST",
      body: JSON.stringify({ message }),
    });
  },

  createRun(
    learnerId: string,
    topic: string,
    courseId?: string,
    signal?: AbortSignal,
  ) {
    return request<GenerationRun>(`/learners/${learnerId}/runs`, {
      method: "POST",
      signal,
      body: JSON.stringify({
        topic,
        ...(courseId ? { courseId } : {}),
      }),
    });
  },

  getRun(runId: string, signal?: AbortSignal): Promise<RunSnapshot> {
    return request(`/runs/${runId}`, { signal });
  },

  async streamRun(
    runId: string,
    onEvent: (event: AgentEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const response = await fetch(`${API_BASE}/runs/${runId}/stream`, {
      credentials: "include",
      signal,
    });
    if (!response.ok || !response.body) {
      throw new Error("无法连接生成进度流");
    }
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal?.addEventListener("abort", cancel, { once: true });
    const decoder = new TextDecoder();
    let buffer = "";

    const consume = (block: string) => {
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (!data || signal?.aborted) return;
      try {
        onEvent(JSON.parse(data) as AgentEvent);
      } catch {
        // A malformed event must not freeze the rest of the stream.
      }
    };

    try {
      while (!signal?.aborted) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        blocks.forEach(consume);
        if (done) break;
      }
      if (buffer.trim()) consume(buffer);
    } finally {
      signal?.removeEventListener("abort", cancel);
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  },

  createPath(
    learnerId: string,
    context?: LearningContext,
    signal?: AbortSignal,
  ): Promise<LearningPath> {
    return request(`/learners/${learnerId}/paths`, {
      method: "POST",
      ...(context ? { body: JSON.stringify(context) } : {}),
      signal,
    });
  },

  markPathNode(
    learnerId: string,
    nodeId: string,
    completed: boolean,
    context?: LearningContext,
    signal?: AbortSignal,
  ): Promise<LearningPath> {
    return request(`/learners/${learnerId}/paths/${encodeURIComponent(nodeId)}`, {
      method: "POST",
      body: JSON.stringify({ completed, ...context }),
      signal,
    });
  },

  askTutor(
    learnerId: string,
    question: string,
    context?: LearningContext,
    signal?: AbortSignal,
  ): Promise<TutorAnswer> {
    return request(`/learners/${learnerId}/tutor`, {
      method: "POST",
      body: JSON.stringify({ question, ...context }),
      signal,
    });
  },

  async getAssessmentQuestions(
    learnerId?: string,
    runId?: string,
    signal?: AbortSignal,
  ): Promise<AssessmentQuestion[]> {
    const query = new URLSearchParams();
    if (learnerId) query.set("learnerId", learnerId);
    if (runId) query.set("runId", runId);
    const payload = await request<{ questions: AssessmentQuestion[] }>(
      `/assessments/questions${query.size ? `?${query}` : ""}`,
      { signal },
    );
    return payload.questions;
  },

  submitAssessment(
    learnerId: string,
    answers: Record<string, number>,
    runId?: string,
    signal?: AbortSignal,
  ): Promise<AssessmentResult> {
    return request(`/learners/${learnerId}/assessments`, {
      method: "POST",
      body: JSON.stringify({ phase: "post", answers, ...(runId ? { runId } : {}) }),
      signal,
    });
  },

  resourceDownloadUrl(resourceId: string): string {
    return `${API_BASE}/resources/${resourceId}/download`;
  },
};

export const knowledgeApi = {
  getOverview(): Promise<KnowledgeOverview> {
    return request("/knowledge/overview");
  },

  async listCourses(): Promise<Course[]> {
    const payload = await request<
      KnowledgeList<Course> & { courses?: Course[] }
    >("/courses");
    return payload.items ?? payload.courses ?? [];
  },

  createCourse(input: CourseInput): Promise<Course> {
    return request("/courses", {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        description: input.description ?? "",
        color: input.color ?? "#e25d3f",
      }),
    });
  },

  updateCourse(courseId: string, input: CourseInput): Promise<Course> {
    return request(`/courses/${encodeURIComponent(courseId)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteCourse(courseId: string): Promise<void> {
    return emptyRequest(`/courses/${encodeURIComponent(courseId)}`);
  },

  async listAssets(courseId: string): Promise<KnowledgeAsset[]> {
    const payload = await request<
      KnowledgeList<KnowledgeAsset> & { assets?: KnowledgeAsset[] }
    >(
      `/courses/${encodeURIComponent(courseId)}/assets`,
    );
    return payload.items ?? payload.assets ?? [];
  },

  browseAssets(offset: number, signal: AbortSignal): Promise<KnowledgeAssetPage> {
    return request(`/assets?limit=24&offset=${offset}`, { signal });
  },

  uploadAsset(
    courseId: string,
    file: File,
    options: { title?: string; tags?: string[] } = {},
    signal?: AbortSignal,
  ): Promise<AssetDetail> {
    const body = new FormData();
    body.append("file", file);
    if (options.title?.trim()) body.append("title", options.title.trim());
    if (options.tags?.length) body.append("tags", options.tags.join(","));
    return formRequest(`/courses/${encodeURIComponent(courseId)}/assets`, body, "POST", signal);
  },

  createNote(
    courseId: string,
    note: { title: string; content: string; tags?: string[] },
  ): Promise<AssetDetail> {
    return request(`/courses/${encodeURIComponent(courseId)}/notes`, {
      method: "POST",
      body: JSON.stringify({
        title: note.title,
        content: note.content,
        tags: note.tags ?? [],
      }),
    });
  },

  getAsset(assetId: string, signal?: AbortSignal): Promise<AssetDetail> {
    return request(`/assets/${encodeURIComponent(assetId)}`, { signal });
  },

  translateAsset(assetId: string, signal?: AbortSignal): Promise<AssetDetail> {
    return request(`/assets/${encodeURIComponent(assetId)}/translate`, { method: "POST", signal });
  },

  deleteAsset(assetId: string): Promise<void> {
    return emptyRequest(`/assets/${encodeURIComponent(assetId)}`);
  },

  async search(
    query: string,
    tag?: string,
    courseId?: string,
  ): Promise<KnowledgeChunk[]> {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (tag?.trim()) params.set("tag", tag.trim());
    if (courseId?.trim()) params.set("courseId", courseId.trim());
    const suffix = params.size ? `?${params.toString()}` : "";
    const payload = await request<
      KnowledgeSearchResult & { results?: KnowledgeChunk[] }
    >(
      `/knowledge/search${suffix}`,
    );
    return payload.items ?? payload.results ?? [];
  },

  assetFileUrl(assetId: string): string {
    return `${API_BASE}/assets/${encodeURIComponent(assetId)}/file`;
  },
};

export const learningConnectorApi = {
  status(): Promise<LearningConnectorStatus> {
    return request("/learning/chaoxing/status");
  },

  startLogin(): Promise<LearningLogin> {
    return request("/learning/chaoxing/login", { method: "POST" });
  },

  pollLogin(loginId: string): Promise<LearningLoginResult> {
    return request(`/learning/chaoxing/login/${encodeURIComponent(loginId)}`);
  },

  refreshLogin(loginId: string): Promise<LearningLogin> {
    return request(
      `/learning/chaoxing/login/${encodeURIComponent(loginId)}/refresh`,
      { method: "POST" },
    );
  },

  cancelLogin(loginId: string): Promise<void> {
    return emptyRequest(
      `/learning/chaoxing/login/${encodeURIComponent(loginId)}`,
    );
  },

  qrUrl(loginId: string, revision: number): string {
    return `${API_BASE}/learning/chaoxing/login/${encodeURIComponent(loginId)}/qr?revision=${revision}`;
  },

  createPreview(): Promise<LearningImportPreview> {
    return request("/learning/chaoxing/previews", { method: "POST" });
  },

  loadCourseDocuments(
    previewId: string,
    courseId: string,
    signal?: AbortSignal,
  ): Promise<LearningImportPreview> {
    return request(
      `/learning/chaoxing/previews/${encodeURIComponent(previewId)}` +
        `/courses/${encodeURIComponent(courseId)}/documents`,
      { method: "POST", signal },
    );
  },

  loadCourseChapters(
    previewId: string,
    courseId: string,
    signal?: AbortSignal,
  ): Promise<LearningImportPreview> {
    return request(
      `/learning/chaoxing/previews/${encodeURIComponent(previewId)}` +
        `/courses/${encodeURIComponent(courseId)}/chapters`,
      { method: "POST", signal },
    );
  },

  previewZip(file: File): Promise<LearningImportPreview> {
    const body = new FormData();
    body.append("file", file);
    return formRequest("/learning/imports/zip/previews", body);
  },

  createImport(
    previewId: string,
    mappings: LearningFolderMapping[],
  ): Promise<LearningImportJob> {
    return request("/learning/imports", {
      method: "POST",
      body: JSON.stringify({ previewId, mappings }),
    });
  },

  getImport(jobId: string): Promise<LearningImportDetail> {
    return request(`/learning/imports/${encodeURIComponent(jobId)}`);
  },

  cancelImport(jobId: string): Promise<LearningImportJob> {
    return request(
      `/learning/imports/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST" },
    );
  },

  retryImport(jobId: string): Promise<LearningImportJob> {
    return request(
      `/learning/imports/${encodeURIComponent(jobId)}/retry`,
      { method: "POST" },
    );
  },

  disconnect(): Promise<void> {
    return emptyRequest("/learning/chaoxing/connection");
  },
};
