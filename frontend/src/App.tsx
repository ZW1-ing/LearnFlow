import {
  BookOpenCheck,
  BrainCircuit,
  ChartNoAxesCombined,
  GraduationCap,
  Home,
  Map,
  Route,
  Sparkles,
} from "lucide-react";
import { useState } from "react";

const navigation = [
  { id: "home", label: "首页", icon: Home },
  { id: "profile", label: "学习画像", icon: BrainCircuit },
  { id: "studio", label: "资源工作室", icon: Sparkles },
  { id: "path", label: "学习路径", icon: Route },
  { id: "tutor", label: "智能辅导", icon: GraduationCap },
  { id: "assessment", label: "效果评估", icon: ChartNoAxesCombined },
];

function App() {
  const [active, setActive] = useState("home");
  const current = navigation.find((item) => item.id === active) ?? navigation[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <BookOpenCheck size={25} strokeWidth={1.8} />
          </div>
          <div>
            <strong>知序 LearnFlow</strong>
            <span>AI 个性化学习系统</span>
          </div>
        </div>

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
            <span>人工智能导论</span>
          </div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <span className="eyebrow">AI INTRODUCTION · PERSONALIZED</span>
            <h1>{current.label}</h1>
          </div>
          <div className="mode-chip">
            <span className="status-dot" />
            演示模型
          </div>
        </header>

        <section className="hero-card">
          <div>
            <span className="eyebrow">LEARNING, WITH CONTEXT</span>
            <h2>每一次生成，都从理解你开始。</h2>
            <p>
              画像决定资源难度、媒介和顺序，练习与评估继续更新学习路径。
              六类资源由不同智能体协作完成。
            </p>
          </div>
          <div className="hero-orbit" aria-hidden="true">
            <span>画像</span>
            <span>资源</span>
            <span>路径</span>
          </div>
        </section>

        <section className="empty-state">
          <span className="section-index">01</span>
          <div>
            <h3>从一位演示学生开始</h3>
            <p>选好起点后，完成画像访谈、资源生成、辅导与评估闭环。</p>
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
