import {
  BookOpenCheck,
  BrainCircuit,
  ChartNoAxesCombined,
  GraduationCap,
  Home,
  Map,
  RotateCcw,
  Route,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "./api";
import AssessmentPage from "./pages/AssessmentPage";
import HomePage from "./pages/HomePage";
import PathPage from "./pages/PathPage";
import ProfilePage from "./pages/ProfilePage";
import StudioPage from "./pages/StudioPage";
import TutorPage from "./pages/TutorPage";
import type {
  Learner,
  LearnerProfile,
  Persona,
  ProfileUpdate,
} from "./types";

const navigation = [
  { id: "home", label: "首页", icon: Home },
  { id: "profile", label: "学习画像", icon: BrainCircuit },
  { id: "studio", label: "资源工作室", icon: Sparkles },
  { id: "path", label: "学习路径", icon: Route },
  { id: "tutor", label: "智能辅导", icon: GraduationCap },
  { id: "assessment", label: "效果评估", icon: ChartNoAxesCombined },
];

const headings: Record<string, { title: string; subtitle: string }> = {
  home: { title: "学习工作台", subtitle: "PERSONAL LEARNING WORKSPACE" },
  profile: { title: "学习画像", subtitle: "PROFILE & EVIDENCE" },
  studio: { title: "资源工作室", subtitle: "MULTI-AGENT RESOURCE STUDIO" },
  path: { title: "学习路径", subtitle: "ADAPTIVE LEARNING ROUTE" },
  tutor: { title: "智能辅导", subtitle: "EVIDENCE-GROUNDED TUTOR" },
  assessment: { title: "效果评估", subtitle: "MASTERY & FEEDBACK" },
};

const STORAGE_KEY = "learnflow_learner";

function readStoredLearner(): Learner | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Learner) : null;
  } catch {
    return null;
  }
}

function App() {
  const [active, setActive] = useState("home");
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [learner, setLearner] = useState<Learner | null>(() => readStoredLearner());
  const [loadingPersonas, setLoadingPersonas] = useState(true);
  const [personaError, setPersonaError] = useState<string | null>(null);
  const [busyPersona, setBusyPersona] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let activeRequest = true;
    setLoadingPersonas(true);
    setPersonaError(null);
    api
      .getPersonas()
      .then((items) => {
        if (activeRequest) setPersonas(items);
      })
      .catch((caught) => {
        if (activeRequest) {
          setPersonaError(
            caught instanceof Error ? caught.message : "请先启动 FastAPI 后端",
          );
        }
      })
      .finally(() => {
        if (activeRequest) setLoadingPersonas(false);
      });
    return () => {
      activeRequest = false;
    };
  }, [reloadToken]);

  const persistLearner = (value: Learner | null) => {
    setLearner(value);
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  };

  const startPersona = async (personaId: string) => {
    setBusyPersona(personaId);
    setPersonaError(null);
    try {
      const created = await api.createLearner(personaId);
      persistLearner(created);
      setActive("profile");
    } catch (caught) {
      setPersonaError(caught instanceof Error ? caught.message : "创建学习者失败");
    } finally {
      setBusyPersona(null);
    }
  };

  const updateProfile = (update: ProfileUpdate | LearnerProfile) => {
    if (!learner) return;
    const profile = "profile" in update ? update.profile : update;
    persistLearner({ ...learner, profile });
  };

  const resetLearner = () => {
    persistLearner(null);
    setActive("home");
  };

  const currentHeading = headings[active] ?? headings.home;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => setActive("home")}>
          <span className="brand-mark">
            <BookOpenCheck size={25} strokeWidth={1.8} />
          </span>
          <span>
            <strong>知序 LearnFlow</strong>
            <small>AI 个性化学习系统</small>
          </span>
        </button>

        <nav aria-label="主要导航">
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                className={active === item.id ? "nav-item active" : "nav-item"}
                key={item.id}
                onClick={() => setActive(item.id)}
                aria-current={active === item.id ? "page" : undefined}
              >
                <Icon size={19} strokeWidth={1.8} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-note">
          <Map size={17} />
          <div>
            <strong>当前课程</strong>
            <span>人工智能导论 · 5 模块</span>
          </div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <span className="eyebrow">{currentHeading.subtitle}</span>
            <h1>{currentHeading.title}</h1>
          </div>
          <div className="topbar-actions">
            {learner ? (
              <button className="learner-chip" onClick={resetLearner}>
                <span>{learner.name.slice(0, 1)}</span>
                <div>
                  <strong>{learner.name}</strong>
                  <small>切换演示学生</small>
                </div>
                <RotateCcw size={14} />
              </button>
            ) : null}
            <div className="mode-chip">
              <span className="status-dot" />
              演示模型
            </div>
          </div>
        </header>

        {active === "home" ? (
          <HomePage
            personas={personas}
            loading={loadingPersonas}
            error={personaError}
            busyPersona={busyPersona}
            onStart={startPersona}
            onRetry={() => setReloadToken((value) => value + 1)}
          />
        ) : null}
        {active === "profile" ? (
          <ProfilePage
            learner={learner}
            onProfileUpdated={updateProfile}
            onNeedLearner={() => setActive("home")}
          />
        ) : null}
        {active === "studio" ? (
          <StudioPage learner={learner} onNeedLearner={() => setActive("home")} />
        ) : null}
        {active === "path" ? (
          <PathPage learner={learner} onNeedLearner={() => setActive("home")} />
        ) : null}
        {active === "tutor" ? (
          <TutorPage learner={learner} onNeedLearner={() => setActive("home")} />
        ) : null}
        {active === "assessment" ? (
          <AssessmentPage
            learner={learner}
            onNeedLearner={() => setActive("home")}
            onProfileUpdated={updateProfile}
          />
        ) : null}
      </main>
    </div>
  );
}

export default App;
