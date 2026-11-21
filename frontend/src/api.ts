import type {
  AgentEvent,
  AssessmentQuestion,
  AssessmentResult,
  Learner,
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? `请求失败：${response.status}`);
  }
  return response.json() as Promise<T>;
}

export const api = {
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

  chatProfile(learnerId: string, message: string): Promise<ProfileUpdate> {
    return request(`/learners/${learnerId}/profile/chat`, {
      method: "POST",
      body: JSON.stringify({ message }),
    });
  },

  createRun(learnerId: string, topic: string) {
    return request<{ id: string }>(`/learners/${learnerId}/runs`, {
      method: "POST",
      body: JSON.stringify({ topic }),
    });
  },

  getRun(runId: string): Promise<RunSnapshot> {
    return request(`/runs/${runId}`);
  },

  async streamRun(
    runId: string,
    onEvent: (event: AgentEvent) => void,
  ): Promise<void> {
    const response = await fetch(`${API_BASE}/runs/${runId}/stream`);
    if (!response.ok || !response.body) {
      throw new Error("无法连接生成进度流");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    const consume = (block: string) => {
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (!data) return;
      try {
        onEvent(JSON.parse(data) as AgentEvent);
      } catch {
        // A malformed event must not freeze the rest of the stream.
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      blocks.forEach(consume);
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
  },

  createPath(learnerId: string): Promise<LearningPath> {
    return request(`/learners/${learnerId}/paths`, { method: "POST" });
  },

  askTutor(learnerId: string, question: string): Promise<TutorAnswer> {
    return request(`/learners/${learnerId}/tutor`, {
      method: "POST",
      body: JSON.stringify({ question }),
    });
  },

  async getAssessmentQuestions(): Promise<AssessmentQuestion[]> {
    const payload = await request<{ questions: AssessmentQuestion[] }>(
      "/assessments/questions",
    );
    return payload.questions;
  },

  submitAssessment(
    learnerId: string,
    answers: Record<string, number>,
  ): Promise<AssessmentResult> {
    return request(`/learners/${learnerId}/assessments`, {
      method: "POST",
      body: JSON.stringify({ phase: "post", answers }),
    });
  },

  resourceDownloadUrl(resourceId: string): string {
    return `${API_BASE}/resources/${resourceId}/download`;
  },
};
