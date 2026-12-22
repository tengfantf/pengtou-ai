"""Closed vocabulary for a signed-in owner's conversation with their own twin."""

import json
import re

import twins

# The model sees names and argument types, never native operation names, credentials,
# workspace ids or a copy of the user's directory. A '?' marks an optional field.
PAGES = {
    "消息": [6], "通讯录": [7], "添加好友": [7, "friend"], "待办": [9],
    "我的分身": [0], "统计看板": [0, "dashboard"], "分身设置": [0, "twin"],
    "模型连接": [0, "models"], "创建分身向导": [0, "create"],
    "账号与空间": [5], "修改密码": [5, "changePassword"], "修改邮箱": [5, "changeEmail"],
    "创建企业": [5, "create"], "加入企业": [5, "join"], "退出账号": [5, "logout"],
    "设备偏好": [16], "云端同步": [21], "备份与恢复": [21, "focus"],
    "记忆库": [1], "记忆来源": [1, "sources"], "记忆设置": [1, "sources"], "分身记忆": [1, "twin"],
    "经验库": [10], "经验设置": [10, "manage"], "技能库": [12], "技能设置": [12, "manage"],
    "插件": [11], "插件设置": [11, "manage"], "专用连接": ["pair"],
    "企业概况": [13], "成员与邀请": [14], "数据与审核": [15], "技能审核": [12, "requests"],
}
SERVICES = {
    "features": ("列出可用功能和页面", ""),
    "open": ("打开功能或引导本人操作", "page"),
    "dashboard": ("分身统计看板", "days? twin?"),
    "twins": ("我的分身列表和额度", ""),
    "createTwin": ("创建独立私有分身并设为默认", "name role? style?"),
    "activateTwin": ("设为默认分身", "twin"),
    "replyLimit": ("调整分身每日回复上限", "limit twin?"),
    "models": ("已连接的模型", ""),
    "messages": ("查询最近会话，指定会话则读近期消息", "room? query?"),
    "history": ("本分身与我之前的聊天内容", "query?"),
    "send": ("给现有单聊或群聊发消息", "room body"),
    "createGroup": ("创建群聊", "title members"),
    "renameGroup": ("修改群名", "room title"),
    "groupAdd": ("群聊添加成员", "room members"),
    "markRead": ("标记会话已读", "room"),
    "openChat": ("进入指定会话", "room"),
    "pin": ("设置会话置顶", "room enabled"),
    "mute": ("设置会话免打扰", "room enabled"),
    "groupAdmin": ("设置群管理员", "room name enabled"),
    "groupKick": ("移除群成员", "room name"),
    "leaveGroup": ("退出群聊", "room"),
    "disbandGroup": ("解散群聊", "room"),
    "defaultReply": ("配置全局默认分身自动回复", "enabled twin?"),
    "disableReply": ("关闭指定会话的自动回复", "room"),
    "contacts": ("查看或搜索通讯录", "query?"),
    "addFriend": ("发送好友申请", "email"),
    "requests": ("查看收到的好友申请", ""),
    "friendReply": ("接受或拒绝好友申请", "name decision"),
    "todos": ("待办、配对求助、记忆冲突和审核", ""),
    "createTodo": ("添加本机待办", "title"),
    "finishTodo": ("完成待办、跟进或结束配对求助", "title"),
    "answerTodo": ("回复配对求助", "title subject body"),
    "memories": ("查看或搜索本分身授权的记忆", "query?"),
    "addMemory": ("添加本分身私有记忆", "title body"),
    "forgetMemory": ("删除本人分身的一条私有记忆", "title"),
    "resolveConflict": ("处理本分身记忆冲突，enabled=true 采纳新结论，false 撤回", "title enabled"),
    "capture": ("开关分身记忆采集", "enabled"),
    "index": ("暂停或恢复本空间记忆索引", "enabled"),
    "syncMemory": ("立即检查新增记忆", ""),
    "sources": ("查看记忆来源和索引状态", ""),
    "notes": ("查看或搜索经验库", "query?"),
    "createNote": ("创建经验并关联当前分身", "title body"),
    "deleteNote": ("删除指定经验", "title"),
    "editNote": ("修改指定经验", "title body"),
    "autoNotes": ("开启或关闭从记忆自动提炼经验", "enabled"),
    "skills": ("查看技能库与当前分身技能", "query?"),
    "createSkill": ("创建并绑定 Markdown 技能，不执行脚本", "name body"),
    "plugins": ("本分身可调用的插件与操作", ""),
    "account": ("账号设置和可用空间", ""),
    "rename": ("修改当前空间显示名", "name"),
    "switchSpace": ("切换到已登录的空间", "name"),
    "preferences": ("系统设置、语言、字号", ""),
    "setPreferences": ("修改本机显示设置，所有空间生效", "language? size?"),
    "syncStatus": ("云端同步状态", ""),
    "syncNow": ("立即同步资源目录到云端", ""),
    "cloudSync": ("开启或关闭云端资源同步", "enabled"),
    "pair": ("双人专用连接状态", ""),
    "organization": ("企业概况和审核数量", ""),
    "members": ("企业成员与邀请列表", "query?"),
    "removeMember": ("移除企业成员", "name"),
    "cancelInvite": ("撤销企业邀请", "suffix"),
    "reviews": ("企业技能审核列表", ""),
    "version": ("检查客户端版本", ""),
}
INSTRUCTION = (
    '你是意图分类器。只做分类，不实际调用工具。query 是本人请求，从 workspace 选一个最匹配的服务。'
    '只输出单个 JSON 对象，无解释。普通聊天、假设、否定或仅咨询操作方法时返回 {"chat":true}。'
    '例如查询最近会话返回 {"service":"messages","args":{}}，列出功能返回 {"service":"features"}，'
    '打开记忆库返回 {"service":"open","args":{"page":"记忆库"}}。缺必填参数时返回 {"ask":"请补充具体内容"}。'

    '碰头 AI 内置服务用独立格式 {"service":"createNote","args":{"title":"标题","body":"正文"}}。'
    '只能选 workspace 中的名称。可选参数带?，传参去掉?。默认做完即结束。多步任务非最后一步加 "more":true。'
    '已有结果要加工时先 inspect，得到正文后再生成参数。例如把刚才的讨论提炼成技能，先调用 history 并设置 more，'
    '再 inspect 对应结果，最后用 createSkill 写出完整可复用步骤。提到联系人聊天记录用 messages。不要编造原文。'
    'days 为整数1/7/30，size 为12到20的整数，limit为非负整数，enabled为布尔值，members为姓名数组，'
    'language 为 auto/zh-CN/en-US，decision 为 accept/reject，其余为文本。room和twin用准确名称。'
    '用户明确要求在产品中查看或操作时优先使用服务，要求打开页面时使用 open。只解释、拟稿、转述和否定时不用。'
    '密码、验证码、授权和文件选择只能打开相应页面，不收集或生成凭证。用户未指定的发送对象不可从结果推断。'
)


def check(ok):
    twins.require(ok, "分身请求的功能或参数无效，未执行，请补充具体要求。")


def check_session(s, request, actor):
    check(s.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_progress'").fetchone())
    row = s.db.execute(
        "SELECT token,rev,body FROM task_progress WHERE channel='detail' AND twin=?",
        (actor["id"],),
    ).fetchone()
    check(row and row[0] == request.get("token") and row[1] == actor["rev"])
    state = json.loads(row[2])
    check(state["query"] == request["query"] and not state.get("complete") and not state.get("running"))
    check(not state.get("choice") and not state.get("question"))
    check(state["clarifications"] == request.get("clarifications", []))
    for item in request.get("progress", {}).get("results", []):
        check(item["number"] <= len(state["done"]))
        check(state["done"][item["number"] - 1]["output"] == item["output"])


def schema():
    return {key: (label + " " + fields).strip() for key, (label, fields) in SERVICES.items()}


def string(x, limit):
    check(isinstance(x, str) and x.strip() and len(x) <= limit
          and not re.search(r"[\x00-\x08\x0b-\x1f\ud800-\udfff\u202a-\u202e\u2066-\u2069]", x))
    return x.strip()


def choice(data):
    check(set(data) <= {"service", "args", "more"})
    key, args, more = data.get("service"), data.get("args", {}), data.get("more", False)
    check(isinstance(key, str) and key in SERVICES and isinstance(args, dict) and type(more) is bool)
    label, spec = SERVICES[key]
    fields = spec.split()
    check({k for k in fields if not k.endswith("?")} <= set(args) <= {k.rstrip("?") for k in fields})
    result = {}
    for k, v in args.items():
        if k + "?" in fields and (v is None or v == ""):
            continue
        if k in ("days", "size", "limit"):
            check(type(v) is int and {"days": v in (1, 7, 30), "size": 12 <= v <= 20,
                                       "limit": 0 <= v <= 999999999}[k])
        elif k == "enabled":
            check(type(v) is bool)
        elif k == "members":
            check(isinstance(v, list) and 0 < len(v) <= 48)
            v = [string(name, 80) for name in v]
            check(len(set(v)) == len(v))
        else:
            v = string(v, {"body": 6000, "style": 80, "role": 120, "query": 160}.get(k, 160))
            if k == "language":
                check(v in ("auto", "zh-CN", "en-US"))
            if k == "decision":
                check(v in ("accept", "reject"))
            if k == "page":
                check(v in PAGES)
        result[k] = v
    check(key != "setPreferences" or result)
    check(key not in ("open", "openChat", "switchSpace") or not more)
    if key == "createTwin":
        check(len(result["name"]) <= 20 and len(result.get("role", "")) <= 120)
    if key in ("createSkill", "addMemory"):
        check(len(result.get("name") or result.get("title")) <= 60)
    if key == "addMemory":
        check(len(result["body"]) <= 1000)
    if key == "createNote":
        check(len(result["title"]) <= 120)
    if key == "cancelInvite":
        check(len(result["suffix"]) == 6)
    if key == "open":
        result["destination"] = PAGES[result["page"]]
    return dict(kind="workspace", name=key, task=label, inputs=[], args=result, more=more)


def inventory():
    return "碰头 AI 可用功能（按当前空间权限执行）\n" + "、".join(x[0] for x in SERVICES.values()) + "\n可打开页面\n" + "、".join(PAGES)


# Shortlist related operations together. A keyword only changes the vocabulary
# shown to the classifier, never creates a command or supplies a parameter.
_GROUPS = (
    (r"(?:移除|删除|移出).*企业成员|企业.*(?:移除|移出)成员",
     "members removeMember", '分类企业管理请求。查看用 members，移除成员用 {"service":"removeMember","args":{"name":"成员姓名"}}。'),
    (r"专用连接|云端同步状态|资源同步状态",
     "syncStatus pair", '只识别查询类型。云端同步情况用 {"service":"syncStatus","args":{}}。专用连接情况用 {"service":"pair","args":{}}。'),
    (r"(?:编辑|修改|更新).*经验",
     "notes editNote deleteNote createNote", '查看全部经验返回 {"service":"notes","args":{}}。编辑已有经验用 editNote，title 为原经验标题，body 为新正文。'),
    (r"系统设置|字号|文字大小|界面语言",
     "preferences setPreferences", '查看当前配置用 {"service":"preferences","args":{}}。明确要求修改时才用 setPreferences，size 是整数，language 为 auto/zh-CN/en-US。'),
    (r"撤销.*邀请|取消.*邀请",
     "members cancelInvite", "撤销邀请用 cancelInvite，suffix 为原样保留的六位尾号字符串。"),
    (r"我和你|你和我|我们.{0,6}(聊天|对话)|本分身.{0,5}对话",
     "history messages", '查看你与我之前聊过什么返回 {"service":"history","args":{}}。“不筛选”表示查看全部。messages 只用于外部联系人。'),
    (r"已读|置顶|免打扰|静音|(?:进入|打开|跳转).*(?:会话|聊天|对话)|(?:关闭|取消|停用).*自动回复",
     "markRead openChat pin mute disableReply defaultReply",
     "room 为人名或群名。进入具体会话用 openChat。置顶或免打扰 enabled 为 true，取消为 false。指定会话关闭自动回复用 disableReply。"),
    (r"群.*(?:移出|移除|踢)|(?:移出|移除|踢).*群|退群|退出.*群|离开.*群",
     "groupKick leaveGroup disbandGroup", "room 是群名，移出他人时 name 是成员名，自己退群用 leaveGroup。"),
    (r"通讯录", "contacts addFriend requests friendReply", '例如浏览全部联系人输出 {"service":"contacts","args":{}}。禁止把用户整句话当作搜索词。'),
    (r"回复.*求助", "answerTodo todos finishTodo",
     '例如回复求助“进度如何”，标题“周报”，正文“已上线”，返回 {"service":"answerTodo","args":{"title":"进度如何","subject":"周报","body":"已上线"}}。'),
    (r"查找.*记忆|搜索.*记忆|删除.*记忆|忘掉|检查新增记忆|记忆来源",
     "memories forgetMemory syncMemory sources", '仅分类，不接触实际记忆。比如搜一下出差安排返回 {"service":"memories","args":{"query":"出差安排"}}，删除指定的出差安排返回 {"service":"forgetMemory","args":{"title":"出差安排"}}。检查新记忆用 {"service":"syncMemory","args":{}}，查看来源用 {"service":"sources","args":{}}。'),
)

FOCUSED = (
    '你是碰头 AI 的分类器。仅当本人明确要求执行与 workspace 服务匹配的操作时，输出一个 JSON 对象 '
    '{"service":"服务英文名","args":{}}，按字段名填入参数，? 表示可选，不要包含问号。'
    '无参数用空对象，enabled 为布尔值。不要编造。缺参数返回 {"ask":"请补充具体内容"}。'
    '普通聊天、否定、假设、转述、仅咨询方法、不匹配时返回 {"chat":true}。'
)


def route_choice(decision, query):
    step = choice(decision)
    # A list request is not a search for the name of that list.
    if step["name"] in {"notes", "contacts", "members", "skills", "memories"} and re.fullmatch(
        r"(?:请|帮我|请帮我)?(?:查看|浏览|列出|展示|显示|看看)(?:我的|全部|所有|当前)?(?:通讯录|联系人|经验库|技能库|记忆库|企业成员和邀请)[。！!？?]*",
        query.strip(),
    ):
        step["args"].pop("query", None)
    return step


def focus(query):
    if re.search(r"页面|界面|(?:打开|前往|进入)(?:我的)?(?:系统设置|记忆来源|通讯录|专用连接)|(?:发送|转发|发消息)|然后|接着|并且|再帮|[；;]|(?:创建|整理|生成).*(?:经验|技能)", query):
        return
    matches = [(keys, tip) for pattern, keys, tip in _GROUPS if re.search(pattern, query)]
    if len(matches) == 1:
        keys, tip = matches[0]
        catalog = schema()
        return {key: catalog[key] for key in keys.split()}, FOCUSED + tip
