// Keep purchase/import IDs distinct from display names and inference providers.
export const clientApps = {
  codebuddy: "CodeBuddy",
  copilot: "GitHub Copilot",
  qodercn: "Qoder CN",
  qoder: "Qoder",
  qwen: "Qwen Code",
  cursor: "Cursor",
  grok: "Grok Build CLI",
  kiro: "Kiro",
  antigravity: "Antigravity",
  devin: "Devin",
  trae: "TRAE",
  opencode: "OpenCode",
  openclaw: "OpenClaw",
};
export const appName = tool => tool === "CodeBuddy" ? "WorkBuddy Code" : tool;
export const cliTool = tool => Object.values(clientApps).includes(tool);
export const clientProviders = ["codex", "claude", ...Object.keys(clientApps)];
export const clientName = kind => kind === "codex" ? "Codex"
  : kind === "claude" ? "Claude Code" : appName(clientApps[kind]);
