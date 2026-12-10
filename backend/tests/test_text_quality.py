from app.text_quality import clean_ocr_text


def test_clean_ocr_text_removes_mixed_symbol_noise():
    noisy = (
        "fel \\> LFF LearnFlow IES AH app ae 己的知识库 画像 418 "
        "知识文件夹 T £ A 生成失败 9 容 按课程；a BOS 3 ag it "
        "新建文件夹 ieee Bene = Bere CER RGD IR fy wRS2i2 = sl "
        "1798817669075267432138812118991 加 re > ee fo 。"
    )

    assert clean_ocr_text(noisy) == ""


def test_clean_ocr_text_keeps_readable_chinese_and_english():
    chinese = "机器学习是人工智能的重要分支。监督学习使用带标签的数据训练模型。"
    english = (
        "National Aeronautics and Space Administration. "
        "This certificate records an image from the Roman Space Telescope."
    )

    assert "机器学习" in clean_ocr_text(chinese)
    assert "National Aeronautics" in clean_ocr_text(english)


def test_clean_ocr_text_removes_screenshot_artifacts_and_blank_lines():
    noisy = (
        "探索未来 ARAM BD\n\n\n15 REF R\n\n\n"
        "开启万物互联的智能新时代\n\n\n"
        "一次开发，多端部署 | 高性能 | 更安全 | HR\n\n<> 88 名 o>\n\n"
        "原生智能      多端协同     安全可靠     生态共享\n"
        "充分发挥硬件能力 一次开发多端部署。 。 全方位安全保障。。开放生态共同成长\n"
        "体验丝滑流畅  材盖全场景设备  守护用户隐私  共建万物互联\n\n"
        "拥抱鸿蒙生态，开发无限可能国二\n\n"
        "Coumn0{\n\nText(this.message)\nfontSize(50)\n\n‘font Weight(FontWeight。"
    )

    assert clean_ocr_text(noisy) == (
        "开启万物互联的智能新时代\n\n"
        "一次开发,多端部署 | 高性能 | 更安全 | HR\n\n"
        "原生智能 多端协同 安全可靠 生态共享\n\n"
        "充分发挥硬件能力 一次开发多端部署。\n\n"
        "全方位安全保障。\n\n"
        "开放生态共同成长\n\n"
        "体验丝滑流畅 材盖全场景设备 守护用户隐私 共建万物互联\n\n"
        "拥抱鸿蒙生态,开发无限可能国二"
    )


def test_clean_ocr_text_preserves_technical_terms_at_line_end():
    text = (
        "系统通过超文本传输协议通信 HTTP\n"
        "员工管理系统的核心模块是 HR\n"
        "前端应用开发使用 TypeScript"
    )

    assert clean_ocr_text(text) == (
        "系统通过超文本传输协议通信 HTTP\n\n"
        "员工管理系统的核心模块是 HR\n\n"
        "前端应用开发使用 TypeScript"
    )


def test_clean_ocr_text_can_return_the_entire_readable_document():
    text = "\n".join(f"第{index}页介绍设备协同的设计与实现。" for index in range(100))

    cleaned = clean_ocr_text(text, limit=None)

    assert len(cleaned) > 1600
    assert cleaned.endswith("第99页介绍设备协同的设计与实现。")
    assert len(clean_ocr_text(text)) == 1600
