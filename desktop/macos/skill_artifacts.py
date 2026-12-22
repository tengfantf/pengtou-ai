"""Local, declarative exports for two Doubao Work packages on macOS.

The imported helper gets its own read-only sandbox without the destination.
The model supplies text and style choices, never renderer code or paths.
"""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys

from engine import DriverError
import skill_pack
import skill_runner

DECK = "pptx"
POSTER = "png"
TOOLS = {
    "ppt": (DECK, "scripts/brand_palette.py"),
    "doubao-creative-design": (POSTER, "scripts/query-template-library.py"),
}
ENTRIES = {DECK: "碰头 AI · 导出 PPTX", POSTER: "碰头 AI · 生成 PNG 海报"}
RENDERER = Path(__file__).with_name("pt-artwork")
CATEGORIES = ("邀请函", "品牌视觉", "喜报", "社媒套图", "社媒长图", "线下物料", "通知公告", "通用")
MOTIFS = ("book", "botanical", "landscape", "abstract", "music")


def capability(item):
    if sys.platform != "darwin" or item.get("tool") != "doubao" or item.get("personal"):
        return None
    tool = TOOLS.get(item["name"])
    return tool[0] if tool and tool[1] in item["files"] else None


def instruction(kind):
    if kind == DECK:
        fields = '"slides":[{"title":"页标题","lines":["一行信息","另一行信息"]}]'
        guidance = ("制作1至20页16:9演示，严格满足要求页数。首页是封面，标题尽量在10字内，最多两行副文案。"
                    "正文每页1至5行，每行建议30字内。时间段与活动写在同一行。结尾精简，避免重复。")
    else:
        fields = '"ratio":"3:4","category":"邀请函","title":"主标题","lines":["时间","地点","参与方式"]'
        guidance = ("制作一张PNG平面海报。可选比例3:4、4:5、9:16、1:1、16:9，分类可选"
                    + "、".join(CATEGORIES) + "。标题宜在10字内，正文1至4行，每行宜在22字内。")
    native = ""
    if kind == POSTER:
        native = ('若用户明确要求豆包原生生图、文生图、AI绘图或写实生成，优先使用另一种输出格式，'
                  '只返回 {"artifact":{"filename":"文件名.png","nativePrompt":"完整中文画面描述，含比例、构图和所需文字"}}。'
                  '不添加路径或操作指令。客户端会单独确认后调用豆包工作原生文生图。')
    return (
        "本机提供专门的作品导出功能，不依赖在线服务或其他脚本。"
        "当用户要制作或保存成品时，一次性完成所有文案和排版决策，使用此功能，"
        "只返回如下JSON对象，不要entry、args、路径、代码或说明。"
        '{"artifact":{"filename":"文件名.' + kind + '","color":"#17654C",'
        '"paper":"#FAF6E9","motif":"book",' + fields + "}}。" + guidance +
        "颜色遵从需求，未指定则按主题选择深主色和浅底。图案选book书本、botanical植物、"
        "landscape山水、abstract抽象或music音乐。文件名仅限单个文件名，优先按用户指定。"
        "文案自然，避免添加未给出的具体事实，标题不加句号，不要使用占位符。"
        "保存位置由客户端负责询问，无须询问目录。若只要求执行辅助脚本，沿用普通entry和args。" + native
    )


def require(ok, message="作品参数不正确，请简化要求后重试。"):
    if not ok:
        raise DriverError(message)


def validate(kind, spec):
    require(type(spec) is dict and kind in ENTRIES)
    filename = spec.get("filename")
    require(isinstance(filename, str) and not filename.startswith(".")
            and filename.lower().endswith("." + kind), "请指定有效的作品文件名。")
    try:
        skill_pack.component(filename)
    except ValueError:
        raise DriverError("请使用不含目录或特殊符号的作品文件名。") from None
    if kind == POSTER and "nativePrompt" in spec:
        prompt = spec["nativePrompt"]
        require(set(spec) == {"filename", "nativePrompt"} and isinstance(prompt, str)
                and prompt.strip() and prompt.isprintable() and len(prompt) <= 1000)
        return spec
    for key in ("color", "paper"):
        require(isinstance(spec.get(key), str) and re.fullmatch("#[a-fA-F0-9]{6}", spec[key]))
    require(spec.get("motif") in MOTIFS)
    keys = {"filename", "color", "paper", "motif"}
    if kind == DECK:
        require(set(spec) == keys | {"slides"})
        pages = spec["slides"]
        require(type(pages) is list and 1 <= len(pages) <= 20)
    else:
        require(set(spec) == keys | {"title", "lines", "ratio", "category"})
        require(spec["ratio"] in ("3:4", "4:5", "9:16", "1:1", "16:9")
                and spec["category"] in CATEGORIES)
        pages = [spec]
    for i, page in enumerate(pages):
        require(type(page) is dict and (kind == POSTER or set(page) == {"title", "lines"}))
        lines = page["lines"]
        limit = 4 if kind == POSTER else 5 if i else 2
        require(type(lines) is list and len(lines) <= limit)
        for j, text in enumerate([page["title"], *lines]):
            require(isinstance(text, str) and text.strip() and text.isprintable()
                    and len(text) <= (64 if j else 40), "标题或正文过长，请精简后再生成。")
    return spec


def plan(kind, spec, request):
    # Typographic spaces and soft line breaks are common in generated Chinese copy.
    if isinstance(spec, dict):
        if isinstance(spec.get("nativePrompt"), str):
            spec["nativePrompt"] = " ".join(spec["nativePrompt"].split())
        pages = spec.get("slides") if kind == DECK else [spec]
        if isinstance(pages, list):
            for page in pages:
                if isinstance(page, dict):
                    if isinstance(page.get("title"), str):
                        page["title"] = " ".join(page["title"].split())
                    if isinstance(page.get("lines"), list):
                        page["lines"] = [" ".join(line.split()) if isinstance(line, str) else line
                                         for line in page["lines"] if not isinstance(line, str) or line.strip()]
    validate(kind, spec)
    result = dict(entry=ENTRIES[kind], args=[json.dumps(spec, ensure_ascii=False, separators=(",", ":"))])
    if not request.get("folder") and request.get("interactive") is True:
        result["needsFolder"] = "write"
    return result


def read_spec(kind, args):
    require(type(args) is list and len(args) == 1 and isinstance(args[0], str)
            and len(args[0]) <= 16000)
    return validate(kind, json.loads(args[0]))


def render_art(data):
    try:
        proc = subprocess.run([str(RENDERER)], input=json.dumps(data).encode(),
                              capture_output=True, timeout=20, env={"LANG": "en_US.UTF-8"})
    except (OSError, subprocess.TimeoutExpired):
        raise DriverError("无法启动本机排版工具或生成超时，请检查客户端安装。") from None
    require(proc.returncode == 0 and proc.stdout.startswith(b"\x89PNG\r\n\x1a\n"),
            "本机排版失败，请缩短文案后重试。")
    return proc.stdout


def compose(item, kind, spec):
    # No shell, external programs, user files or network access for package code.
    entry = TOOLS[item["name"]][1]
    args = ([spec["color"]] if kind == DECK else
            ["match", "--group", "构图", "--category", spec["category"], "--limit", "1"])
    answer = skill_runner.run(item["files"], entry, args)
    require(answer["exitCode"] == 0, "豆包技能辅助脚本执行失败，请检查技能包。")
    response = json.loads(answer["output"])
    require(isinstance(response, dict))
    if kind == DECK:
        from skill_presentation import presentation
        colors = {k: response.get(k) for k in ("main_text", "deep", "accent", "ink")}
        require(all(isinstance(c, str) and re.fullmatch("#[a-fA-F0-9]{6}", c)
                    for c in colors.values()), "配色脚本未返回有效颜色。")
        illustration = render_art(dict(motif=spec["motif"], color=colors["main_text"],
                                       paper=spec["paper"], accent=colors["accent"]))
        return presentation(spec, colors, illustration), f'{len(spec["slides"])} 页，可编辑文字'
    candidates = response.get("candidates")
    require(isinstance(candidates, list) and candidates and isinstance(candidates[0], dict),
            "未找到对应的豆包构图模板。")
    # Select a layout from the template's descriptive metadata. Never run imported HTML.
    template = candidates[0].get("name")
    require(isinstance(template, str) and 0 < len(template) <= 240 and template.isprintable())
    centered = not any(key in template for key in ("左对齐", "偏左", "非对称", "左文"))
    return render_art(dict(spec, centered=centered)), f'{spec["ratio"]}，构图参考「{template}」'


def save(directory, name, body):
    """Pin the approved directory and publish without overwriting even a dangling link."""
    path, dev, ino = directory
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
    try:
        stat = os.fstat(fd)
        require((stat.st_dev, stat.st_ino) == (dev, ino), "输出目录已变化，请重新选择。")
        tmp = ".pt-" + secrets.token_hex(16)
        out = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=fd)
        try:
            with os.fdopen(out, "wb") as f:
                f.write(body)
                f.flush()
                os.fsync(f.fileno())
            os.link(tmp, name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
        except FileExistsError:
            raise DriverError("同名文件已存在，未覆盖。请换个文件名或目录。") from None
        finally:
            os.unlink(tmp, dir_fd=fd)
    finally:
        os.close(fd)
    return str(Path(path) / name)
