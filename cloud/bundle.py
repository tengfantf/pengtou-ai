"""Install only platform-independent client dependencies and public desktop settings."""

from pathlib import Path
import json, shutil, subprocess, sys

base = Path(__file__).resolve().parents[1]
source = base / "runtime/cloud"
dest = Path(sys.argv[1])
# The staging tree defaults to the international preview. The installer
# selects a public profile before signing the final app. Never read a pilot ticket.
profile = json.loads((base / "desktop/macos/region.json").read_bytes())
deps = source / "deps"
if not all(
    (deps / (name + ".dist-info")).exists()
    for name in ("websockets-15.0.1", "certifi-2026.11.20", "pyjwt-2.15.1")
):
    subprocess.run(
        [
            "uv",
            "pip",
            "install",
            "--target",
            str(deps),
            "--python-version",
            "3.12",
            "--no-compile",
            "websockets==15.0.1",
            "certifi==2026.11.20",
            "pyjwt==2.15.1",
        ],
        check=True,
    )
for package in ["websockets", "certifi", "jwt"]:
    shutil.copytree(
        deps / package,
        dest / package,
        ignore=shutil.ignore_patterns(
            "*.so", "*.dylib", "*.pyd", "*.c", "*.pyc", "__pycache__"
        ),
    )
    license = next(deps.glob(("pyjwt" if package == "jwt" else package) + "-*.dist-info/licenses/LICENSE"))
    shutil.copyfile(license, dest / package / "LICENSE")
for name in ("update.py", "apply_update.py"):
    shutil.copyfile(base / "desktop/update" / name, dest / name)
(dest / "channel.json").write_text(json.dumps(profile["channel"]))
(dest / "relay.json").write_text(
    json.dumps(
        {
            "url": "wss://" + profile["relay"] + "/v1/link",
            "admission": "device-v1",
        }
    )
)
shutil.copyfile(base / "desktop/macos/device.py", dest / "device.py")
shutil.copyfile(base / "desktop/macos/cloud_link.py", dest / "cloud_link.py")
for name in (
    "pt_gateway.py",
    "region.json",
    "vault.py",
    "browser_memory.py",
    "doubao.py",
    "source_links.py",
    "transcripts.py",
    "accounts.py",
    "guide_preview.py",
    "codebuddy_driver.py",
    "codebuddy.cjs",
    "client_models.py",
    "native_models.py",
    "client_models.cjs",
    "account_library.py",
    "source_policy.py",
    "chat_agent.py",
    "offline_reply.py",
    "online_followup.py",
    "offline_digest.py",
    "helper_expertise.py",
    "resource_sync.py",
    "private_backup.py",
    "twins.py",
    "twin_tasks.py",
    "workspace_services.py",
    "task_progress.py",
    "twin_history.py",
    "mind.py",
    "connections.py",
    "api_driver.py",
    "codex_live.py",
    "discovery.py",
    "experience_library.py",
    "chat_memory.py",
    "im_cache.py",
    "hosted.py",
    "feed.py",
    "skill_sync.py",
    "mcp_library.py",
    "plugin_http.py",
    "plugin_auth.py",
    "plugin_restore.py",
    "plugin_runtime.py",
    "skill_runtime.py",
    "skill_artifacts.py",
    "doubao_image.py",
    "skill_presentation.py",
    "skill_runner.py",
    "skill_permissions.py",
    "skill_windows.py",
    "skill_sources.py",
    "skill_pack.py",
    "codex_source.py",
    "codex_memory.py",
):
    shutil.copyfile(base / "desktop/macos" / name, dest / name)
(dest / "endpoint.json").write_text(json.dumps({"url": "https://" + profile["account"] + "/v1/account"}))
extension = dest / "browser-extension"
extension.mkdir(exist_ok=True)
for name in ("manifest.json", "icon.png", "worker.js", "sites.js", "watch.js", "popup.html", "popup.js", "popup.css"):
    shutil.copyfile(base / "browser-extension" / name, extension / name)
