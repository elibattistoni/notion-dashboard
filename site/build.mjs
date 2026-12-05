// Puts the Scorcio product page (site/) and the demo export (out/, built with basePath /demo) into
// one folder for GitHub Pages, then checks it. `npm run build:pages` runs build:demo, test:demo and
// this script.
//
//   dist-pages/        the product page (only the files in PAGE_FILES)
//   dist-pages/demo/   the demo export
//
// The checks stop the deploy if the folder could publish Notion code, break the demo or the page,
// or show a figure the README no longer backs.
import { cp, mkdir, readdir, readFile, rm, stat } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const SITE = join(root, "site")
const DEMO = join(root, "out")
const OUT = join(root, "dist-pages")

/** What gets published from site/: an allowlist, so this script and anything else stays out. */
const PAGE_FILES = ["index.html", "404.html", "styles.css", "favicon.svg", "fonts"]
const PAGES = ["index.html", "404.html"]

/** Text that only Notion code or a Notion token would contain (as in test/demo-export-check.sh). */
const NOTION_MARKERS = ["api/workspace", "api/tasks", "notionhq", "api.notion.com", "ntn_", "secret_"]

/**
 * Each figure on the page, with what the README must still say for it. The README is the source:
 * when a figure changes there, this check fails until the page follows.
 */
const FIGURES = [
  { page: "~20 s", readme: /within about 20 s/ },
  { page: "3</span>", readme: /a check is 3 requests/ },
  { page: "Each check is 3 requests", readme: /a check is 3 requests/ },
  { page: "0.7 s", readme: /all 119 tasks load in 2 requests, about 0\.7 s/ },
  { page: "to load 119 tasks, in 2 requests", readme: /all 119 tasks load in 2 requests/ },
  { page: "any other Host header gets 403", readme: /any other `Host` gets 403/ },
  { page: "TruffleHog, Semgrep and npm audit", readme: /TruffleHog and Semgrep[^.]*`npm audit`/ },
]

/** "How it's built" names major versions: package.json is the source for those. */
const VERSIONS = [
  { page: "Next.js 16", dependency: "next", major: "16" },
  { page: "React 19", dependency: "react", major: "19" },
]

const problems = []
const fail = message => problems.push(message)

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function filesIn(dir) {
  return (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
}

// --- Put the folder together ---

if (!(await exists(join(DEMO, "index.html")))) {
  console.error(`No demo export in ${DEMO}: run npm run build:pages (or build:demo first).`)
  process.exit(1)
}
for (const name of PAGE_FILES) {
  if (!(await exists(join(SITE, name)))) {
    console.error(`site/${name} is missing.`)
    process.exit(1)
  }
}

await rm(OUT, { recursive: true, force: true })
await mkdir(OUT)
for (const name of PAGE_FILES) await cp(join(SITE, name), join(OUT, name), { recursive: true })
await cp(DEMO, join(OUT, "demo"), { recursive: true })

const files = await filesIn(OUT)
const rel = file => relative(OUT, file)

// --- Everywhere: no Notion code, no source maps ---

for (const file of files) {
  if (file.endsWith(".map")) fail(`${rel(file)}: source map`)
  if (!/\.(html|txt|js|css|json|svg)$/.test(file)) continue
  const text = await readFile(file, "utf8")
  for (const marker of NOTION_MARKERS) {
    if (text.includes(marker)) fail(`${rel(file)}: contains "${marker}" (Notion code)`)
  }
}

// --- The product page ---

/** The file a root-relative URL on the site resolves to, as GitHub Pages serves it. */
function servedFile(path) {
  const clean = decodeURIComponent(path.split(/[?#]/)[0])
  return join(OUT, clean.endsWith("/") ? `${clean}index.html` : clean)
}

for (const page of PAGES) {
  const html = await readFile(join(OUT, page), "utf8")
  if (/<script\b/i.test(html)) fail(`${page}: has a <script> (the page has no JavaScript)`)
  if (/\sstyle=/i.test(html)) fail(`${page}: inline style attribute (the policy allows only styles.css)`)
  if (/<style\b/i.test(html)) fail(`${page}: <style> element (the policy allows only styles.css)`)
  const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)
  if (!csp) fail(`${page}: no Content-Security-Policy`)
  else if (!csp[1].startsWith("default-src 'none';") || /https?:|\*/.test(csp[1])) {
    fail(`${page}: the policy allows more than this site: ${csp[1]}`)
  }

  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]))
  for (const [, attr, url] of html.matchAll(/\s(href|src)="([^"]*)"/g)) {
    if (url.startsWith("#")) {
      if (url.length > 1 && !ids.has(url.slice(1))) fail(`${page}: ${url} points to no element`)
    } else if (url.startsWith("/") && !url.startsWith("//")) {
      if (!(await exists(servedFile(url)))) fail(`${page}: ${url} is not in dist-pages`)
    } else if (attr === "src" || !/^(https:\/\/develysverse\.com|mailto:hello@develysverse\.com)$/.test(url)) {
      // Only links out to the portfolio and the contact address; nothing loaded from elsewhere.
      fail(`${page}: ${attr}="${url}" leaves the site`)
    }
  }
  // <link> loads (stylesheet, preload, icon) must stay on this site, whatever the policy says.
  for (const [tag] of html.matchAll(/<link\b[^>]*>/g)) {
    const href = tag.match(/href="([^"]*)"/)?.[1] ?? ""
    if (!href.startsWith("/") || href.startsWith("//")) fail(`${page}: <link> loads ${href} from elsewhere`)
  }
}

const css = await readFile(join(OUT, "styles.css"), "utf8")
for (const [, url] of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
  if (/^([a-z]+:|\/\/)/i.test(url)) fail(`styles.css: url(${url}) leaves the site`)
  else if (!(await exists(join(OUT, url)))) fail(`styles.css: url(${url}) is not in dist-pages`)
}

// Each font ships with its licence (SIL OFL 1.1): fonts/<family>-latin-…woff2 next to fonts/<family>-OFL.txt.
for (const file of files.filter(f => f.endsWith(".woff2") && dirname(f) === join(OUT, "fonts"))) {
  const family = rel(file)
    .replace(/^fonts\//, "")
    .replace(/-latin-.*$/, "")
  if (!(await exists(join(OUT, "fonts", `${family}-OFL.txt`)))) fail(`${rel(file)}: no fonts/${family}-OFL.txt`)
}

// Figures and claims on the page must still be what the README says.
const readme = await readFile(join(root, "README.md"), "utf8")
const index = await readFile(join(OUT, "index.html"), "utf8")
for (const { page, readme: backing } of FIGURES) {
  if (!index.includes(page)) fail(`index.html: "${page}" not found (update FIGURES in site/build.mjs)`)
  if (!backing.test(readme)) fail(`README.md no longer says ${backing} for "${page}" on the page`)
}
const { dependencies } = JSON.parse(await readFile(join(root, "package.json"), "utf8"))
for (const { page, dependency, major } of VERSIONS) {
  if (!index.includes(page)) fail(`index.html: "${page}" not found (update VERSIONS in site/build.mjs)`)
  if (dependencies[dependency]?.split(".")[0] !== major) {
    fail(`package.json has ${dependency} ${dependencies[dependency]}, the page says "${page}"`)
  }
}

// --- The demo under /demo/ ---

for (const file of files.filter(f => rel(f).startsWith("demo/") && f.endsWith(".html"))) {
  const html = await readFile(file, "utf8")
  for (const [, url] of html.matchAll(/\s(?:href|src)="(\/[^"]*)"/g)) {
    if (!url.startsWith("/demo/")) fail(`${rel(file)}: ${url} is outside /demo/`)
  }
}
if (!(await readFile(join(OUT, "demo/index.html"), "utf8")).includes('src="/demo/_next/')) {
  fail("demo/index.html: no script from /demo/_next/")
}

if (problems.length > 0) {
  console.error(`dist-pages is not safe to publish:\n- ${problems.join("\n- ")}`)
  process.exit(1)
}
console.log(`dist-pages: ${files.length} files, product page at /, demo at /demo/. All checks passed.`)
