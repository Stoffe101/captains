// Run from a disposable checkout with react, react-dom and esbuild installed locally.
// Produces a standalone offline browser test. No T3 backend, profile, account or model.
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
const mock = {
  "@t3tools/client-runtime/environment": "export const scopeThreadRef=()=>null",
  "../../state/entities": "export const useThreadVisibleTurnItems=()=>[]",
  "../ui/button": "export const Button='button'",
  "../ui/textarea": "export const Textarea='textarea'",
  "./useStudio": "export const useStudio=()=>[{}]",
  "./studioLogic": "export const eligible=()=>true,profileOf=()=>({alias:'Disposable'})",
  "../../branding": "export const APP_VERSION='0.1.17'",
  "./captains.logic": "export const threadKeyOf=t=>t.id",
  "./transferWire":
    "export const parseLink=JSON.parse, exchange=async (link,p)=>window.fixtureExchange(p)",
};
const result = await build({
  entryPoints: ["lab/browser.tsx"],
  bundle: true,
  jsx: "automatic",
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "mock",
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(mock, args.path) ? { path: args.path, namespace: "test" } : null,
        );
        b.onLoad({ filter: /.*/, namespace: "test" }, (args) => ({ contents: mock[args.path] }));
      },
    },
  ],
});
fs.writeFileSync(
  path.resolve("browser-test.html"),
  '<!doctype html><meta charset="utf-8"><title>RUNNING</title><style>:root{--primary:#967bff;--primary-foreground:white;--popover:#283658;--muted-foreground:#adb6ce;--foreground:white;--background:#11172b}*{box-sizing:border-box}body{max-width:970px;background:#0b1120;color:#e3e7fb;font:14px sans-serif;margin:auto}button,textarea{padding:7px;background:#1a2138;color:inherit;border:1px solid #ffffff20;border-radius:6px}fieldset{border:0}' +
    fs.readFileSync("src/captains/captains.css", "utf8") +
    '</style><div id="app" class="cp-dialog"></div><pre id="result">RUNNING</pre><script>' +
    result.outputFiles[0].text.replaceAll("</script", "<\\/script") +
    "</script>",
  { flag: "wx" },
);
