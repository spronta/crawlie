import { mergeConfig, type Plugin } from "vite";
import base from "./vite.config";

/** Put the script and styles inside the page, so a shared map is one file. */
const oneFile: Plugin = {
  name: "one-file",
  enforce: "post",
  generateBundle(_, bundle) {
    const page = Object.values(bundle).find((f) => f.fileName.endsWith(".html"));
    if (page?.type !== "asset") return;
    let html = String(page.source), code = "", css = "";
    for (const [name, f] of Object.entries(bundle)) {
      if (f === page) continue;
      if (f.type === "chunk") code += f.code;
      else if (name.endsWith(".css")) css += String(f.source);
      delete bundle[name];
    }
    html = html
      .replace(/\s*<script type="module"[^>]*><\/script>/g, "")
      .replace(/\s*<link rel="(stylesheet|modulepreload)"[^>]*>/g, "")
      .replace("</head>", () => `<style>${css}</style></head>`)
      .replace("</body>", () => `<script type="module">${code.replace(/<\/script/g, "<\\/script")}</script></body>`);
    page.source = html;
  },
};

export default mergeConfig(base, {
  plugins: [oneFile],
  publicDir: false,
  build: { outDir: "public", emptyOutDir: false, rollupOptions: { input: "share.html", output: { inlineDynamicImports: true } } },
});
