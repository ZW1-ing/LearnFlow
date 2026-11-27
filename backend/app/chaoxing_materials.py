from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

_VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
_EMPTY_MESSAGES = {
    "暂无资料", "暂无课程资料", "暂无文件", "暂无数据", "暂无内容",
    "暂时没有资料", "该目录下暂无资料", "该文件夹暂无资料",
    "该文件夹下暂无文件", "文件夹为空", "目录为空", "当前目录为空",
}


@dataclass
class MaterialRow:
    attributes: dict[str, str]
    callbacks: list[str] = field(default_factory=list)
    links: list[str] = field(default_factory=list)
    size_text: str = ""


class _MaterialsHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.values: dict[str, str] = {}
        self.rows: list[MaterialRow] = []
        self.row: MaterialRow | None = None
        self.depth = 0
        self.tags: list[str] = []
        self.malformed = False
        self.row_depth = 0
        self.size_depth = 0
        self.script_depth = 0
        self.hidden_depth = 0
        self.empty = False
        self.loading = False

    def handle_starttag(self, tag, attrs):
        attributes = {key: value or "" for key, value in attrs}
        if tag == "input" and attributes.get("id"):
            self.values[attributes["id"].casefold()] = attributes.get("value", "")
        if tag in _VOID_TAGS:
            return
        self.depth += 1
        self.tags.append(tag)
        if tag in {"script", "style"}:
            self.script_depth = self.depth
        styles = {}
        for declaration in attributes.get("style", "").split(";"):
            name, separator, value = declaration.partition(":")
            if separator:
                styles[name.strip().casefold()] = value.casefold().split("!important")[0].strip()
        if not self.hidden_depth and (
            "hidden" in attributes
            or attributes.get("aria-hidden", "").casefold() == "true"
            or styles.get("display") == "none"
            or styles.get("visibility") == "hidden"
        ):
            self.hidden_depth = self.depth
        classes = attributes.get("class", "").split()
        if self.row is None and (
            "dataBody_td" in classes or tag == "tr" and attributes.get("type")
        ):
            self.row = MaterialRow(attributes)
            self.row_depth = self.depth
        if self.row:
            if attributes.get("onclick"):
                self.row.callbacks.append(attributes["onclick"])
            if attributes.get("href"):
                self.row.links.append(attributes["href"])
            if not self.row.attributes.get("dataname"):
                label = attributes.get("title") or attributes.get("name")
                if label:
                    self.row.attributes["dataname"] = label
            if any("size" in value.casefold() for value in classes):
                self.size_depth = self.depth

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in _VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in _VOID_TAGS:
            return
        if not self.tags or self.tags[-1] != tag:
            self.malformed = True
            return
        if self.row and self.depth == self.row_depth:
            self.rows.append(self.row)
            self.row = None
        if self.depth == self.size_depth:
            self.size_depth = 0
        if self.depth == self.script_depth:
            self.script_depth = 0
        if self.depth == self.hidden_depth:
            self.hidden_depth = 0
        self.tags.pop()
        self.depth = max(0, self.depth - 1)

    def handle_data(self, data):
        if self.script_depth or self.hidden_depth:
            return
        text = "".join(data.split()).rstrip("。！.!")
        self.empty |= text in _EMPTY_MESSAGES
        self.loading |= "正在加载" in text
        if self.row and self.size_depth:
            self.row.size_text += data


def navigation_url(url: str, **updates: str) -> str:
    parsed = urlsplit(url)
    params = dict(parse_qsl(parsed.query, keep_blank_values=True))
    params.update(updates)
    return urlunsplit(parsed._replace(query=urlencode(params)))


def _folder_signature(row: MaterialRow, fallback: str) -> str:
    for callback in row.callbacks:
        if "toOpen" not in callback:
            continue
        try:
            if len(callback) > 4096:
                raise ValueError
            expression = ast.parse(callback.strip().removeprefix("return ").rstrip(";"), mode="eval").body
            if not isinstance(expression, ast.Call) or not isinstance(expression.func, ast.Name):
                raise ValueError
            if expression.func.id != "toOpen" or len(expression.args) < 10:
                raise ValueError
            values = [ast.literal_eval(argument) for argument in expression.args[:10]]
            if str(values[2]) != row.attributes["id"] or values[1] != "afolder":
                raise ValueError
            if not isinstance(values[9], str):
                raise ValueError
            return values[9] or fallback
        except (ValueError, SyntaxError, TypeError, RecursionError) as exc:
            raise ValueError("upstream_changed") from exc
    return row.attributes.get("enc") or fallback


def size_bytes(text: str) -> int:
    match = re.search(r"(\d+(?:\.\d+)?)\s*(GB|MB|KB|B)\b", text, flags=re.I)
    if not match:
        return 0
    return int(float(match[1]) * {"B": 1, "KB": 1024, "MB": 1024 ** 2, "GB": 1024 ** 3}[match[2].upper()])


@dataclass
class MaterialPage:
    rows: list[MaterialRow]
    folders: list[tuple[str, str]]
    next_page: str | None


def parse_materials_page(
    html: str, url: str, *, course_id: str, class_id: str
) -> MaterialPage:
    parser = _MaterialsHTML()
    parser.feed(html)
    incomplete_token = bool(parser.rawdata.strip())
    parser.close()
    values = parser.values
    params = {key.casefold(): value for key, value in parse_qsl(urlsplit(url).query)}
    if (
        parser.row is not None
        or parser.malformed
        or parser.depth != 0
        or incomplete_token
        or values.get("courseid") != course_id
        or (values.get("classid") or values.get("clazzid")) != class_id
        or "dataid" not in values
        or not parser.rows and (not parser.empty or parser.loading)
    ):
        raise ValueError("upstream_changed")
    for key, expected in (("courseid", course_id), ("classid", class_id), ("clazzid", class_id)):
        if params.get(key) and params[key] != expected:
            raise ValueError("upstream_changed")
    if (values["dataid"] or "0") != (params.get("dataid") or "0"):
        raise ValueError("upstream_changed")
    try:
        requested = int(params.get("pages") or "1")
        current = int(values.get("currentpageno") or requested)
        total = int(values.get("totalpages") or current)
        legacy = re.search(r"\bpage\.showPage\(\s*(\d+)\s*,\s*(\d+)", html)
        if legacy and "totalpages" not in values:
            current, total = int(legacy[1]), int(legacy[2])
        if current != requested or current < 1 or total < current:
            raise ValueError
    except ValueError as exc:
        raise ValueError("upstream_changed") from exc
    folders = []
    for row in parser.rows:
        identifier = row.attributes.get("id", "")
        if not re.fullmatch(r"[\w-]{1,128}", identifier, flags=re.ASCII):
            raise ValueError("upstream_changed")
        if row.attributes.get("type", "").casefold() == "afolder":
            label = row.attributes.get("dataname") or identifier
            signature = _folder_signature(row, values.get("enc", ""))
            folders.append((navigation_url(url, dataId=identifier, pages="1", enc=signature), label))
        elif not row.attributes.get("dataname"):
            raise ValueError("upstream_changed")
    next_page = (
        navigation_url(url, pages=str(current + 1), enc=values.get("enc", params.get("enc", "")))
        if current < total else None
    )
    return MaterialPage(
        rows=[row for row in parser.rows if row.attributes.get("type", "").casefold() != "afolder"],
        folders=folders,
        next_page=next_page,
    )


def material_extension(row: MaterialRow) -> str:
    kind = row.attributes.get("type", "").casefold().lstrip(".")
    if kind in {"url", "link", "web"}:
        return ".url"
    return Path(row.attributes["dataname"]).suffix.casefold() or (f".{kind}" if kind else "")
