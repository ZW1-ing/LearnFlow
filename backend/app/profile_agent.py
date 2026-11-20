import re

from .domain import LearnerProfile, ProfileDimension, ProfileUpdate


DIMENSION_ORDER = [
    "先修知识",
    "学习目标",
    "认知风格",
    "当前薄弱点",
    "资源偏好",
    "学习节奏",
    "编程基础",
    "兴趣方向",
]

RULES: dict[str, list[tuple[str, str]]] = {
    "编程基础": [
        (r"零基础|不会编程|没写过代码", "零基础"),
        (r"Python.*(一点|会)|会一点.*Python", "入门"),
        (r"熟练|项目经验|写过很多", "熟练"),
    ],
    "学习目标": [
        (r"项目|实践|做系统", "完成项目"),
        (r"考试|测验|期末", "准备考试"),
        (r"论文|科研", "科研入门"),
    ],
    "认知风格": [
        (r"图解|可视化|喜欢图", "视觉型"),
        (r"例子|案例|动手", "实践型"),
        (r"推导|原理|阅读", "分析型"),
    ],
    "当前薄弱点": [
        (r"神经网络.*(弱|不懂|难)|神经网络", "神经网络"),
        (r"机器学习.*(弱|不懂|难)|机器学习", "机器学习"),
        (r"数学.*(弱|不懂|难)", "数学基础"),
    ],
    "资源偏好": [
        (r"视频|动画", "视频动画"),
        (r"思维导图|图解", "视觉图解"),
        (r"题库|刷题", "练习题库"),
        (r"代码|实操", "代码实操"),
    ],
    "学习节奏": [
        (r"每周.*?\d+\s*小时", "每周固定学习"),
        (r"每天.*?\d+\s*(分钟|小时)", "每日短时学习"),
    ],
    "先修知识": [
        (r"大一|初学者|刚接触", "入门"),
        (r"学过.*Python|有编程基础", "具备编程基础"),
    ],
    "兴趣方向": [
        (r"机器人", "机器人"),
        (r"视觉|图像", "计算机视觉"),
        (r"自然语言|语言模型", "自然语言处理"),
    ],
}


def extract_profile(existing: LearnerProfile, message: str) -> ProfileUpdate:
    dimensions = dict(existing.dimensions)
    changed: list[str] = []

    for dimension, rules in RULES.items():
        for pattern, value in rules:
            match = re.search(pattern, message, flags=re.IGNORECASE)
            if not match:
                continue
            dimensions[dimension] = ProfileDimension(
                value=value,
                evidence=match.group(0),
                confidence=0.88,
            )
            changed.append(dimension)
            break

    profile = LearnerProfile(dimensions=dimensions, mastery=existing.mastery)
    missing = [name for name in DIMENSION_ORDER if name not in dimensions]
    assistant = (
        f"已更新 {len(changed)} 个画像维度。"
        if changed
        else "我已记录你的补充，画像会继续随学习行为更新。"
    )
    if missing:
        assistant += f" 还想了解一下：你的{missing[0]}是什么情况？"

    return ProfileUpdate(
        profile=profile,
        assistant_message=assistant,
        changed_dimensions=sorted(set(changed)),
    )


def next_profile_question(profile: LearnerProfile) -> str:
    missing = [name for name in DIMENSION_ORDER if name not in profile.dimensions]
    if not missing:
        return "画像信息已足够，可以开始生成个性化学习资源。"
    return f"你的{missing[0]}是什么情况？"
