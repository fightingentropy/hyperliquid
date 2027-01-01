// Serves a built dashboard on localhost the way Cloudflare Pages does, with
// every API answered from ./fixtures.ts. Nothing external is ever contacted:
// a small script in the page redirects API calls here, and the Content-Security-Policy
// blocks the rest (such as remote coin icons, which fall back to a badge).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { START, answer, type InfoRequest } from "./fixtures.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon",
};
const POLICY = "img-src 'self' data: blob:; connect-src 'self' data:; font-src 'self'; frame-src 'none'";

// Runs before the app: a clock that starts at START on every load, and API
// calls sent to the stubs. `?frozen` stops the clock for screenshots. Asking for
// the liquidations again gets slightly different sizes, as a real refresh would.
const PAGE_SETUP = `<script>(() => {
  const RealDate = Date, frozen = location.search.includes("frozen");
  const now = () => ${START} + (frozen ? 0 : Math.floor(performance.now()));
  window.Date = class Date extends RealDate { constructor(...args) { args.length ? super(...args) : super(now()); } static now() { return now(); } };
  const realFetch = window.fetch.bind(window);
  let liquidationRequests = 0;
  window.fetch = (url, init) => {
    const target = String(url).replace("https://api.hyperliquid.xyz", "/__stub/hyperliquid").replace("https://api.hypurrscan.io", "/__stub/hypurrscan");
    if (target.startsWith("/__stub/hypurrscan/twap")) {
      return realFetch(target + "?elapsed=" + (now() - ${START}), init);
    }
    if (target.startsWith("/api/liquidations/") && liquidationRequests++) {
      return realFetch(target + "?refresh=" + (liquidationRequests - 1), init);
    }
    return realFetch(target, init);
  };
})()</script>`;

const brotli = (body: string | Buffer, quality: number) => brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });

// The subset of the Pages `_headers` format this project uses: a path pattern
// with an optional `*`, then indented "Name: value" lines.
function readHeaderRules(root: string) {
  const file = join(root, "_headers");
  const rules: { pattern: RegExp; headers: Record<string, string> }[] = [];
  for (const line of existsSync(file) ? readFileSync(file, "utf8").split("\n") : []) {
    if (/^\S/.test(line) && !line.startsWith("#")) {
      const pattern = line.trim().split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
      rules.push({ pattern: new RegExp(`^${pattern}$`), headers: {} });
    } else if (rules.length && line.includes(":")) {
      const at = line.indexOf(":");
      rules[rules.length - 1].headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
    }
  }
  return rules;
}

async function readBody(request: IncomingMessage): Promise<InfoRequest | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
}

export async function serve(directory: string, port = 0) {
  const root = resolve(directory);
  const rules = readHeaderRules(root);
  const files = new Map<string, { type: string; compressed: boolean; body: Buffer; etag: string }>();
  const answers = new Map<string, Buffer | null>();
  const isFile = (file: string) => existsSync(file) && statSync(file).isFile();

  const load = (file: string) => {
    if (!files.has(file)) {
      let raw = readFileSync(file);
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      if (type.startsWith("text/html")) {
        // Preconnects would open real connections, so they are dropped here.
        raw = Buffer.from(raw.toString().replace(/<link rel="(dns-prefetch|preconnect)"[^>]*>/g, "").replace("<head>", `<head>${PAGE_SETUP}`));
      }
      const compressed = /text|javascript|json|svg/.test(type);
      files.set(file, { type, compressed, body: compressed ? brotli(raw, 5) : raw, etag: `"${createHash("sha1").update(raw).digest("hex")}"` });
    }
    return files.get(file)!;
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const stub = url.pathname.match(/^\/__stub\/(\w+)(\/.*)$/);

    if (stub || url.pathname.startsWith("/api/")) {
      const body = await readBody(request);
      const key = `${url.pathname}?${url.searchParams}:${JSON.stringify(body)}`;
      if (!answers.has(key)) {
        const value = answer(stub?.[1] ?? "", stub?.[2] ?? url.pathname, url.searchParams, body);
        if (value === undefined) {
          console.error(`no fixture for ${key}`);
        }
        const text = value === undefined ? null : brotli(JSON.stringify(value), 4);
        // Live polls carry the page's age and never repeat, so they are not kept.
        if (url.searchParams.has("elapsed")) {
          answers.delete(key);
        } else {
          answers.set(key, text);
        }
        send(text);
      } else {
        send(answers.get(key) ?? null);
      }
      return;
    }

    function send(text: Buffer | null) {
      if (text === null) {
        response.writeHead(404, { "content-type": "application/json" }).end('{"message":"no fixture"}');
      } else {
        response.writeHead(200, { "content-type": "application/json", "content-encoding": "br", "content-length": text.length, "cache-control": "no-store" }).end(text);
      }
    }

    // Like Pages, an unknown path gets the nearest 404.html with status 404, or
    // index.html with status 200 when there is none.
    const wanted = join(root, normalize(decodeURIComponent(url.pathname)));
    let missing = null;
    for (let folder = dirname(wanted); !isFile(wanted) && !missing && folder.startsWith(root); folder = dirname(folder)) {
      missing = isFile(join(folder, "404.html")) ? join(folder, "404.html") : null;
    }
    const entry = load(isFile(wanted) ? wanted : (missing ?? join(root, "index.html")));
    const headers = { "cache-control": "public, max-age=0, must-revalidate", etag: entry.etag, "content-security-policy": POLICY };
    rules.filter((rule) => rule.pattern.test(url.pathname)).forEach((rule) => Object.assign(headers, rule.headers));
    if (missing) {
      headers["cache-control"] = "no-store";
    } else if (request.headers["if-none-match"] === entry.etag) {
      response.writeHead(304, headers).end();
      return;
    }
    response.writeHead(missing ? 404 : 200, { ...headers, "content-type": entry.type, "content-length": entry.body.length, ...(entry.compressed && { "content-encoding": "br" }) });
    response.end(entry.body);
  });

  await new Promise<void>((ready, fail) => server.once("error", fail).listen(port, "127.0.0.1", ready));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP address for the benchmark server");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
