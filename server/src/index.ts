#!/usr/bin/env node
/**
 * Site Check MCP server.
 * Wraps the public Site Check API at site-check.ps-pantheon.com as
 * Model Context Protocol tools. No auth required.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { readFile } from "node:fs/promises";

const API_BASE = process.env.SITE_CHECK_API_URL ?? "https://api.site-check.ps-pantheon.com";
const USER_AGENT = "site-check-mcp/0.1.0";

type ToolArg = {
  name: string;
  type: "string" | "number" | "boolean";
  description: string;
  required?: boolean;
};

type ToolDef = {
  name: string;
  description: string;
  args: ToolArg[];
  /** Build the request from the given args. */
  request: (args: Record<string, unknown>) => { method: "GET" | "POST"; path: string; body?: unknown };
};

/** Build a GET request with the given query params. */
function getWithQuery(path: string, params: Record<string, string>) {
  const qs = new URLSearchParams(params).toString();
  return { method: "GET" as const, path: qs ? `${path}?${qs}` : path };
}

const TOOLS: ToolDef[] = [
  {
    name: "check_site",
    description: "Run a comprehensive site check: DNS, HTTP, TLS, security headers, email auth, Pantheon platform detection. Returns a full Result object with insights.",
    args: [{ name: "url", type: "string", description: "URL or domain to check (e.g. 'pantheon.io')", required: true }],
    request: (a) => getWithQuery("/v1/check", { sc__url: String(a.url) }),
  },
  {
    name: "check_seo",
    description: "Run an SEO audit: title, meta, headings, images, robots.txt, sitemap, structured data (JSON-LD), Open Graph, mixed content.",
    args: [{ name: "url", type: "string", description: "URL to audit", required: true }],
    request: (a) => getWithQuery("/seo", { url: String(a.url) }),
  },
  {
    name: "check_lighthouse",
    description: "Run Lighthouse / PageSpeed Insights. Returns scores, Core Web Vitals, filmstrip, waterfall, asset breakdown, render-blocking, third-party, unused JS/CSS.",
    args: [
      { name: "url", type: "string", description: "URL to test", required: true },
      { name: "strategy", type: "string", description: "'mobile' (default) or 'desktop'" },
    ],
    request: (a) => getWithQuery("/lighthouse", {
      url: String(a.url),
      ...(a.strategy ? { strategy: String(a.strategy) } : {}),
    }),
  },
  {
    name: "check_crux",
    description: "Get Chrome UX Report real-user field metrics (LCP, INP, CLS, FCP, TTFB) for the given URL or origin.",
    args: [{ name: "url", type: "string", description: "URL or origin", required: true }],
    request: (a) => getWithQuery("/crux", { url: String(a.url) }),
  },
  {
    name: "check_migration",
    description: "Run the 10-point Pantheon migration readiness checklist (CMS detection, hosting, DNS, TLS, etc.).",
    args: [{ name: "url", type: "string", description: "URL or domain to evaluate", required: true }],
    request: (a) => ({
      method: "POST",
      path: "/migration-check",
      body: { url: String(a.url) },
    }),
  },
  {
    name: "check_batch",
    description: "Run check_site against up to 10 URLs in parallel.",
    args: [{ name: "urls", type: "string", description: "Comma-separated list of URLs (max 10)", required: true }],
    request: (a) => getWithQuery("/v1/check-batch", { sc__urls: String(a.urls) }),
  },
  {
    name: "compare_sites",
    description: "Crawl-based side-by-side comparison of two sites.",
    args: [
      { name: "url_a", type: "string", description: "First URL", required: true },
      { name: "url_b", type: "string", description: "Second URL", required: true },
    ],
    request: (a) => ({
      method: "POST",
      path: "/compare",
      body: { url_a: String(a.url_a), url_b: String(a.url_b) },
    }),
  },
  {
    name: "probe_agcdn",
    description: "Active probe for AGCDN features: WAF, Image Optimization, rate limiting, geoblocking, bot protection.",
    args: [{ name: "url", type: "string", description: "URL to probe", required: true }],
    request: (a) => getWithQuery("/agcdn-probe", { url: String(a.url) }),
  },
  {
    name: "check_bot_protection",
    description: "Detect bot mitigation services (Fastly Bot Mgmt, Cloudflare, etc.) on the target.",
    args: [{ name: "url", type: "string", description: "URL to check", required: true }],
    request: (a) => getWithQuery("/bot-protection", { url: String(a.url) }),
  },
  {
    name: "check_hsts_preload",
    description: "Check whether a domain is on the Chromium HSTS preload list.",
    args: [{ name: "domain", type: "string", description: "Domain (no scheme)", required: true }],
    request: (a) => getWithQuery("/hsts-preload", { domain: String(a.domain) }),
  },
  {
    name: "discover_subdomains",
    description: "Discover subdomains via SecurityTrails and Certificate Transparency logs (crt.sh).",
    args: [{ name: "domain", type: "string", description: "Apex domain (e.g. 'pantheon.io')", required: true }],
    request: (a) => getWithQuery("/subdomains", { domain: String(a.domain) }),
  },
  {
    name: "check_resources",
    description: "Audit page resources (CSS, JS, images, fonts) for broken or slow loads.",
    args: [{ name: "url", type: "string", description: "URL to audit", required: true }],
    request: (a) => getWithQuery("/resources", { url: String(a.url) }),
  },
  {
    name: "get_dns_history",
    description: "Historical DNS records for the domain via SecurityTrails.",
    args: [{ name: "domain", type: "string", description: "Domain", required: true }],
    request: (a) => getWithQuery("/dns-history", { domain: String(a.domain) }),
  },
  {
    name: "get_whois",
    description: "WHOIS data for the domain via SecurityTrails.",
    args: [{ name: "domain", type: "string", description: "Domain", required: true }],
    request: (a) => getWithQuery("/whois", { domain: String(a.domain) }),
  },
  {
    name: "check_har",
    description: "Analyze a local HAR file (slow requests, errors, cache ratio, per-domain stats). Reads the file and POSTs its contents.",
    args: [{ name: "har_path", type: "string", description: "Absolute path to a .har file on disk", required: true }],
    request: () => { throw new Error("check_har is handled specially in callTool"); },
  },
];

const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

function buildInputSchema(tool: ToolDef) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const arg of tool.args) {
    properties[arg.name] = { type: arg.type, description: arg.description };
    if (arg.required) required.push(arg.name);
  }
  return { type: "object" as const, properties, required };
}

async function callApi(req: { method: "GET" | "POST"; path: string; body?: unknown }) {
  const url = `${API_BASE}${req.path}`;
  const init: RequestInit = {
    method: req.method,
    headers: {
      "User-Agent": USER_AGENT,
      "Accept": "application/json",
      ...(req.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
  };
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    return { isError: true, text: `HTTP ${res.status} ${res.statusText}: ${text.slice(0, 1000)}` };
  }
  return { isError: false, text };
}

async function handleCheckHar(args: Record<string, unknown>) {
  const path = String(args.har_path ?? "");
  if (!path) return { isError: true, text: "har_path is required" };
  let har: string;
  try {
    har = await readFile(path, "utf8");
  } catch (e) {
    return { isError: true, text: `Failed to read HAR file ${path}: ${(e as Error).message}` };
  }
  let parsed: unknown;
  try { parsed = JSON.parse(har); } catch (e) {
    return { isError: true, text: `Invalid JSON in HAR file: ${(e as Error).message}` };
  }
  return await callApi({ method: "POST", path: "/check-har", body: parsed });
}

const server = new Server(
  { name: "site-check", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: buildInputSchema(t),
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const tool = TOOL_BY_NAME.get(req.params.name);
  if (!tool) {
    return { content: [{ type: "text", text: `Unknown tool: ${req.params.name}` }], isError: true };
  }
  const args = (req.params.arguments ?? {}) as Record<string, unknown>;
  const result = tool.name === "check_har"
    ? await handleCheckHar(args)
    : await callApi(tool.request(args));
  return {
    content: [{ type: "text", text: result.text }],
    isError: result.isError,
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
