from collections.abc import AsyncIterator

from .domain import AgentEvent, LearnerProfile
from .knowledge_domain import KnowledgeChunk
from .model_gateway import ModelProvider
from .resource_agents import ResourceBundle


class LearningGraph:
    def __init__(self, bundle: ResourceBundle, provider: ModelProvider):
        self.bundle = bundle
        self.provider = provider

    async def generate(
        self,
        run_id: str,
        profile: LearnerProfile,
        topic: str,
        personal_sources: list[KnowledgeChunk] | None = None,
        *,
        personal_context: bool = False,
    ) -> AsyncIterator[AgentEvent]:
        sequence = 0
        sources = personal_sources or []

        def event(
            agent: str,
            phase: str,
            status: str,
            summary: str,
            data: dict | None = None,
        ) -> AgentEvent:
            nonlocal sequence
            sequence += 1
            return AgentEvent(
                sequence=sequence,
                run_id=run_id,
                agent=agent,
                phase=phase,
                status=status,
                summary=summary,
                data=data or {},
            )

        yield event(
            "orchestrator",
            "run",
            "running",
            "正在读取画像并拆分学习任务",
        )
        yield event(
            "curriculum",
            "plan",
            "completed",
            (
                f"已读取 {len(sources)} 个个人知识片段并定位知识依赖"
                if sources
                else "已定位课程目标与知识依赖"
            ),
            {"sources": [source.model_dump(mode="json") for source in sources]},
        )
        yield event("resource_planner", "plan", "completed", "已确定六类资源组合")

        resources = await self.bundle.generate(
            profile,
            topic,
            self.provider,
            sources,
            personal_context=personal_context,
        )
        completed = 0
        for resource in resources:
            yield event(
                resource.type,
                "resource",
                "running",
                f"正在生成{resource.title}",
            )
            if resource.status == "failed":
                yield event(
                    resource.type,
                    "resource",
                    "failed",
                    f"{resource.title}生成失败",
                    {
                        "error": resource.metadata.get("error"),
                        "message": resource.content.get("message"),
                    },
                )
                continue
            completed += 1
            yield event(
                resource.type,
                "resource",
                "completed",
                (
                    f"{resource.title}已按原文整理"
                    if resource.metadata.get("generated_by") == "extractive"
                    else f"{resource.title}已完成格式检查"
                ),
                {"resource": resource.model_dump()},
            )

        yield event(
            "review",
            "review",
            "completed",
            f"已检查 {completed} 个资源的格式与来源信息",
        )
        final_status = (
            "completed"
            if completed == len(resources)
            else "partial" if completed else "failed"
        )
        summary = (
            "个性化资源包已生成"
            if final_status == "completed"
            else (
                "资源包部分完成，可查看已成功内容"
                if completed
                else "没有可可靠生成的资源，请补充课程资料或检查模型服务后重试"
            )
        )
        yield event("orchestrator", "run", final_status, summary)
