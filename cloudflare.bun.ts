// Bun adapter for Cloudflare's TypeScript config loader and Miniflare HTTP routing.
// Transform only the installed Cloudflare modules in memory. Keep the CLI's validation,
// mode selection, Worker metadata and deployment code in charge.
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Keep this preload independent of the app's ambient types (browser, Expo or Workers).
interface PluginBuilder {
  onLoad(filter: { filter: RegExp }, load: (file: { path: string }) =>
    { loader: "js" | "ts"; contents: string } | { loader: "object"; exports: object }): void;
}
declare const Bun: {
  main: string;
  Transpiler: new (options: { loader: "ts" }) => {
    scanImports(source: string): { kind: string; path: string }[];
  };
  plugin(plugin: { name: string; setup(build: PluginBuilder): void }): void;
};

// Worker imports are references to entry files. Never execute a Worker during config loading.
function configSource(file: string) {
  return readFileSync(file, "utf8").replace(
    /^import \* as (\w+) from (["']\.\.?\/[^"']+["']) with \{ type: "cf-worker" \};/gm,
    'const $1 = { default: require("node:url").fileURLToPath(new URL($2, import.meta.url)) };',
  );
}

export async function loadConfig(configPath: string) {
  const file = resolve(configPath);
  // Let dev servers watch local config helpers and pick up edits on the next load.
  const dependencies = new Set([file]);
  const parser = new Bun.Transpiler({ loader: "ts" });
  for (const path of dependencies) {
    const local = createRequire(path);
    for (const item of parser.scanImports(configSource(path))) {
      if (item.kind === "import-statement" && item.path.startsWith(".")) dependencies.add(local.resolve(item.path));
    }
    delete require.cache[path];
  }
  const mod = await import(pathToFileURL(file).href);
  return { mod, dependencies };
}

function commonJS(path: string, source: string): object {
  const mod = new Module(path) as Module & { _compile(source: string, filename: string): void };
  mod.filename = path;
  mod._compile(source, path);
  return mod.exports;
}

Bun.plugin({
  name: "cloudflare-on-bun",
  setup(build) {
    build.onLoad({ filter: /\/cloudflare\.config\.ts$/ }, ({ path }) => ({
      loader: "ts", contents: configSource(path),
    }));

    build.onLoad({ filter: /\/miniflare\/dist\/src\/index\.js$/ }, ({ path }) => {
      // Bun's built-in undici ignores dispatchers. Use Miniflare's own pinned dependency.
      const source = readFileSync(path, "utf8");
      const fixed = source.replaceAll('require("undici")', 'require("undici/index.js")');
      const api = commonJS(path, fixed);
      return { loader: "object", exports: { ...api, bunDispatcher: fixed !== source } };
    });

    const tools = /\/(?:@cloudflare\/config\/dist\/index\.mjs|wrangler\/wrangler-dist\/cli\.js|@cloudflare\/vite-plugin\/dist\/websockets-[\w-]+\.mjs)$/;
    build.onLoad({ filter: tools }, ({ path }) => {
      // Replace just the module.registerHooks import, preserving default-export checks.
      const loader = /registerConfigHooks\(\);\s+const url\d* = [^\n]+;\s+const dependencies = [^\n]+;\s+const (mod\d*) = await depsStore\.run\([^\n]+;/;
      // Retain Cloudflare's compatibility errors unless this Miniflare uses real Undici.
      const missing = '!require("miniflare").bunDispatcher';
      const source = readFileSync(path, "utf8")
        .replace(loader, 'const {mod: $1, dependencies} = await require(' + JSON.stringify(fileURLToPath(import.meta.url)) + ').loadConfig(configPath);')
        .replace(/process\.versions\.bun(?=\) throw new UserError[^(\n]*\("Remote bindings can't work under Bun)/, missing)
        .replace('...isBun() && { UNSUPPORTED_RUNTIME_MESSAGE:', '...' + missing + ' && { UNSUPPORTED_RUNTIME_MESSAGE:')
        .replace(/isBun\(\)(?=\) throw new UserError[^\n]+test harness dispatch under bun)/, missing);
      if (path.endsWith(".mjs")) return { loader: "js", contents: source };
      const cli = source.replace(/(?:__)?require\.main === module/, String(Bun.main === path));
      return { loader: "object", exports: commonJS(path, cli) };
    });
  },
});
