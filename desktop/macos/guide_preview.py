"""Read ahead for the next app or for model selection on the last app."""

import json
import sqlite3
import threading
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import closing

import accounts
import engine

_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="guide-preview")


# Clients may be slow to report their login. Do not serialize them behind
# a file scan or let a CLI hold up the active app's source editors.
_model_workers = ThreadPoolExecutor(max_workers=3, thread_name_prefix="guide-models")


def saved_imports(account, twin):
    """Display-only names from the saved destinations. Never scan apps or read secrets."""
    import account_library, mcp_library, skill_pack, source_policy

    skills = {source_policy.ALIASES.get(name, name): key
              for key, (name, _) in skill_pack.SOURCES.items()}
    excluded = {tuple(x) for x in twin.get("disabledActions", [])}
    linked = set(twin.get("sharedMemory", []))
    result = {}
    for shared in (False, True):
        tools = [x["tool"] for x in twin.get("imports", []) if x["shared"] == shared]
        if not tools:
            continue
        try:
            user = account_library.Personal(account) if shared else account
            path = account_library.address(user) / "memory.sqlite3"
            if not path.is_file():
                continue
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0)) as db:
                tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                owners = dict(db.execute("SELECT sid,twin FROM mind_owner")) if "mind_owner" in tables else {}
                for tool in tools:
                    row = result[tool] = dict(projects=[], skills=[], plugins=[])
                    if "scope" in tables:
                        row["projects"] = [cwd for sid, cwd in db.execute(
                            "SELECT id,cwd FROM scope WHERE tool=? ORDER BY cwd", (tool,)
                        ) if owners.get(sid, twin["id"]) == twin["id"]
                           and (not shared or "sharedMemory" not in twin or sid in linked)]
                    key = skills.get(tool)
                    if key and "app_skill" in tables:
                        row["skills"] = [r[0].replace("personal/", "个人技能/" if key == "doubao" else "~/.codex/skills/", 1) for r in db.execute(
                            "SELECT name FROM app_skill WHERE tool=? ORDER BY name", (key,)
                        )]
                    if key == "codex" and "skill_project" in tables:
                        row["skills"].extend(f"{name} · {cwd}" for name, cwd in db.execute(
                            "SELECT name,cwd FROM skill_sync JOIN skill_project USING(sid) WHERE error=''"
                        ))
                    row["skills"] = sorted(set(row["skills"]) | {
                        x["name"] for x in twin.get("sharedSkills", []) if x["tool"] == key
                    })
                    client = mcp_library.CLIENTS.get(tool)
                    if client and "plugin_grant" in tables:
                        for server, actions in db.execute(
                            "SELECT server,actions FROM plugin_grant WHERE client=?", (client,)
                        ):
                            prefix = "" if server.startswith("cache-") else server + " · "
                            row["plugins"].extend(
                                prefix + action for action in json.loads(actions)
                                if (shared, client, server, action) not in excluded
                            )
        except (accounts.AccountError, sqlite3.Error, ValueError, OSError):
            # A locked or unavailable library must not delay the live editor.
            continue
    return result


def client_models(provider, owner):
    models = []
    try:
        if provider == "codex":
            import codex_source

            if engine.login() == "ChatGPT 已登录":
                codex_source.verify(owner)
                models = engine.choices()
        elif provider in engine.CLIENT_NAMES:
            import client_models as cli

            models = cli.verify(provider, owner)["models"]
        elif provider == "claude":
            engine.verify_claude(owner)
            models = engine.claude_models()
    except (engine.DriverError, OSError):
        pass
    return models


class ModelPreview:
    """Keep model lists for one guide. Eligibility and labels come from each read."""

    def __init__(self):
        self.jobs = {}

    def prime(self, client, models):
        # Some SDKs report identity and models together. Reuse that result
        # in this guide only, never to authorize a connection or a request.
        key = client["provider"], client["owner"]
        if key in self.jobs:
            self.jobs[key].cancel()
        ready = Future()
        ready.set_result(models)
        self.jobs[key] = ready

    def prepare(self, clients, *, retry_empty=False):
        # Only reconcile a complete selection, never a partially rebuilt route.
        keys = [(c["provider"], c["owner"]) for c in clients if not c.get("issue")]
        for key in self.jobs.keys() - set(keys):
            self.jobs.pop(key).cancel()
        for key in keys:
            job = self.jobs.get(key)
            if job is None or (retry_empty and job.done() and not job.result()):
                self.jobs[key] = _model_workers.submit(client_models, *key)

    def cancel(self):
        for job in self.jobs.values():
            job.cancel()

    def read(self, clients):
        rows = []
        for client in clients:
            if client.get("issue"):
                rows.append(dict(client, models=[]))
                continue
            models = self.jobs[client["provider"], client["owner"]].result()
            if models:
                rows.append(dict(client, models=models))
        return rows


def catalog(row, cancelled=None):
    """Read skill names and plugin metadata without running any operations."""
    import mcp_library
    import skill_sources

    tool = row["tool"]
    result = {}
    if row.get("skill"):
        result["folders"] = skill_sources.skill_folders(row["skill"])
    if tool in mcp_library.CLIENTS and not (cancelled and cancelled.is_set()):
        try:
            result["choices"] = mcp_library.discover(mcp_library.CLIENTS[tool])
        except accounts.AccountError:
            pass  # The normal panel can retry a temporarily unreadable config.
    return result


def scan(row, cancelled):
    """Inspect local metadata only. Never open a destination or run a plugin here."""
    import host_platform
    import local

    tool = row["tool"]
    result = catalog(row, cancelled)
    root = local.DEFAULTS.get(tool)
    if root and root.is_dir() and not root.is_symlink():
        headers = {}
        for path in local.project_files(tool, root):
            if cancelled.is_set():
                return {}
            try:
                st = path.stat()
                key = (str(path), host_platform.inode(st), st.st_size, st.st_mtime_ns)
                headers[key] = local.project_header(tool, root, path)
            except OSError:
                continue
        result["headers"] = headers
    return result


class Preview:
    def __init__(self, epoch, row):
        self.epoch = epoch
        self.row = row
        self.stop = threading.Event()
        self.job = _worker.submit(scan, row, self.stop)

    def cancel(self):
        self.stop.set()
        self.job.cancel()

    def take(self, epoch, row):
        if self.epoch != epoch or row != self.row or not self.job.done():
            self.cancel()
            return None
        if self.job.cancelled() or self.job.exception():
            return None
        return self.job.result()


def materialize(account, row, data, *, refresh_projects=False):
    """Merge metadata with up-to-date destination bindings after the switch."""
    import account_library
    import local
    import mcp_library
    import plugin_runtime
    import skill_sources

    tool = row["tool"]
    user = account_library.Personal(account) if row["shared"] else account
    store = local.Store(account_library.address(user))
    result = {}
    with closing(store.db):
        accounts.setup_sources(store, account.base, (account.uid, account.epoch))
        accounts.require(skill_sources.active(store), "changed")
        if data is None:
            # Only refresh this app's project metadata. Store.index skips
            # unchanged files and never imports conversation bodies.
            data = catalog(row)
            if tool in local.DEFAULTS and (refresh_projects or not int(store.get("checked") or 0)):
                data["headers"] = {}
        if "choices" in data:
            client = mcp_library.CLIENTS[tool]
            grants = plugin_runtime.dispatch(store, store, {"action": "available"})
            result["plugins"] = mcp_library.preview_entries(
                store.db, client, data["choices"]
            )
            result["grants"] = grants
        if tool == "Codex" and row.get("modelOwner"):
            result["profile"] = {"id": row["modelOwner"], "label": row["label"]}
        if "headers" in data and store.root(tool) == local.DEFAULTS[tool]:
            # Check current paths, file identities and ownership before using a
            # header. Do not run sync or import any conversation bodies.
            with store.db:
                store.db.execute("BEGIN IMMEDIATE")
                accounts.require(skill_sources.active(store), "changed")
                store.put("status" + tool, store.index(tool, prepared=data["headers"]))
            result["memory"] = store.project_source(tool)
        if "folders" in data:
            skills = skill_sources.status(store)
            skill_sources.preview(
                user, store, skills, row["skill"], folders=data["folders"],
                project_owner=row.get("modelOwner", "")
            )
            result["skills"] = skills
    return result
