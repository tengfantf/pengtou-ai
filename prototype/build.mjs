import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
const result = await build({
  entryPoints: ["src/app.jsx"],
  bundle: true,
  write: false,
  loader: { ".svg": "dataurl", ".png": "dataurl", ".jpg": "dataurl", ".webp": "dataurl" },
  jsx: "automatic",
  minify: true,
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
});
const content = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const notices = ["react", "react-dom", "scheduler", "lucide-react"]
  .map(
    (name) =>
      name + "\n" + readFileSync("node_modules/" + name + "/LICENSE", "utf8"),
  )
  .join("\n")
  .replaceAll("--", "—");
writeFileSync(
  "index.html",
  `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>碰头 AI · 让你的 AI 和我的 AI 先聊聊</title>
<style>${readFileSync("../brand/robots.css", "utf8")}${readFileSync("src/app.css", "utf8")}${readFileSync(
    "src/welcome.css",
    "utf8",
  )}${readFileSync("src/connect.css", "utf8")}${readFileSync(
    "src/local.css",
    "utf8",
  )}${readFileSync("src/skills.css", "utf8")}${readFileSync("src/workbench.css", "utf8")}${readFileSync("src/discovery.css", "utf8")}</style></head>
<body><div id="root"></div><script>${content}</script></body><!-- Third-party notices
${notices}
--></html>`,
);
