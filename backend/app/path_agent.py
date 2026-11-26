import hashlib
from uuid import uuid4

from pydantic import BaseModel, Field

from .domain import Learner, utc_now
from .knowledge_domain import Course, KnowledgeChunk


class PathNode(BaseModel):
    id: str
    title: str
    topic: str
    status: str
    dependency: str | None = None
    recommendation: str
    resource_types: list[str]


class LearningPath(BaseModel):
    id: str = Field(default_factory=lambda: uuid4().hex)
    learner_id: str
    title: str
    nodes: list[PathNode]
    adjustment_note: str
    created_at: str = Field(default_factory=utc_now)


TOPICS = {
    "人工智能概述": {
        "id": "node-overview",
        "title": "建立人工智能的基本坐标系",
        "dependency": None,
    },
    "搜索与问题求解": {
        "id": "node-search",
        "title": "理解状态、动作与启发式搜索",
        "dependency": "人工智能概述",
    },
    "机器学习": {
        "id": "node-machine-learning",
        "title": "从数据中学习可泛化的规律",
        "dependency": "人工智能概述",
    },
    "神经网络": {
        "id": "node-neural-networks",
        "title": "理解前向传播、损失与反向传播",
        "dependency": "机器学习",
    },
    "人工智能伦理": {
        "id": "node-ethics",
        "title": "把公平、隐私和问责纳入设计",
        "dependency": "神经网络",
    },
}


class PathAgent:
    def build(
        self,
        learner: Learner,
        completed: set[str] | None = None,
    ) -> LearningPath:
        profile = learner.profile
        weak_dimension = profile.dimensions.get("当前薄弱点")
        weak_point = weak_dimension.value if weak_dimension else "机器学习"
        goal_dimension = profile.dimensions.get("学习目标")
        goal = goal_dimension.value if goal_dimension else "系统学习"
        preference_dimension = profile.dimensions.get("资源偏好")
        preference = preference_dimension.value if preference_dimension else "图解"

        topics = list(TOPICS)
        if weak_point in topics:
            topics.remove(weak_point)
            topics.insert(1, weak_point)
        topics[1:] = sorted(
            topics[1:],
            key=lambda point: profile.mastery.get(point, 0.5),
        )

        resource_types = ["document", "mindmap"]
        if "题" in preference or goal == "准备考试":
            resource_types.extend(["quiz", "slides"])
        elif "代码" in preference or goal == "完成项目":
            resource_types.extend(["codelab", "animation"])
        else:
            resource_types.extend(["animation", "slides"])

        nodes = []
        previous_topic = None
        for topic in topics:
            node = TOPICS[topic]
            nodes.append(
                PathNode(
                    id=node["id"],
                    title=node["title"],
                    topic=topic,
                    status=self._status(node["id"], completed),
                    dependency=previous_topic,
                    recommendation=(
                        f"因为你的目标是“{goal}”，且当前需要加强“{weak_point}”，"
                        f"本节点优先使用{preference}类资源。"
                        + (
                            f"测评掌握度为 {round(profile.mastery[topic] * 100)}%，"
                            "后续练习会优先巩固掌握度较低的知识点。"
                            if topic in profile.mastery
                            else ""
                        )
                    ),
                    resource_types=resource_types,
                )
            )
            previous_topic = topic

        # The first unfinished node is the one to work on next.
        first_open = next(
            (node for node in nodes if node.status != "completed"), None
        )
        for node in nodes:
            if node is first_open:
                node.status = "current"
        return LearningPath(
            learner_id=learner.id,
            title=f"{learner.name}的《人工智能导论》学习路径",
            nodes=nodes,
            adjustment_note=(
                f"路径已依据“{goal}”和薄弱点“{weak_point}”重排；"
                "完成练习后系统会再次调整。"
            ),
        )

    def build_personal(
        self,
        learner: Learner,
        course: Course,
        sources: list[KnowledgeChunk],
        completed: set[str],
        topic: str | None = None,
    ) -> LearningPath:
        points = list(dict.fromkeys(source.title for source in sources))
        mastery = learner.profile.mastery
        points.sort(
            key=lambda point: (
                mastery.get(f"{course.id}:{point}", 0.5),
                0 if topic and topic in point else 1,
            )
        )
        preference_dimension = learner.profile.dimensions.get("资源偏好")
        preference = preference_dimension.value if preference_dimension else "讲解和图解"
        nodes = []
        for point in points:
            digest = hashlib.sha256(f"{course.id}:{point}".encode()).hexdigest()[:20]
            node_id = f"course-{digest}"
            score = mastery.get(f"{course.id}:{point}")
            recommendation = (
                f"依据《{course.title}》中“{point}”的个人资料，使用{preference}进行学习。"
            )
            recommendation += (
                f"测评掌握度为 {round(score * 100)}%，"
                + ("建议先补强再复测。" if score < 0.8 else "可结合应用练习巩固。")
                if score is not None
                else "尚未测评，可先阅读来源并进行自检。"
            )
            nodes.append(
                PathNode(
                    id=node_id,
                    title=point,
                    topic=point,
                    status=self._status(node_id, completed),
                    dependency=None,
                    recommendation=recommendation,
                    resource_types=["document", "mindmap", "quiz"],
                )
            )
        first_open = next((node for node in nodes if node.status != "completed"), None)
        if first_open is not None:
            first_open.status = "current"
        return LearningPath(
            learner_id=learner.id,
            title=f"{learner.name}的《{course.title}》学习路径",
            nodes=nodes,
            adjustment_note=(
                "根据课程资料和测评掌握度安排学习顺序；手动完成的节点会保留。"
                if nodes
                else "当前课程还没有可读取的知识片段，请先添加笔记或上传可解析的资料。"
            ),
        )

    @staticmethod
    def _status(node_id: str, completed: set[str] | None) -> str:
        if completed and node_id in completed:
            return "completed"
        return "planned"
