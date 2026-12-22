"""Minimal local 16:9 PowerPoint writer. Text stays editable. No macros or external relationships."""
from html import escape
from io import BytesIO
import unicodedata
from zipfile import ZipFile, ZIP_DEFLATED

from engine import DriverError

BASE = "http://schemas.openxmlformats.org"
REL = BASE + "/officeDocument/2006/relationships"
NS = f'xmlns:a="{BASE}/drawingml/2006/main" xmlns:p="{BASE}/presentationml/2006/main" xmlns:r="{REL}"'
TREE = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>'
        '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')
FONT = "PingFang SC"


def rels(pairs):
    links = "".join(f'<Relationship Id="rId{i}" Type="{REL}/{kind}" Target="{dest}"/>'
                    for i, (kind, dest) in enumerate(pairs, 1))
    return f'<Relationships xmlns="{BASE}/package/2006/relationships">{links}</Relationships>'


def fill(color):
    return f'<a:solidFill><a:srgbClr val="{color[1:]}"/></a:solidFill>'


def theme(colors):
    accents = [colors["main_text"], colors["accent"], colors["deep"],
               "#49707B", "#DA865A", "#8793A8"]
    scheme = "".join(f'<a:{key}><a:srgbClr val="{color[1:]}"/></a:{key}>'
                     for key, color in [("dk1", colors["ink"]), ("lt1", "#FFFFFF"),
                                        ("dk2", colors["deep"]), ("lt2", "#F7F7F7"),
                                        *[(f"accent{i}", c) for i, c in enumerate(accents, 1)],
                                        ("hlink", "#2457AD"), ("folHlink", "#654778")])
    fonts = "".join(f'<a:{k}Font><a:latin typeface="{FONT}"/><a:ea typeface="{FONT}"/>'
                    f'<a:cs typeface="Arial"/></a:{k}Font>' for k in ("major", "minor"))
    paint = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    lines = "".join(f'<a:ln w="{i}">{paint}<a:prstDash val="solid"/></a:ln>' for i in (6350,12700,19050))
    effects = '<a:effectStyle><a:effectLst/></a:effectStyle>' * 3
    return (f'<a:theme {NS} name="Pengtou"><a:themeElements><a:clrScheme name="Palette">{scheme}</a:clrScheme>'
            f'<a:fontScheme name="System">{fonts}</a:fontScheme><a:fmtScheme name="Flat">'
            f'<a:fillStyleLst>{paint*3}</a:fillStyleLst><a:lnStyleLst>{lines}</a:lnStyleLst>'
            f'<a:effectStyleLst>{effects}</a:effectStyleLst><a:bgFillStyleLst>{paint*3}</a:bgFillStyleLst>'
            '</a:fmtScheme></a:themeElements></a:theme>')


def transform(x, y, w, h):
    return (f'<a:xfrm><a:off x="{round(x*12700)}" y="{round(y*12700)}"/>'
            f'<a:ext cx="{round(w*12700)}" cy="{round(h*12700)}"/></a:xfrm>'
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>')


def text_box(num, role, text, box, size, color, bold=False):
    # Fit single lines first. Reserve an extra line when long Chinese text needs wrapping.
    units = sum(1 if unicodedata.east_asian_width(c) in "WFA" else 0.63 for c in text)
    width, height = box[2:]
    while size > 12 and (units*size > width*0.94 and
                          (units*size > width*1.76 or height < size*3.1)):
        size -= 1
    if units*size > width*1.76 or (units*size > width and height < size*3):
        raise DriverError("幻灯片单行文案过长，请拆成短句后再试。")
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{num}" name="{role}"/><p:cNvSpPr txBox="1"/><p:nvPr/>'
            f'</p:nvSpPr><p:spPr>{transform(*box)}<a:noFill/><a:ln><a:noFill/></a:ln></p:spPr>'
            '<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr">'
            '<a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="l"><a:buNone/></a:pPr>'
            f'<a:r><a:rPr lang="zh-CN" sz="{size*100}" b="{int(bold)}">{fill(color)}'
            f'<a:latin typeface="{FONT}"/><a:ea typeface="{FONT}"/></a:rPr>'
            f'<a:t>{escape(text)}</a:t></a:r></a:p></p:txBody></p:sp>')


def page_xml(page, n, total, colors, paper):
    primary, deep = colors["main_text"], colors["deep"]
    lines = page["lines"]
    shapes = [TREE]
    if n == 1:
        shapes.append('<p:pic><p:nvPicPr><p:cNvPr id="2" name="Illustration"/>'
                      '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
                      '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
                      f'<p:spPr>{transform(470,27,486,486)}</p:spPr></p:pic>')
        shapes.append(text_box(3, "Title", page["title"], (56, 138 if lines else 190, 410, 144), 58, primary, True))
        for i, line in enumerate(lines):
            shapes.append(text_box(4+i, "Subtitle" if i == 0 else "Details", line,
                                   (59, 292+64*i, 405, 63), 24, deep))
    else:
        closing = n == total and len(lines) <= 2
        if closing:
            paper, primary, deep = deep, paper, paper
        shapes.append(text_box(2, "Title", page["title"], (67, 58, 771, 89), 43, primary, True))
        shapes.append(text_box(3, "Folio", f"{n:02d}", (854, 68, 54, 46), 19, primary))
        step = min(123, 316/max(1, len(lines)))
        y = 309 - len(lines)*step/2
        for i, line in enumerate(lines):
            if len(lines) > 1 and not closing:
                shapes.append(text_box(4+i, "Index", f"{i+1:02d}", (69,y+i*step,85,step-4),
                                       34, colors["accent"], True))
                box = (175, y+i*step, 716, step-4)
            else:
                box = (69, y+i*step, 821, step-4)
            shapes.append(text_box(12+i, "Body", line, box, 36 if closing else 29,
                                   deep, closing and i == 0))
    return (f'<p:sld {NS}><p:cSld><p:bg><p:bgPr>{fill(paper)}<a:effectLst/></p:bgPr></p:bg>'
            f'<p:spTree>{"".join(shapes)}</p:spTree></p:cSld>'
            '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')


def presentation(spec, colors, illustration):
    buf = BytesIO()
    pages = spec["slides"]
    with ZipFile(buf, "w", compression=ZIP_DEFLATED) as package:
        put = package.writestr
        put("_rels/.rels", rels([("officeDocument", "ppt/presentation.xml")]))
        put("ppt/media/illustration.png", illustration)
        put("ppt/theme/theme1.xml", theme(colors))
        put("ppt/slideMasters/slideMaster1.xml",
            f'<p:sldMaster {NS}><p:cSld><p:spTree>{TREE}</p:spTree></p:cSld>'
            '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" '
            'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
            '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>')
        put("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([
            ("slideLayout", "../slideLayouts/slideLayout1.xml"), ("theme", "../theme/theme1.xml")]))
        put("ppt/slideLayouts/slideLayout1.xml",
            f'<p:sldLayout {NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>{TREE}</p:spTree>'
            '</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>')
        put("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([("slideMaster","../slideMasters/slideMaster1.xml")]))
        types = {"presentation": "presentation.main", "slideMasters/slideMaster1": "slideMaster",
                 "slideLayouts/slideLayout1": "slideLayout"}
        links = [("slideMaster", "slideMasters/slideMaster1.xml")]
        refs = []
        for n, page in enumerate(pages, 1):
            key = f"slides/slide{n}"
            types[key] = "slide"
            links.append(("slide", key+".xml"))
            refs.append(f'<p:sldId id="{255+n}" r:id="rId{n+1}"/>')
            put(f"ppt/{key}.xml", page_xml(page, n, len(pages), colors, spec["paper"]))
            deps = [("slideLayout", "../slideLayouts/slideLayout1.xml")]
            if n == 1:
                deps.append(("image", "../media/illustration.png"))
            put(f"ppt/slides/_rels/slide{n}.xml.rels", rels(deps))
        put("ppt/_rels/presentation.xml.rels", rels(links))
        put("ppt/presentation.xml", f'<p:presentation {NS}><p:sldMasterIdLst>'
            '<p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
            f'<p:sldIdLst>{"".join(refs)}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/>'
            '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
        mime = "application/vnd.openxmlformats-officedocument"
        overrides = "".join(f'<Override PartName="/ppt/{key}.xml" ContentType="{mime}.presentationml.{kind}+xml"/>'
                            for key, kind in types.items())
        put("[Content_Types].xml", f'<Types xmlns="{BASE}/package/2006/content-types">'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="png" ContentType="image/png"/>'
            f'<Override PartName="/ppt/theme/theme1.xml" ContentType="{mime}.theme+xml"/>{overrides}</Types>')
    return buf.getvalue()
