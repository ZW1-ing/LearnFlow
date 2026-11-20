export interface ProfileDimension {
  value: string;
  evidence: string;
  confidence: number;
  updated_at: string;
}

export interface LearnerProfile {
  dimensions: Record<string, ProfileDimension>;
  mastery: Record<string, number>;
}

export interface Persona {
  id: string;
  name: string;
  label: string;
  summary: string;
  profile: LearnerProfile;
}

export interface Learner {
  id: string;
  name: string;
  course_id: string;
  persona_id: string | null;
  profile: LearnerProfile;
}

export interface ProfileUpdate {
  profile: LearnerProfile;
  assistant_message: string;
  changed_dimensions: string[];
}

export interface AgentEvent {
  sequence: number;
  run_id: string;
  agent: string;
  phase: string;
  status: string;
  summary: string;
  data: {
    resource?: LearningResource;
    error?: string;
  };
  created_at: string;
}

export interface LearningResource {
  id: string | null;
  type: string;
  title: string;
  knowledge_point: string;
  content: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: string;
}

export interface RunSnapshot {
  id: string;
  learner_id: string;
  topic: string;
  status: string;
  progress: number;
  events: AgentEvent[];
  resources: LearningResource[];
}

export interface TutorSource {
  title: string;
  module: string;
  knowledge_point: string;
  path: string;
}

export interface TutorAnswer {
  text: string;
  sources: TutorSource[];
  refused: boolean;
  refusal_reason: string | null;
}

export interface AssessmentQuestion {
  id: string;
  stem: string;
  options: string[];
  knowledge_point: string;
  explanation: string;
}

export interface AssessmentResult {
  score: number;
  correct_count: number;
  total: number;
  mastery: Record<string, number>;
  updated_profile: LearnerProfile;
  recommendation: string;
}

export interface PathNode {
  id: string;
  title: string;
  topic: string;
  status: string;
  dependency: string | null;
  recommendation: string;
  resource_types: string[];
}

export interface LearningPath {
  id: string;
  learner_id: string;
  title: string;
  nodes: PathNode[];
  adjustment_note: string;
}
