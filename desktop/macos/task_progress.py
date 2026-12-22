"""Per-space, local-only checkpoints for unfinished owner tasks."""

import json
import secrets
import time

import skill_sources
import twins
import twin_history

CHANGED = "任务进度已经更新，请重新打开会话查看。"
INVALID = "任务进度无效，未执行下一步。"


def check(value):
    twins.require(value, INVALID)


def text(value, size):
    check(isinstance(value, str) and value.strip() and len(value) <= size)
    return value


def update(state, event):
    # Append just the new result, not the whole conversation, across the
    # desktop bridge. Never persist confirmation nonces, scripts or grants.
    op = event.get("type")
    check(not state.get("complete"))
    if op == "complete":
        check(
            state["done"]
            and not any(state.get(k) for k in ("running", "question", "choice"))
        )
        state["complete"] = True
    elif op == "step":
        step = event["choice"]
        if step["kind"] == "workspace":
            import workspace_services
            args = dict(step["args"])
            args.pop("destination", None)
            check(step == workspace_services.choice(dict(service=step["name"], args=args, more=step["more"])))
        else:
            check(step["kind"] in ("plugin", "skill", "text"))
        text(step["task"], 1500)
        check(
            step["kind"] == "workspace" or set(step)
            <= {
                "kind",
                "task",
                "inputs",
                "label",
                "skill",
                "platform",
                "version",
                "name",
                "tag",
                "client",
                "server",
                "useShared",
            }
        )
        check(
            all(type(i) is int and 1 <= i <= len(state["done"]) for i in step["inputs"])
        )
        state["choice"] = step
        state["privateGoal"] = bool(event.get("privateGoal"))
    elif op == "ask":
        state["question"] = text(event["question"], 500)
    elif op == "reply":
        state["clarifications"].append(
            dict(question=state.pop("question"), answer=text(event["answer"], 1500))
        )
    elif op == "running":
        check(state.get("choice"))
        state["running"] = True
        state["fingerprint"] = event.get("fingerprint", "")
    elif op == "ready":
        check(state.get("choice"))
    elif op == "result":
        item = event["result"]
        check(
            set(item) <= {"output", "sensitive", "privateGoal", "observation", "state", "exported"}
        )
        if "exported" in item:
            check(item["exported"] in ("pptx", "png") and item.get("sensitive") is True)
        check(isinstance(item["output"], str))
        check(item["state"] in ("available", "empty", "incomplete"))
        item["fingerprint"] = state.get("fingerprint", "")
        state["steps"].append(state.pop("choice"))
        state["done"].append(item)
        state.pop("privateGoal", None)
    else:
        check(False)
    if op != "running":
        state.pop("running", None)
        state.pop("fingerprint", None)


def handle(s, r):
    channel = text(r["channel"], 256)
    check(
        channel in ("detail", "setup")
        or (channel.startswith("im:") and len(channel) > 3)
    )
    op = r["event"]["type"]
    with s.db:
        s.db.execute("BEGIN IMMEDIATE")
        twins.require(not s.shared and skill_sources.active(s))
        s.db.execute("""CREATE TABLE IF NOT EXISTS task_progress(
            channel TEXT, twin TEXT, rev TEXT, token TEXT, driver TEXT, body TEXT,
            PRIMARY KEY(channel,twin))""")
        if op == "inbox" or (op == "load" and channel == "detail"):
            # Resume tasks left on the old final setup screen in Contacts.
            # A newer task for the same twin always takes precedence.
            s.db.execute(
                "UPDATE OR IGNORE task_progress SET channel='detail' WHERE channel='setup'"
            )
        if op == "inbox":
            # Return only routing metadata. Opening the task still requires the
            # correct twin revision and driver before loading any saved content.
            rows = s.db.execute("""SELECT channel,twin,
                CASE WHEN json_extract(body,'$.complete') THEN 'complete'
                     WHEN json_extract(body,'$.question') IS NOT NULL THEN 'question'
                     WHEN json_extract(body,'$.running') THEN 'attention'
                     ELSE 'resume' END
                FROM task_progress WHERE channel!='setup' ORDER BY rowid""")
            return dict(items=[dict(channel=c, id=i, kind=k) for c, i, k in rows])
        if op == "voices":
            check(channel.startswith("im:"))
            return dict(
                voices=[
                    row[0]
                    for row in s.db.execute(
                        "SELECT twin FROM task_progress WHERE channel=? ORDER BY rowid DESC",
                        (channel,),
                    )
                ]
            )
        actor = twins.resolve(s, r["twin"])
        key = (channel, actor["id"])
        row = s.db.execute(
            "SELECT * FROM task_progress WHERE channel=? AND twin=?", key
        ).fetchone()
        driver = json.dumps(
            [
                r.get("provider"),
                r.get("model"),
                actor.get("connection") or s.get("defaultConnection"),
            ]
        )
        if op == "load":
            if not row:
                return dict(saved=None)
            if row["rev"] != actor["rev"] or row["driver"] != driver:
                return dict(saved=dict(blocked=True), token=row["token"])
            return dict(saved=json.loads(row["body"]), token=row["token"])
        twins.require((row["token"] if row else None) == r.get("token"), CHANGED)
        if op in ("complete", "finish") and channel == "detail":
            twins.require(row and row["rev"] == actor["rev"] and row["driver"] == driver, CHANGED)
            saved = json.loads(row["body"])
            update(saved, {"type": "complete"})
            question = saved["query"]
            for turn in saved["clarifications"]:
                question += "\n\n" + turn["question"] + "\n" + turn["answer"]
            # Archive the final answer only, never raw steps, approvals or inputs.
            answer = saved["done"][-1]["output"]
            if any(step["kind"] == "workspace" for step in saved["steps"]):
                # Service reads may contain private messages or memory. Keep
                # the actual result in the local task view, not synced history.
                answer = "已完成 · " + "、".join(
                    step["task"] for step in saved["steps"] if step["kind"] == "workspace"
                )[:500]
            saved["chatNonce"] = twin_history.append(
                s, actor, question, answer, "task", asked=saved.get("asked")
            )
            if op == "finish":
                s.db.execute("DELETE FROM task_progress WHERE channel=? AND twin=?", key)
                return dict(token=None, chatNonce=saved["chatNonce"])
            token = secrets.token_hex(16)
            s.db.execute(
                "UPDATE task_progress SET token=?,body=? WHERE channel=? AND twin=?",
                (token, json.dumps(saved, ensure_ascii=False), *key),
            )
            return dict(token=token, chatNonce=saved["chatNonce"])
        if op == "remove":
            s.db.execute("DELETE FROM task_progress WHERE channel=? AND twin=?", key)
            return dict(token=None)
        if op == "start":
            twins.require(row is None, CHANGED)
            if channel == "detail":
                # Do not create a resumable task for a question blocked at entry.
                twin_history.check_limit(s, actor)
            state = dict(
                query=text(r["event"]["query"], 1500),
                asked=time.time_ns() // 1_000_000,
                steps=[],
                done=[],
                clarifications=[],
            )
        else:
            twins.require(
                row and row["rev"] == actor["rev"] and row["driver"] == driver, CHANGED
            )
            state = json.loads(row["body"])
            if op == "step" and r["event"]["choice"]["kind"] == "workspace":
                check(channel == "detail")
            if op == "running" and (state.get("choice") or {}).get("kind") == "workspace":
                previous = s.acting
                try:
                    s.acting = actor
                    s.check_driver(r)
                finally:
                    s.acting = previous
            update(state, r["event"])
        token = secrets.token_hex(16)
        s.db.execute(
            "INSERT OR REPLACE INTO task_progress VALUES (?,?,?,?,?,?)",
            (
                *key,
                actor["rev"],
                token,
                driver,
                json.dumps(state, ensure_ascii=False, separators=(",", ":")),
            ),
        )
        return dict(token=token)
