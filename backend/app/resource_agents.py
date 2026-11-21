from html import escape
import json

from pydantic import BaseModel, Field

from .domain import LearnerProfile, utc_now
from .knowledge_domain import KnowledgeChunk
from .model_gateway import ModelProvider


class LearningResource(BaseModel):
    id: str | None = None
    type: str
    title: str
    knowledge_point: str
    content: dict
    metadata: dict = Field(default_factory=dict)
    status: str = "verified"
    created_at: str = Field(default_factory=utc_now)


TOPIC_CONTENT = {
    "神经网络": {
        "big_idea": "神经网络通过多层可学习单元逐步提取特征，并用损失函数和反向传播调整参数。",
        "chain": ["输入与特征", "加权求和", "激活函数", "前向传播", "损失计算", "反向传播"],
        "example": "判断一张图片是否包含猫时，网络会从边缘、纹理逐步组合出更高层特征。",
        "code": "def relu(x):\n    return max(0, x)\n\nprint(relu(-2), relu(3))",
        "output": "0 3",
        "misconception": "参数多不等于模型一定更懂语义，数据偏差和过拟合仍会导致错误。",
    },
    "机器学习": {
        "big_idea": "机器学习从数据中学习可用于新样本的规律，关键指标是泛化而不是训练集记忆。",
        "chain": ["任务定义", "数据划分", "模型选择", "训练优化", "验证评估", "部署监测"],
        "example": "用历史邮件训练垃圾邮件分类器，并在从未见过的邮件上检验效果。",
        "code": "samples = [1, 2, 3, 4]\nmean = sum(samples) / len(samples)\nprint(mean)",
        "output": "2.5",
        "misconception": "测试集反复调参后就不再是独立检验集，容易得到过于乐观的结论。",
    },
    "搜索与问题求解": {
        "big_idea": "搜索把问题表示为状态空间，通过扩展节点寻找从初始状态到目标状态的路径。",
        "chain": ["状态定义", "动作定义", "代价设置", "frontier 扩展", "目标检测", "路径回溯"],
        "example": "地图导航把路口当成状态，把道路当成动作，把行驶时间当成路径代价。",
        "code": "from collections import deque\nqueue = deque(['A'])\nqueue.append('B')\nprint(queue.popleft())",
        "output": "A",
        "misconception": "深度优先并不保证最短路径，广度优先也要先确认动作代价是否一致。",
    },
    "人工智能伦理": {
        "big_idea": "可信人工智能需要同时处理公平、隐私、版权、问责和安全边界。",
        "chain": ["识别影响对象", "评估数据风险", "设置权限", "测试失败模式", "建立申诉", "持续监测"],
        "example": "招聘筛选系统必须监测不同群体的误差，并允许人工复核有争议的决定。",
        "code": "def mask_email(value):\n    name, domain = value.split('@')\n    return name[0] + '***@' + domain\n\nprint(mask_email('student@example.com'))",
        "output": "s***@example.com",
        "misconception": "提示词要求“不要泄露隐私”不能替代访问控制和日志脱敏。",
    },
}


def _topic_content(topic: str) -> dict:
    return TOPIC_CONTENT.get(topic, TOPIC_CONTENT["神经网络"])


def _dimension_value(profile: LearnerProfile, name: str, fallback: str) -> str:
    dimension = profile.dimensions.get(name)
    return dimension.value if dimension else fallback


def _difficulty(profile: LearnerProfile) -> str:
    foundation = _dimension_value(profile, "编程基础", "入门")
    return "入门" if foundation in {"零基础", "入门"} else "进阶"


def _personalization_reason(profile: LearnerProfile) -> str:
    goal = _dimension_value(profile, "学习目标", "理解课程")
    preference = _dimension_value(profile, "资源偏好", "图解")
    weakness = _dimension_value(profile, "当前薄弱点", "核心概念")
    return f"围绕“{goal}”，优先采用{preference}，并补强{weakness}。"


class ResourceBundle:
    """Six role-specific agents rendered behind one stable bundle interface."""

    def generate(
        self,
        profile: LearnerProfile,
        topic: str,
        provider: ModelProvider,
        personal_sources: list[KnowledgeChunk] | None = None,
    ) -> list[LearningResource]:
        safe_topic = escape(topic)
        sources = personal_sources or []
        data = _topic_content(topic)
        source_payload = [
            {
                "assetId": source.asset_id,
                "assetTitle": source.asset_title,
                "courseTitle": source.course_title,
                "title": source.title,
                "excerpt": source.excerpt[:220],
            }
            for source in sources[:6]
        ]
        if source_payload:
            excerpts = [source["excerpt"] for source in source_payload]
            data = {
                **data,
                "big_idea": excerpts[0],
                "chain": [
                    source["title"] for source in source_payload
                ] or data["chain"],
                "example": (
                    excerpts[1]
                    if len(excerpts) > 1
                    else data["example"]
                ),
            }
        difficulty = _difficulty(profile)
        reason = _personalization_reason(profile)
        minutes = 25 if difficulty == "入门" else 40
        metadata = {
            "difficulty": difficulty,
            "estimated_minutes": minutes,
            "personalization_reason": reason,
            "sources": source_payload,
        }

        document = self._document(topic, data, metadata, source_payload)
        mindmap = self._mindmap(topic, data, metadata)
        quiz = self._quiz(topic, data, difficulty, metadata)
        codelab = self._codelab(topic, data, difficulty, metadata)
        slides = self._slides(topic, data, metadata)
        animation = self._animation(topic, data, safe_topic, metadata)

        return [document, mindmap, quiz, codelab, slides, animation]

    def _document(
        self,
        topic: str,
        data: dict,
        metadata: dict,
        sources: list[dict],
    ) -> LearningResource:
        chain = " → ".join(data["chain"])
        source_section = ""
        if sources:
            citations = "\n".join(
                f"- 《{source['assetTitle']}》 · {source['title']}"
                for source in sources
            )
            source_section = f"""

## 来自你的资料

{citations}

以上内容来自当前课程的个人知识库，可在资料详情中继续追溯原文。
"""
        markdown = f"""# {topic}：从直觉到原理

## 你的学习入口

{data["big_idea"]}

## 一张图看懂过程

`{chain}`

## 场景例子

{data["example"]}

## 常见误区

{data["misconception"]}

## 自检

请尝试不用术语复述：输入是什么、系统做了什么、结果为什么可能出错？
{source_section}"""
        return LearningResource(
            type="document",
            title=f"{topic}·个性化讲解",
            knowledge_point=topic,
            content={"markdown": markdown},
            metadata=metadata,
        )

    def _mindmap(self, topic: str, data: dict, metadata: dict) -> LearningResource:
        children = [
            {"id": f"{index}-concept", "label": item}
            for index, item in enumerate(data["chain"], start=1)
        ]
        children.append({"id": "pitfall", "label": "常见误区"})
        return LearningResource(
            type="mindmap",
            title=f"{topic}知识地图",
            knowledge_point=topic,
            content={
                "root": {
                    "id": "root",
                    "label": topic,
                    "children": children,
                }
            },
            metadata=metadata,
        )

    def _quiz(
        self,
        topic: str,
        data: dict,
        difficulty: str,
        metadata: dict,
    ) -> LearningResource:
        level = "基础理解" if difficulty == "入门" else "迁移应用"
        return LearningResource(
            type="quiz",
            title=f"{topic}·{level}练习",
            knowledge_point=topic,
            content={
                "questions": [
                    {
                        "id": "q1",
                        "stem": f"关于“{topic}”，下面哪项最符合核心思想？",
                        "options": [
                            data["big_idea"],
                            "参数量越多，结论一定越正确",
                            "只要演示成功，就不需要测试",
                        ],
                        "answer": 0,
                        "explanation": data["big_idea"],
                    },
                    {
                        "id": "q2",
                        "stem": "下面哪项最能降低形成错误结论的风险？",
                        "options": [
                            "只看一个成功案例",
                            "先明确任务与评价标准，再检查独立数据",
                            "删除失败样本",
                        ],
                        "answer": 1,
                        "explanation": "明确目标并用独立数据评估，有助于发现偏差与泛化问题。",
                    },
                    {
                        "id": "q3",
                        "stem": "学习中遇到反例时，合理做法是什么？",
                        "options": [
                            "忽略反例",
                            "改写反例",
                            "分析反例暴露的边界并更新理解",
                        ],
                        "answer": 2,
                        "explanation": "反例是检验概念边界和修正理解的重要证据。",
                    },
                ]
            },
            metadata=metadata,
        )

    def _codelab(
        self,
        topic: str,
        data: dict,
        difficulty: str,
        metadata: dict,
    ) -> LearningResource:
        if difficulty == "入门":
            starter = "# 将代码补全后运行\n# 观察输入如何变成输出\ndef experiment(value):\n    pass\n"
            task = "补全函数并解释每行代码的作用。"
        else:
            starter = "# 编写实验：改变输入并记录三种边界情况\ndef experiment(values):\n    pass\n"
            task = "实现更通用的版本，并比较正常、边界和异常输入。"
        return LearningResource(
            type="codelab",
            title=f"{topic}代码实验",
            knowledge_point=topic,
            content={
                "language": "python",
                "task": task,
                "starter": starter,
                "solution": data["code"],
                "expected_output": data["output"],
                "explanation": data["big_idea"],
            },
            metadata=metadata,
        )

    def _slides(self, topic: str, data: dict, metadata: dict) -> LearningResource:
        return LearningResource(
            type="slides",
            title=f"{topic}微课件",
            knowledge_point=topic,
            content={
                "slides": [
                    {
                        "title": topic,
                        "kicker": "个性化微课",
                        "body": data["big_idea"],
                    },
                    {
                        "title": "过程链",
                        "kicker": "Know the flow",
                        "body": " → ".join(data["chain"]),
                    },
                    {
                        "title": "生活化例子",
                        "kicker": "Make it concrete",
                        "body": data["example"],
                    },
                    {
                        "title": "需要警惕",
                        "kicker": "Check assumptions",
                        "body": data["misconception"],
                    },
                ]
            },
            metadata=metadata,
        )

    def _animation(
        self,
        topic: str,
        data: dict,
        safe_topic: str,
        metadata: dict,
    ) -> LearningResource:
        steps = "".join(
            f'<li style="--i:{index}"><span>{index + 1}</span>{escape(step)}</li>'
            for index, step in enumerate(data["chain"])
        )
        html = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    *{{box-sizing:border-box}}body{{margin:0;font-family:ui-sans-serif,system-ui;background:#f5f0e7;color:#15324a}}
    main{{min-height:100vh;padding:clamp(24px,7vw,72px);display:grid;align-content:center;overflow:hidden}}
    small{{letter-spacing:.18em;color:#e25d3f;font-weight:700}}h1{{font-size:clamp(36px,8vw,86px);margin:.2em 0}}
    p{{font-size:clamp(16px,2.4vw,24px);max-width:850px;line-height:1.7}}
    ol{{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}}
    li{{padding:18px;border:1px solid #c8c0b3;background:#fffaf0;border-radius:18px;animation:rise .7s ease backwards;animation-delay:calc(var(--i)*.16s)}}
    li span{{display:block;font-size:12px;color:#e25d3f}}@keyframes rise{{from{{opacity:0;transform:translateY(18px)}}}}
  </style>
</head>
<body><main>
  <small>THINK · TRY · REFLECT</small>
  <h1>{safe_topic}</h1>
  <p>{escape(data["big_idea"])}</p>
  <ol>{steps}</ol>
</main></body></html>"""
        return LearningResource(
            type="animation",
            title=f"{topic}动画微课",
            knowledge_point=topic,
            content={"html": html, "duration_seconds": 18},
            metadata=metadata,
        )

    def serialize_for_prompt(self, resource: LearningResource) -> str:
        return json.dumps(resource.model_dump(), ensure_ascii=False)
