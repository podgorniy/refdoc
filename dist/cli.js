#!/usr/bin/env node


// src/cli/index.ts
import fs6 from "node:fs";
import path7 from "node:path";

// src/core/config.ts
import fs from "node:fs";
import path from "node:path";

// src/core/utils.ts
var CATEGORY_PALETTE = [
  "#3b82f6",
  // blue
  "#8b5cf6",
  // violet
  "#10b981",
  // emerald
  "#f59e0b",
  // amber
  "#ec4899",
  // pink
  "#06b6d4",
  // cyan
  "#f97316",
  // orange
  "#6366f1",
  // indigo
  "#14b8a6",
  // teal
  "#e11d48"
  // rose
];
function pickCategoryColor(index, kind) {
  if (kind === "bracket") return "#8b5cf6";
  if (kind === "doc") return "#0ea5e9";
  if (kind === "wiki") return "#14b8a6";
  return CATEGORY_PALETTE[index % CATEGORY_PALETTE.length];
}
function naturalCompare(a, b) {
  const pa = a.split(/(\d+)/);
  const pb = b.split(/(\d+)/);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const sa = pa[i] ?? "";
    const sb = pb[i] ?? "";
    if (sa === sb) continue;
    const na = /^\d+$/.test(sa) ? Number(sa) : NaN;
    const nb = /^\d+$/.test(sb) ? Number(sb) : NaN;
    if (!Number.isNaN(na) && !Number.isNaN(nb)) {
      if (na !== nb) return na - nb;
    }
    const cmp = sa.localeCompare(sb, void 0, { sensitivity: "base" });
    if (cmp !== 0) return cmp;
  }
  return a.localeCompare(b);
}
function slugify(text) {
  return text.toLowerCase().replace(/[`*_~[\]()]/g, "").replace(/[^a-z0-9\u0400-\u04ff]+/g, "-").replace(/^-+|-+$/g, "") || "section";
}
function anchorIdForDef(entityKey, index = 0) {
  const safe = entityKey.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return index === 0 ? `refdef-${safe}` : `refdef-${safe}-${index}`;
}
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function normalizePosixPath(p) {
  return p.replace(/\\/g, "/").replace(/^\.\//, "");
}
function makeSnippet(lineText, maxLen = 180) {
  const cleaned = lineText.replace(/^\s*\|/, "").replace(/\|\s*$/, "").replace(/\s*\|\s*/g, " \xB7 ").replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen - 1).trimEnd() + "\u2026";
}
function inferParentId(id, sep = ".") {
  if (id.startsWith("[") || id.includes("/") || id.endsWith(".md")) return void 0;
  const idx = id.lastIndexOf(sep);
  if (idx <= 0) return void 0;
  return id.slice(0, idx);
}
var DEFAULT_NOISE_IDS = /* @__PURE__ */ new Set([
  "SHA-1",
  "SHA-256",
  "SHA-384",
  "SHA-512",
  "UTF-8",
  "UTF-16",
  "UTF-32",
  "ISO-8601",
  "HTTP-1",
  "HTTP-2",
  "HTTP-3",
  "TLS-1.2",
  "TLS-1.3",
  "ES-2020",
  "ES-2022",
  "ES-2023",
  "AES-128",
  "AES-256",
  "EC-256",
  "RSA-2048",
  "X-509",
  "Base-64",
  "BASE-64",
  "O-1",
  "O-N"
]);
var DEFAULT_NOISE_PREFIXES = /* @__PURE__ */ new Set([
  "SHA",
  "UTF",
  "ISO",
  "HTTP",
  "HTTPS",
  "TLS",
  "SSL",
  "AES",
  "RSA",
  "UUID",
  "MIME",
  "POSIX",
  "IEEE",
  "ANSI",
  "ASCII",
  "ECMA",
  "CSS",
  "HTML",
  "JSON",
  "YAML",
  "TOML",
  "XML",
  "SQL",
  "GRPC",
  "REST"
]);

// src/core/config.ts
var DEFAULT_CONFIG_FILENAMES = ["refdoc.config.json", ".refdocrc.json"];
var DEFAULT_IGNORES = [
  "node_modules",
  ".git",
  "dist",
  "dist-test",
  ".next",
  ".cache",
  "coverage",
  "refdoc-site"
];
function findConfigFile(startDir) {
  for (const name of DEFAULT_CONFIG_FILENAMES) {
    const candidate = path.join(startDir, name);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return void 0;
}
function loadConfigFile(configPath) {
  const raw = fs.readFileSync(configPath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in config file ${configPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Config file ${configPath} must contain a JSON object.`);
  }
  return parsed;
}
function validateCustomCategories(categories) {
  const out = [];
  for (const cat of categories) {
    if (!cat.id || !cat.label || !cat.pattern) {
      throw new Error(
        `Custom category requires "id", "label", and "pattern": ${JSON.stringify(cat)}`
      );
    }
    let re;
    try {
      re = new RegExp(cat.pattern, cat.flags ?? "");
    } catch (err) {
      throw new Error(
        `Invalid regex pattern in category "${cat.id}": ${err instanceof Error ? err.message : String(err)}`
      );
    }
    const emptyMatch = re.exec("");
    if (emptyMatch && emptyMatch[0] === "") {
      throw new Error(
        `Custom category "${cat.id}" pattern "${cat.pattern}" matches empty strings; please make it match non-empty tokens.`
      );
    }
    out.push({
      ...cat,
      scope: cat.scope ?? "global",
      matchInCodeBlocks: cat.matchInCodeBlocks ?? false,
      parentSeparator: cat.parentSeparator ?? "."
    });
  }
  return out;
}
function resolveConfig(cliRoots, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  let fileConfig = {};
  let configDir = cwd;
  const explicitConfigPath = options.configPath ? path.resolve(cwd, options.configPath) : findConfigFile(cwd);
  if (explicitConfigPath) {
    fileConfig = loadConfigFile(explicitConfigPath);
    configDir = path.dirname(explicitConfigPath);
  }
  const merged = {
    ...fileConfig,
    ...options.overrides,
    autodetect: {
      ...fileConfig.autodetect,
      ...options.overrides?.autodetect
    },
    answers: {
      enabled: options.overrides?.answers?.enabled ?? fileConfig.answers?.enabled ?? true,
      writablePaths: [
        ...fileConfig.answers?.writablePaths ?? [],
        ...options.overrides?.answers?.writablePaths ?? []
      ]
    }
  };
  let roots;
  if (cliRoots.length > 0) {
    roots = cliRoots.map((r) => path.resolve(cwd, r));
  } else if (merged.roots && merged.roots.length > 0) {
    roots = merged.roots.map((r) => path.resolve(configDir, r));
  } else {
    roots = [cwd];
  }
  const excludeIds = new Set(DEFAULT_NOISE_IDS);
  for (const ex of merged.excludeIds ?? []) {
    excludeIds.add(ex);
  }
  const categories = validateCustomCategories(merged.categories ?? []);
  const defaultTitle = roots.length === 1 ? path.basename(roots[0]) : path.basename(commonAncestor(roots)) || "refdoc";
  return {
    roots,
    configDir,
    ignore: [...DEFAULT_IGNORES, ...merged.ignore ?? []],
    autodetect: {
      dashed: merged.autodetect?.dashed ?? true,
      compact: merged.autodetect?.compact ?? true,
      bracketed: merged.autodetect?.bracketed ?? true,
      wikilinks: merged.autodetect?.wikilinks ?? true,
      docPaths: merged.autodetect?.docPaths ?? true,
      localIds: merged.autodetect?.localIds ?? true
    },
    excludeIds,
    authorityPaths: merged.authorityPaths ?? [],
    categories,
    title: merged.title ?? defaultTitle,
    answers: {
      enabled: merged.answers?.enabled ?? true,
      writablePaths: [...new Set((merged.answers?.writablePaths ?? []).filter(Boolean))]
    }
  };
}
function commonAncestor(paths) {
  if (paths.length === 0) return process.cwd();
  if (paths.length === 1) {
    const p = paths[0];
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return path.dirname(p);
    return p;
  }
  const split = paths.map((p) => path.resolve(p).split(path.sep));
  const minLen = Math.min(...split.map((s) => s.length));
  const common = [];
  for (let i = 0; i < minLen; i++) {
    const part = split[0][i];
    if (split.every((s) => s[i] === part)) {
      common.push(part);
    } else {
      break;
    }
  }
  return common.join(path.sep) || path.sep;
}

// src/core/indexer.ts
import { visit as visit3, SKIP as SKIP3 } from "unist-util-visit";

// src/core/scanner.ts
import fs2 from "node:fs";
import path2 from "node:path";
var MARKDOWN_EXTS = /* @__PURE__ */ new Set([".md", ".mdx", ".markdown"]);
function shouldIgnore(name, relPath, ignoreList) {
  if (name.startsWith(".") && name !== ".") return true;
  for (const pattern of ignoreList) {
    const clean = pattern.replace(/^\*\*\/|\/\*\*$/g, "").replace(/\/$/, "");
    if (!clean) continue;
    if (name === clean) return true;
    if (relPath === clean || relPath.startsWith(clean + "/") || relPath.includes("/" + clean + "/")) {
      return true;
    }
  }
  return false;
}
function scanMarkdownFiles(roots, ignoreList) {
  const existingRoots = roots.map((r) => path2.resolve(r));
  for (const r of existingRoots) {
    if (!fs2.existsSync(r)) {
      throw new Error(`Path does not exist: ${r}`);
    }
  }
  let baseDir;
  if (existingRoots.length === 1) {
    const st = fs2.statSync(existingRoots[0]);
    baseDir = st.isDirectory() ? path2.dirname(existingRoots[0]) : path2.dirname(existingRoots[0]);
    if (st.isDirectory()) {
      baseDir = existingRoots[0];
    }
  } else {
    baseDir = commonAncestor(existingRoots);
  }
  const seenAbs = /* @__PURE__ */ new Set();
  const results = [];
  function walk(absPath, rootName) {
    const st = fs2.statSync(absPath);
    if (st.isFile()) {
      const ext = path2.extname(absPath).toLowerCase();
      if (!MARKDOWN_EXTS.has(ext)) return;
      if (seenAbs.has(absPath)) return;
      seenAbs.add(absPath);
      const rel = normalizePosixPath(path2.relative(baseDir, absPath));
      const content = fs2.readFileSync(absPath, "utf8");
      results.push({
        absPath,
        relPath: rel || path2.basename(absPath),
        rootName,
        content,
        mtimeMs: st.mtimeMs,
        sizeBytes: st.size
      });
      return;
    }
    if (!st.isDirectory()) return;
    const entries = fs2.readdirSync(absPath, { withFileTypes: true });
    for (const entry of entries) {
      const childAbs = path2.join(absPath, entry.name);
      const childRel = normalizePosixPath(path2.relative(baseDir, childAbs));
      if (shouldIgnore(entry.name, childRel, ignoreList)) continue;
      if (entry.isDirectory()) {
        walk(childAbs, rootName);
      } else if (entry.isFile()) {
        walk(childAbs, rootName);
      }
    }
  }
  for (const r of existingRoots) {
    const rootName = path2.basename(r);
    walk(r, rootName);
  }
  results.sort((a, b) => naturalCompare(a.relPath, b.relPath));
  return results;
}

// src/core/definitions.ts
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { toString as mdastToString } from "mdast-util-to-string";
var parser = unified().use(remarkParse).use(remarkGfm);
var DASHED_EXACT_RE = /^([A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*)$/;
var COMPACT_EXACT_RE = /^([A-Z]\d+(?:\.\d+)*)$/;
var BRACKET_EXACT_RE = /^(\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\])$/;
var WIKI_EXACT_RE = /^\[\[([^\[\]|#]+)(?:\|[^\[\]]+)?\]\]$/;
function parseMarkdownAst(markdown) {
  return parser.parse(markdown);
}
function sliceRaw(content, node) {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  if (typeof start === "number" && typeof end === "number" && end >= start) {
    return content.slice(start, end);
  }
  return mdastToString(node);
}
function sliceTableCell(content, node) {
  return sliceRaw(content, node).replace(/^\s*\|\s*/, "").replace(/\s*\|\s*$/, "").trim();
}
function stripOuterDecorators(text) {
  let s = text.trim();
  for (let i = 0; i < 3; i++) {
    if (s.startsWith("**") && s.endsWith("**") && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith("__") && s.endsWith("__") && s.length > 4) {
      s = s.slice(2, -2).trim();
    } else if (s.startsWith("`") && s.endsWith("`") && s.length > 2 && !s.slice(1, -1).includes("`")) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}
function matchExactToken(token, customCategories) {
  const cleaned = stripOuterDecorators(token);
  if (!cleaned) return null;
  for (const cat of customCategories) {
    const re = new RegExp(`^(?:${cat.pattern})$`, cat.flags ?? "");
    if (re.test(cleaned)) {
      return { rawId: cleaned, familyHint: "custom", customCategoryId: cat.id };
    }
  }
  if (DASHED_EXACT_RE.test(cleaned)) {
    return { rawId: cleaned, familyHint: "dashed" };
  }
  if (COMPACT_EXACT_RE.test(cleaned)) {
    return { rawId: cleaned, familyHint: "compact" };
  }
  if (BRACKET_EXACT_RE.test(cleaned)) {
    return { rawId: cleaned, familyHint: "bracket" };
  }
  const wikiM = WIKI_EXACT_RE.exec(cleaned);
  if (wikiM) {
    return { rawId: `[[${wikiM[1].trim()}]]`, familyHint: "wiki" };
  }
  return null;
}
function matchLeadingId(rawText, plainText, customCategories, allowPlainLeading) {
  const trimmedRaw = rawText.trim();
  const trimmedPlain = plainText.trim();
  const boldStart = /^(?:\*\*|__)(`?[^*_]+?`?)(?:\*\*|__)(?:\s*[:—–.-]\s*|\s+|$)(.*)/s.exec(
    trimmedRaw
  );
  if (boldStart) {
    const insideBold = boldStart[1].trim();
    const afterBold = boldStart[2].trim();
    const exact = matchExactToken(insideBold, customCategories);
    if (exact) {
      return { ...exact, restTitle: afterBold };
    }
    const leadInBold = /^(`?\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\]`?|[A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*|[A-Z]\d+(?:\.\d+)*)(?:[.:]|\s*[—–(-]|\s+)(.*)$/s.exec(
      insideBold
    );
    if (leadInBold) {
      const tok = matchExactToken(leadInBold[1], customCategories);
      if (tok) {
        const rest = (leadInBold[2] + (afterBold ? " " + afterBold : "")).trim();
        return { ...tok, restTitle: rest };
      }
    }
  }
  const codeStart = /^`([^`]+)`(?:\s*[:—–.-]\s*|\s+|$)(.*)/s.exec(trimmedRaw);
  if (codeStart) {
    const exact = matchExactToken(codeStart[1], customCategories);
    if (exact) {
      return { ...exact, restTitle: codeStart[2].trim() };
    }
  }
  if (allowPlainLeading) {
    for (const cat of customCategories) {
      const re = new RegExp(`^(${cat.pattern})(?:\\s*[:\u2014\u2013-]\\s*|\\s+|$)(.*)$`, (cat.flags ?? "") + "s");
      const m = re.exec(trimmedPlain);
      if (m) {
        return {
          rawId: m[1].trim(),
          familyHint: "custom",
          customCategoryId: cat.id,
          restTitle: m[2].trim()
        };
      }
    }
    const plainLead = /^([A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*|[A-Z]\d+(?:\.\d+)*)(?:\s*[:—–-]\s*|\s+|$)(.*)$/s.exec(
      trimmedPlain
    );
    if (plainLead) {
      const tok = matchExactToken(plainLead[1], customCategories);
      if (tok) {
        return { ...tok, restTitle: plainLead[2].trim() };
      }
    }
  }
  return null;
}
function matchTrailingParenId(plainHeading, customCategories) {
  const m = /\(([^()]{1,40})\)\s*$/.exec(plainHeading.trim());
  if (!m) return null;
  const inner = m[1].trim();
  return matchExactToken(inner, customCategories);
}
function buildTableExcerpt(headers, rawCells, idColIdx, subtitleFromIdCell, groupPrefix) {
  const remaining = [];
  for (let c = 0; c < rawCells.length; c++) {
    if (c === idColIdx) continue;
    if (idColIdx === 1 && c === 0) continue;
    const val = rawCells[c].trim();
    if (!val || val === "\u2014" || val === "-") continue;
    remaining.push({ header: (headers[c] ?? "").trim(), value: val });
  }
  let title = subtitleFromIdCell;
  const parts = [];
  if (remaining.length === 0) {
    return { title, excerptMd: title };
  }
  if (remaining.length === 1) {
    if (!title) {
      return {
        title: "",
        excerptMd: groupPrefix ? `*${groupPrefix}* \u2014 ${remaining[0].value}` : remaining[0].value
      };
    }
    return {
      title,
      excerptMd: `**${title}** \u2014 ${remaining[0].value}`
    };
  }
  let startIdx = 0;
  if (!title && remaining[0].value.length <= 160) {
    title = remaining[0].value;
    startIdx = 1;
  }
  if (title) {
    parts.push(`**${title}**`);
  }
  const metaItems = [];
  for (let i = startIdx; i < remaining.length; i++) {
    const { header, value } = remaining[i];
    if (value.length > 60 || /as data|expected|what|meaning|delivers|how|detail/i.test(header)) {
      parts.push(header && parts.length > 1 ? `**${header}:** ${value}` : value);
    } else {
      metaItems.push(header ? `**${header}:** ${value}` : value);
    }
  }
  if (groupPrefix) {
    metaItems.unshift(`**Group:** ${groupPrefix}`);
  }
  if (metaItems.length > 0) {
    parts.push(metaItems.join(" \xB7 "));
  }
  return { title: stripOuterDecorators(title), excerptMd: parts.join("\n\n") };
}
function extractSectionExcerpt(children, headingIdx, headingDepth, rawContent, maxChars = 750) {
  const headingNode = children[headingIdx];
  const parts = [];
  let total = 0;
  let endLine = headingNode.position?.end?.line ?? headingNode.position?.start?.line ?? 1;
  for (let i = headingIdx + 1; i < children.length; i++) {
    const child = children[i];
    if (child.type === "heading" && child.depth <= headingDepth) break;
    if (child.type === "heading" && parts.length > 0) break;
    const raw = sliceRaw(rawContent, child).trim();
    if (!raw) continue;
    if (child.type === "table") {
      const rowCount = Math.max(0, child.children.length - 1);
      if (parts.length === 0) {
        parts.push(`*Defines ${rowCount} item${rowCount === 1 ? "" : "s"} in this section.*`);
      }
      endLine = child.position?.end?.line ?? endLine;
      break;
    }
    if (total + raw.length > maxChars && parts.length > 0) {
      break;
    }
    if (raw.length > maxChars) {
      parts.push(raw.slice(0, maxChars).trimEnd() + "\u2026");
      endLine = child.position?.end?.line ?? endLine;
      break;
    }
    parts.push(raw);
    total += raw.length;
    endLine = child.position?.end?.line ?? endLine;
    if (parts.length >= 2) break;
  }
  return { excerptMd: parts.join("\n\n"), endLine };
}
function parseDocument(file, config) {
  const ast = parseMarkdownAst(file.content);
  const headings = [];
  const slugCounts = /* @__PURE__ */ new Map();
  const candidateDefs = [];
  let docTitle = "";
  let docSummary = "";
  let currentHeadingText = "";
  const children = ast.children;
  for (let i = 0; i < children.length; i++) {
    const node = children[i];
    if (node.type === "heading") {
      const h = node;
      const text = mdastToString(h).trim();
      const baseSlug = slugify(text);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      const slug = count === 0 ? baseSlug : `${baseSlug}-${count + 1}`;
      const line = h.position?.start?.line ?? 1;
      headings.push({ depth: h.depth, text, slug, line });
      if (h.depth === 1 && !docTitle) {
        docTitle = text;
      }
      currentHeadingText = text;
      const rawHeadingText = sliceRaw(file.content, h).replace(/^#{1,6}\s+/, "").trim();
      const lead = matchLeadingId(rawHeadingText, text, config.categories, true);
      if (lead) {
        const sec = extractSectionExcerpt(children, i, h.depth, file.content);
        const excerpt = sec.excerptMd ? `**${text}**

${sec.excerptMd}` : `**${text}**`;
        candidateDefs.push({
          rawId: lead.rawId,
          familyHint: lead.familyHint,
          customCategoryId: lead.customCategoryId,
          docPath: file.relPath,
          line,
          endLine: sec.endLine,
          kind: "heading",
          title: lead.restTitle || text,
          section: docTitle || void 0,
          excerptMd: excerpt,
          baseWeight: h.depth === 1 ? 75 : 85,
          nodeLine: line,
          nodeType: "heading",
          contextLabelHint: docTitle || file.relPath
        });
      } else {
        const paren = matchTrailingParenId(text, config.categories);
        if (paren) {
          const sec = extractSectionExcerpt(children, i, h.depth, file.content);
          const excerpt = sec.excerptMd ? `**${text}**

${sec.excerptMd}` : `**${text}**`;
          candidateDefs.push({
            rawId: paren.rawId,
            familyHint: paren.familyHint,
            customCategoryId: paren.customCategoryId,
            docPath: file.relPath,
            line,
            endLine: sec.endLine,
            kind: "heading",
            title: text,
            section: docTitle || void 0,
            excerptMd: excerpt,
            baseWeight: 65,
            nodeLine: line,
            nodeType: "heading",
            contextLabelHint: docTitle || file.relPath
          });
        }
      }
      continue;
    }
    if (node.type === "paragraph") {
      const p = node;
      const plain = mdastToString(p).trim();
      if (!docSummary && plain.length > 0) {
        docSummary = plain.length > 260 ? plain.slice(0, 259).trimEnd() + "\u2026" : plain;
      }
      const rawP = sliceRaw(file.content, p).trim();
      const lead = matchLeadingId(rawP, plain, config.categories, false);
      if (lead) {
        const line = p.position?.start?.line ?? 1;
        const endLine = p.position?.end?.line ?? line;
        candidateDefs.push({
          rawId: lead.rawId,
          familyHint: lead.familyHint,
          customCategoryId: lead.customCategoryId,
          docPath: file.relPath,
          line,
          endLine,
          kind: "list",
          title: lead.restTitle.slice(0, 120),
          section: currentHeadingText || void 0,
          excerptMd: rawP.length > 700 ? rawP.slice(0, 699).trimEnd() + "\u2026" : rawP,
          baseWeight: 48,
          nodeLine: line,
          nodeType: "paragraph",
          contextLabelHint: currentHeadingText || docTitle
        });
      }
      continue;
    }
    if (node.type === "table") {
      const table = node;
      if (table.children.length < 2) continue;
      const headerRow = table.children[0];
      const headers = headerRow.children.map((c) => mdastToString(c).trim());
      let lastCol0Group = "";
      for (let r = 1; r < table.children.length; r++) {
        const row = table.children[r];
        const rawCells = row.children.map((c) => sliceTableCell(file.content, c));
        const plainCells = row.children.map((c) => mdastToString(c).trim());
        const line = row.position?.start?.line ?? 1;
        const endLine = row.position?.end?.line ?? line;
        if (plainCells[0]) {
          lastCol0Group = plainCells[0];
        }
        const col0Commas = (plainCells[0] ?? "").split(",").length;
        if (col0Commas >= 4) {
          continue;
        }
        let matched = false;
        if (rawCells[0]) {
          const exact0 = matchExactToken(rawCells[0], config.categories);
          if (exact0) {
            const { title, excerptMd } = buildTableExcerpt(headers, rawCells, 0, "");
            candidateDefs.push({
              ...exact0,
              docPath: file.relPath,
              line,
              endLine,
              kind: "table",
              title,
              section: currentHeadingText || void 0,
              excerptMd,
              baseWeight: 100,
              nodeLine: line,
              nodeType: "tableRow",
              contextLabelHint: currentHeadingText || headers[0] || docTitle
            });
            matched = true;
          } else {
            const lead0 = matchLeadingId(rawCells[0], plainCells[0], config.categories, false);
            if (lead0) {
              const { title, excerptMd } = buildTableExcerpt(
                headers,
                rawCells,
                0,
                lead0.restTitle
              );
              candidateDefs.push({
                rawId: lead0.rawId,
                familyHint: lead0.familyHint,
                customCategoryId: lead0.customCategoryId,
                docPath: file.relPath,
                line,
                endLine,
                kind: "table",
                title,
                section: currentHeadingText || void 0,
                excerptMd,
                baseWeight: 95,
                nodeLine: line,
                nodeType: "tableRow",
                contextLabelHint: headers[0] || currentHeadingText || docTitle
              });
              matched = true;
            } else if (col0Commas === 2 || col0Commas === 3) {
              const parts = rawCells[0].split(",").map((s) => s.trim());
              const subMatches = parts.map((p) => matchExactToken(p, config.categories)).filter((x) => x !== null && x.familyHint === "bracket");
              if (subMatches.length >= 1) {
                const { title, excerptMd } = buildTableExcerpt(headers, rawCells, 0, "");
                for (const sm of subMatches) {
                  candidateDefs.push({
                    ...sm,
                    docPath: file.relPath,
                    line,
                    endLine,
                    kind: "table",
                    title,
                    section: currentHeadingText || void 0,
                    excerptMd,
                    baseWeight: 70,
                    // lower than single-ID rows so model.md wins primary
                    nodeLine: line,
                    nodeType: "tableRow",
                    contextLabelHint: currentHeadingText || headers[0] || docTitle
                  });
                }
                matched = true;
              }
            }
          }
        }
        if (!matched && rawCells.length >= 3 && rawCells[1]) {
          const exact1 = matchExactToken(rawCells[1], config.categories);
          if (exact1) {
            const { title, excerptMd } = buildTableExcerpt(
              headers,
              rawCells,
              1,
              "",
              lastCol0Group || void 0
            );
            candidateDefs.push({
              ...exact1,
              docPath: file.relPath,
              line,
              endLine,
              kind: "table",
              title,
              section: lastCol0Group || currentHeadingText || void 0,
              excerptMd,
              baseWeight: 100,
              nodeLine: line,
              nodeType: "tableRow",
              contextLabelHint: currentHeadingText || headers[1] || docTitle
            });
          }
        }
      }
      continue;
    }
    if (node.type === "list") {
      for (const item of node.children) {
        const firstChild = item.children[0];
        if (!firstChild || firstChild.type !== "paragraph") continue;
        const rawFirst = sliceRaw(file.content, firstChild).trim();
        const plainFirst = mdastToString(firstChild).trim();
        const lead = matchLeadingId(rawFirst, plainFirst, config.categories, false);
        if (lead) {
          const line = item.position?.start?.line ?? 1;
          const endLine = item.position?.end?.line ?? line;
          const rawItem = sliceRaw(file.content, item).trim();
          candidateDefs.push({
            rawId: lead.rawId,
            familyHint: lead.familyHint,
            customCategoryId: lead.customCategoryId,
            docPath: file.relPath,
            line,
            endLine,
            kind: "list",
            title: lead.restTitle.slice(0, 120),
            section: currentHeadingText || void 0,
            excerptMd: rawItem.length > 700 ? rawItem.slice(0, 699).trimEnd() + "\u2026" : rawItem,
            baseWeight: 50,
            nodeLine: line,
            nodeType: "listItem",
            contextLabelHint: currentHeadingText || docTitle
          });
        }
      }
    }
  }
  const lines = file.content.split("\n");
  const words = file.content.trim() ? file.content.trim().split(/\s+/).length : 0;
  return {
    file,
    ast,
    title: docTitle || file.relPath.split("/").pop()?.replace(/\.md$/i, "") || file.relPath,
    summary: docSummary,
    headings,
    candidateDefs,
    wordCount: words,
    lineCount: lines.length
  };
}

// src/core/autodetect.ts
import { visit, SKIP } from "unist-util-visit";
var DASHED_SCAN_RE = /\b([A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*)\b/g;
var BRACKET_INLINE_RE = /^\[([a-zA-Z][a-zA-Z0-9 _-]{1,40})\]$/;
var WIKI_SCAN_RE = /\[\[([^\[\]|#]+)(?:\|[^\[\]]+)?\]\]/g;
function inferFriendlyLabel(prefix, hints, fallbackSuffix) {
  const counts = /* @__PURE__ */ new Map();
  for (const h of hints) {
    const clean = h.replace(/[`*_#]/g, "").replace(/\([^)]*\)/g, "").trim();
    if (!clean || clean.length > 42 || clean.includes("/")) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (top && !/^(id|case|term|concept|review|blocking|notes?)$/i.test(top)) {
    return `${prefix}${fallbackSuffix} \xB7 ${top}`;
  }
  return `${prefix}${fallbackSuffix}`;
}
function walkSafeTextAndCode(doc, onText, onInlineCode) {
  visit(doc.ast, (node) => {
    if (node.type === "code" || node.type === "html" || node.type === "definition" || node.type === "link" || node.type === "linkReference" || node.type === "image" || node.type === "imageReference") {
      return SKIP;
    }
    if (node.type === "text") {
      onText(node.value);
    } else if (node.type === "inlineCode") {
      onInlineCode(node.value);
    }
    return void 0;
  });
}
function autodetectCategories(parsedDocs, config) {
  const active = [];
  let colorIdx = 0;
  for (const custom of config.categories) {
    const flags = (custom.flags ?? "").replace(/g/g, "");
    active.push({
      id: custom.id,
      label: custom.label,
      kind: "custom",
      scope: custom.scope ?? "global",
      color: custom.color ?? pickCategoryColor(colorIdx++),
      autodetected: false,
      textRegex: new RegExp(`(${custom.pattern})`, flags + "g"),
      inlineCodeRegex: new RegExp(`^(${custom.pattern})$`, flags),
      patternSource: custom.pattern,
      matchInCodeBlocks: custom.matchInCodeBlocks ?? false,
      parentSeparator: custom.parentSeparator ?? "."
    });
  }
  const dashedDefByPrefix = /* @__PURE__ */ new Map();
  const compactDefByPrefix = /* @__PURE__ */ new Map();
  const bracketDefs = [];
  const wikiDefs = [];
  for (const doc of parsedDocs) {
    for (const def of doc.candidateDefs) {
      if (config.excludeIds.has(def.rawId)) continue;
      if (def.familyHint === "dashed") {
        const prefix = def.rawId.split("-")[0];
        if (DEFAULT_NOISE_PREFIXES.has(prefix)) continue;
        const arr = dashedDefByPrefix.get(prefix) ?? [];
        arr.push(def);
        dashedDefByPrefix.set(prefix, arr);
      } else if (def.familyHint === "compact") {
        const prefix = def.rawId[0];
        const arr = compactDefByPrefix.get(prefix) ?? [];
        arr.push(def);
        compactDefByPrefix.set(prefix, arr);
      } else if (def.familyHint === "bracket") {
        bracketDefs.push(def);
      } else if (def.familyHint === "wiki") {
        wikiDefs.push(def);
      }
    }
  }
  const dashedMentions = /* @__PURE__ */ new Map();
  const bracketInlineCounts = /* @__PURE__ */ new Map();
  const wikiMentions = /* @__PURE__ */ new Set();
  for (const doc of parsedDocs) {
    const scanText = (val) => {
      for (const m of val.matchAll(DASHED_SCAN_RE)) {
        const id = m[1];
        if (config.excludeIds.has(id)) continue;
        const prefix = id.split("-")[0];
        if (DEFAULT_NOISE_PREFIXES.has(prefix)) continue;
        let rec = dashedMentions.get(prefix);
        if (!rec) {
          rec = { ids: /* @__PURE__ */ new Set(), docs: /* @__PURE__ */ new Set() };
          dashedMentions.set(prefix, rec);
        }
        rec.ids.add(id);
        rec.docs.add(doc.file.relPath);
      }
      for (const m of val.matchAll(WIKI_SCAN_RE)) {
        wikiMentions.add(`[[${m[1].trim()}]]`);
      }
    };
    const scanCode = (val) => {
      const trimmed = val.trim();
      if (BRACKET_INLINE_RE.test(trimmed)) {
        let rec = bracketInlineCounts.get(trimmed);
        if (!rec) {
          rec = { count: 0, docs: /* @__PURE__ */ new Set() };
          bracketInlineCounts.set(trimmed, rec);
        }
        rec.count++;
        rec.docs.add(doc.file.relPath);
      }
      if (/^[A-Z][A-Z0-9]{0,5}-\d+(?:\.\d+)*$/.test(trimmed)) {
        scanText(trimmed);
      }
    };
    walkSafeTextAndCode(doc, scanText, scanCode);
  }
  if (config.autodetect.bracketed) {
    const knownBrackets = /* @__PURE__ */ new Set();
    const strongBracketDefs = bracketDefs.filter((d) => d.kind === "table" || d.kind === "heading");
    for (const d of strongBracketDefs.length >= 2 ? strongBracketDefs : bracketDefs) {
      knownBrackets.add(d.rawId);
    }
    for (const [term, stats] of bracketInlineCounts) {
      if (stats.docs.size >= 3 && stats.count >= 4) {
        knownBrackets.add(term);
      }
    }
    if (knownBrackets.size >= 2) {
      const patternSource = "\\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\\]";
      const textRegex = new RegExp(`(\\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\\])(?!\\s*[(\\[\\:])`, "g");
      active.push({
        id: "bracket",
        label: "[concepts]",
        kind: "bracket",
        scope: "global",
        color: pickCategoryColor(colorIdx++, "bracket"),
        autodetected: true,
        textRegex,
        inlineCodeRegex: /^(\[[a-zA-Z][a-zA-Z0-9 _-]{1,40}\])$/,
        patternSource,
        matchInCodeBlocks: false,
        parentSeparator: ".",
        knownIds: knownBrackets
      });
    }
  }
  if (config.autodetect.dashed) {
    const candidatePrefixes = /* @__PURE__ */ new Set([
      ...dashedDefByPrefix.keys(),
      ...dashedMentions.keys()
    ]);
    const sortedPrefixes = [...candidatePrefixes].sort((a, b) => {
      const ca = (dashedDefByPrefix.get(a)?.length ?? 0) * 10 + (dashedMentions.get(a)?.ids.size ?? 0);
      const cb = (dashedDefByPrefix.get(b)?.length ?? 0) * 10 + (dashedMentions.get(b)?.ids.size ?? 0);
      return cb - ca || a.localeCompare(b);
    });
    for (const prefix of sortedPrefixes) {
      const defs = dashedDefByPrefix.get(prefix) ?? [];
      const mentions = dashedMentions.get(prefix);
      const hasDefs = defs.length >= 1;
      const hasCrossDocSpread = (mentions?.ids.size ?? 0) >= 3 && (mentions?.docs.size ?? 0) >= 3;
      if (!hasDefs && !hasCrossDocSpread) continue;
      const scope = classifyScope(defs, "dashed");
      if (scope === "local" && !config.autodetect.localIds) continue;
      const patternSource = `\\b${escapeRegex(prefix)}-\\d+(?:\\.\\d+)*\\b`;
      const nonDatedDefs = defs.filter((d) => !/\d{4}-\d{2}-\d{2}/.test(d.docPath));
      const hints = (nonDatedDefs.length > 0 ? nonDatedDefs : defs).map((d) => d.contextLabelHint).filter((x) => Boolean(x));
      active.push({
        id: `dashed-${prefix.toLowerCase()}`,
        label: scope === "local" ? `${prefix}-* (local)` : inferFriendlyLabel(prefix, hints, "-*"),
        kind: "dashed",
        scope,
        color: pickCategoryColor(colorIdx++),
        autodetected: true,
        textRegex: new RegExp(`(${patternSource})`, "g"),
        inlineCodeRegex: new RegExp(`^(${escapeRegex(prefix)}-\\d+(?:\\.\\d+)*)$`),
        patternSource,
        matchInCodeBlocks: false,
        parentSeparator: "."
      });
    }
  }
  if (config.autodetect.compact) {
    const sortedCompact = [...compactDefByPrefix.entries()].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
    );
    for (const [prefix, defs] of sortedCompact) {
      const strongDefs = defs.filter((d) => d.kind === "table" || d.kind === "heading");
      if (strongDefs.length === 0 && defs.length < 2) continue;
      const scope = classifyScope(defs, "compact");
      if (scope === "local" && !config.autodetect.localIds) continue;
      const uniqueIds = new Set(defs.map((d) => d.rawId));
      const uniqueDocs = new Set(defs.map((d) => d.docPath));
      if (scope === "global" && uniqueIds.size < 2 && uniqueDocs.size < 2) {
        if (strongDefs.length < 2) continue;
      }
      const patternSource = `\\b${escapeRegex(prefix)}\\d+(?:\\.\\d+)*\\b`;
      const nonDatedDefs = defs.filter((d) => !/\d{4}-\d{2}-\d{2}/.test(d.docPath));
      const hints = (nonDatedDefs.length > 0 ? nonDatedDefs : defs).map((d) => d.contextLabelHint).filter((x) => Boolean(x));
      active.push({
        id: `compact-${prefix.toLowerCase()}`,
        label: scope === "local" ? `${prefix}* (local)` : inferFriendlyLabel(prefix, hints, "*"),
        kind: "compact",
        scope,
        color: pickCategoryColor(colorIdx++),
        autodetected: true,
        textRegex: new RegExp(`(${patternSource})`, "g"),
        inlineCodeRegex: new RegExp(`^(${escapeRegex(prefix)}\\d+(?:\\.\\d+)*)$`),
        patternSource,
        matchInCodeBlocks: false,
        parentSeparator: "."
      });
    }
  }
  if (config.autodetect.wikilinks && (wikiDefs.length > 0 || wikiMentions.size >= 1)) {
    active.push({
      id: "wiki",
      label: "[[wiki links]]",
      kind: "wiki",
      scope: "global",
      color: pickCategoryColor(colorIdx++, "wiki"),
      autodetected: true,
      textRegex: /(\[\[[^\[\]|#]+(?:\|[^\[\]]+)?\]\])/g,
      patternSource: "\\[\\[[^\\[\\]|#]+(?:\\|[^\\[\\]]+)?\\]\\]",
      matchInCodeBlocks: false,
      parentSeparator: "."
    });
  }
  if (config.autodetect.docPaths && parsedDocs.length > 0) {
    const docPaths = /* @__PURE__ */ new Set();
    const basenameToPaths = /* @__PURE__ */ new Map();
    for (const doc of parsedDocs) {
      docPaths.add(doc.file.relPath);
      const base = doc.file.relPath.split("/").pop() ?? doc.file.relPath;
      const list = basenameToPaths.get(base) ?? [];
      list.push(doc.file.relPath);
      basenameToPaths.set(base, list);
    }
    const aliasMap = /* @__PURE__ */ new Map();
    const matchStrings = [];
    for (const p of docPaths) {
      aliasMap.set(p, p);
      matchStrings.push(p);
    }
    for (const [base, paths] of basenameToPaths) {
      if (paths.length === 1 && !aliasMap.has(base) && base.toLowerCase() !== "readme.md") {
        aliasMap.set(base, paths[0]);
        matchStrings.push(base);
      }
    }
    matchStrings.sort((a, b) => b.length - a.length);
    const alternation = matchStrings.map(escapeRegex).join("|");
    const textRegex = new RegExp(`(?<![A-Za-z0-9_./-])(${alternation})(?![A-Za-z0-9_./-])`, "g");
    const inlineCodeRegex = new RegExp(`^(${alternation})$`);
    active.push({
      id: "docs",
      label: "Documents",
      kind: "doc",
      scope: "global",
      color: pickCategoryColor(colorIdx++, "doc"),
      autodetected: true,
      textRegex,
      inlineCodeRegex,
      patternSource: "<indexed *.md paths>",
      matchInCodeBlocks: false,
      parentSeparator: "/",
      knownIds: docPaths,
      aliasMap
    });
  }
  return {
    categories: active,
    resolveCategoryForId(rawId) {
      for (const cat of active) {
        if (cat.kind === "doc") {
          if (cat.aliasMap?.has(rawId)) return cat;
          continue;
        }
        if (cat.knownIds) {
          if (cat.knownIds.has(rawId)) return cat;
          continue;
        }
        if (cat.inlineCodeRegex && cat.inlineCodeRegex.test(rawId)) {
          return cat;
        }
        cat.textRegex.lastIndex = 0;
        const m = cat.textRegex.exec(rawId);
        if (m && m[0] === rawId) return cat;
      }
      return void 0;
    }
  };
}
function classifyScope(defs, kind) {
  if (defs.length === 0) return "global";
  const canonicalNonDated = defs.filter(
    (d) => !/\d{4}-\d{2}-\d{2}/.test(d.docPath) && (d.kind === "table" || d.kind === "heading")
  );
  if (canonicalNonDated.length >= 2) {
    const canonicalById = /* @__PURE__ */ new Map();
    for (const d of canonicalNonDated) {
      const s = canonicalById.get(d.rawId) ?? /* @__PURE__ */ new Set();
      s.add(d.docPath);
      canonicalById.set(d.rawId, s);
    }
    let colliding3Plus = 0;
    for (const s of canonicalById.values()) {
      if (s.size >= 3) colliding3Plus++;
    }
    if (colliding3Plus / canonicalById.size < 0.25) {
      return "global";
    }
  }
  const idToDocs = /* @__PURE__ */ new Map();
  const allDocs = /* @__PURE__ */ new Set();
  let datedFilesCount = 0;
  for (const d of defs) {
    allDocs.add(d.docPath);
    let set = idToDocs.get(d.rawId);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      idToDocs.set(d.rawId, set);
    }
    set.add(d.docPath);
  }
  for (const docPath of allDocs) {
    if (/\d{4}-\d{2}-\d{2}/.test(docPath)) datedFilesCount++;
  }
  let multiDocIds = 0;
  let maxDocsForOneId = 0;
  for (const docs of idToDocs.values()) {
    if (docs.size >= 2) multiDocIds++;
    if (docs.size > maxDocsForOneId) maxDocsForOneId = docs.size;
  }
  const mostlyDated = allDocs.size > 0 && datedFilesCount / allDocs.size >= 0.7;
  if (kind === "compact" && canonicalNonDated.length === 0 && mostlyDated) {
    return "local";
  }
  if (maxDocsForOneId >= 3 && (mostlyDated || multiDocIds / idToDocs.size >= 0.35)) {
    return "local";
  }
  if (kind === "dashed" && canonicalNonDated.length === 0 && mostlyDated && multiDocIds >= 2) {
    return "local";
  }
  return "global";
}

// src/core/references.ts
function matchTokensInText(text, docPath, ctx) {
  if (!text) return [];
  const rawMatches = [];
  const localCatsForDoc = ctx.localCategoriesByDoc?.get(docPath);
  for (let p = 0; p < ctx.categories.length; p++) {
    const cat = ctx.categories[p];
    if (cat.scope === "local" && ctx.localCategoriesByDoc && !localCatsForDoc?.has(cat.id)) {
      continue;
    }
    if (cat.kind === "bracket" && !text.includes("[")) continue;
    if (cat.kind === "wiki" && !text.includes("[[")) continue;
    if (cat.kind === "doc" && !text.includes(".md")) continue;
    const re = cat.textRegex;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const rawText = m[1] ?? m[0];
      const start = m.index + (m[0].indexOf(rawText) >= 0 ? m[0].indexOf(rawText) : 0);
      const end = start + rawText.length;
      const resolved = resolveMatch(rawText, cat, docPath, ctx);
      if (!resolved) continue;
      rawMatches.push({
        start,
        end,
        rawText,
        entityKey: resolved.entityKey,
        displayId: resolved.displayId,
        category: cat,
        priority: p
      });
    }
  }
  if (rawMatches.length <= 1) {
    return rawMatches.map(({ priority: _p, ...rest }) => rest);
  }
  rawMatches.sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.priority - b.priority
  );
  const selected = [];
  let lastEnd = -1;
  for (const item of rawMatches) {
    if (item.start < lastEnd) continue;
    selected.push({
      start: item.start,
      end: item.end,
      rawText: item.rawText,
      entityKey: item.entityKey,
      displayId: item.displayId,
      category: item.category
    });
    lastEnd = item.end;
  }
  return selected;
}
function matchInlineCodeToken(codeValue, docPath, ctx) {
  const trimmed = codeValue.trim();
  if (!trimmed || trimmed.length > 160) return null;
  for (const cat of ctx.categories) {
    if (!cat.inlineCodeRegex) continue;
    const m = cat.inlineCodeRegex.exec(trimmed);
    if (!m) continue;
    const rawText = m[1] ?? m[0];
    const resolved = resolveMatch(rawText, cat, docPath, ctx);
    if (resolved) {
      return {
        entityKey: resolved.entityKey,
        displayId: resolved.displayId,
        category: cat,
        rawText: trimmed
      };
    }
  }
  return null;
}
function resolveMatch(rawText, cat, docPath, ctx) {
  if (ctx.config.excludeIds.has(rawText)) return null;
  if (cat.kind === "doc") {
    const canonical = cat.aliasMap?.get(rawText);
    if (!canonical) return null;
    return { entityKey: canonical, displayId: canonical };
  }
  if (cat.kind === "wiki") {
    const inner = rawText.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
    const key = `[[${inner}]]`;
    return { entityKey: key, displayId: inner };
  }
  if (cat.knownIds && !cat.knownIds.has(rawText)) {
    return null;
  }
  if (cat.scope === "local") {
    const localKey = `${docPath}::${rawText}`;
    if (!ctx.definedLocalKeys.has(localKey)) {
      return null;
    }
    return { entityKey: localKey, displayId: rawText };
  }
  return { entityKey: rawText, displayId: rawText };
}

// src/core/renderer.ts
import path3 from "node:path";
import { unified as unified2 } from "unified";
import remarkParse2 from "remark-parse";
import remarkGfm2 from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { visit as visit2, SKIP as SKIP2 } from "unist-util-visit";
import { toString as mdastToString2 } from "mdast-util-to-string";
function resolveRelativeDocLink(href, currentDocPath, indexedDocs) {
  if (!href || /^(?:https?:|mailto:|tel:|file:|#)/i.test(href)) return null;
  const [rawTarget, hash] = href.split("#");
  if (!rawTarget) return null;
  const dir = path3.posix.dirname(currentDocPath);
  const joined = normalizePosixPath(
    dir === "." ? rawTarget : path3.posix.normalize(path3.posix.join(dir, rawTarget))
  );
  if (indexedDocs.has(joined)) {
    return { docPath: joined, hash };
  }
  const direct = normalizePosixPath(rawTarget);
  if (indexedDocs.has(direct)) {
    return { docPath: direct, hash };
  }
  return null;
}
function makeRefChipNode(displayText, entityKey, categoryId, color, isCode, isDangling, categoryKind) {
  const classes = ["refdoc-ref", `refdoc-kind-${categoryKind}`];
  if (isCode) classes.push("refdoc-ref-code");
  if (isDangling) classes.push("refdoc-ref-dangling");
  return {
    type: "refdocToken",
    data: {
      hName: "span",
      hProperties: {
        className: classes,
        "data-ref-key": entityKey,
        "data-ref-cat": categoryId,
        style: `--ref-color: ${color}`,
        tabIndex: 0,
        role: "button"
      },
      hChildren: [{ type: "text", value: displayText }]
    }
  };
}
function createRemarkRefdocPlugin(getOpts) {
  return function remarkRefdoc() {
    return (tree) => {
      const opts = getOpts();
      let headingIdx = 0;
      visit2(tree, (node) => {
        const line = node.position?.start?.line;
        if (node.type === "heading") {
          const h = node;
          const headingItem = opts.headings?.[headingIdx++];
          const anchorKey = line ? `heading:${line}` : "";
          const defAnchor = anchorKey ? opts.defAnchors?.get(anchorKey) : void 0;
          const id = defAnchor?.anchorId ?? headingItem?.slug;
          if (id) {
            const data = h.data ?? (h.data = {});
            const hProps = data.hProperties ?? (data.hProperties = {});
            hProps.id = id;
            if (defAnchor) {
              hProps["data-refdef"] = defAnchor.entityKey;
            }
          }
          return void 0;
        }
        if (line && (node.type === "tableRow" || node.type === "listItem" || node.type === "paragraph")) {
          const defAnchor = opts.defAnchors?.get(`${node.type}:${line}`);
          if (defAnchor) {
            const n = node;
            const data = n.data ?? (n.data = {});
            const hProps = data.hProperties ?? (data.hProperties = {});
            hProps.id = defAnchor.anchorId;
            hProps["data-refdef"] = defAnchor.entityKey;
          }
        }
        if (node.type === "link") {
          const link = node;
          const rel = resolveRelativeDocLink(link.url, opts.docPath, opts.indexedDocs);
          const data = link.data ?? (link.data = {});
          const hProps = data.hProperties ?? (data.hProperties = {});
          if (rel) {
            hProps["data-doc-link"] = rel.docPath;
            if (rel.hash) hProps["data-doc-hash"] = rel.hash;
            hProps.className = ["refdoc-doc-link"];
            link.url = rel.hash ? `#doc=${encodeURIComponent(rel.docPath)}&anchor=${encodeURIComponent(rel.hash)}` : `#doc=${encodeURIComponent(rel.docPath)}`;
          } else if (/^https?:\/\//i.test(link.url)) {
            hProps.target = "_blank";
            hProps.rel = "noopener noreferrer";
          }
          return SKIP2;
        }
        return void 0;
      });
      visit2(tree, (node, index, parent) => {
        if (node.type === "code" || node.type === "html" || node.type === "definition" || node.type === "link" || node.type === "linkReference" || node.type === "image" || node.type === "imageReference") {
          return SKIP2;
        }
        if (!parent || typeof index !== "number") return void 0;
        const parentChildren = parent.children;
        if (node.type === "inlineCode") {
          const ic = node;
          const matched = matchInlineCodeToken(ic.value, opts.docPath, opts.ctx);
          if (!matched) return void 0;
          const isDangling = opts.danglingKeys?.has(matched.entityKey) ?? false;
          const chip = makeRefChipNode(
            ic.value,
            matched.entityKey,
            matched.category.id,
            matched.category.color,
            true,
            isDangling,
            matched.category.kind
          );
          parentChildren.splice(index, 1, chip);
          return [SKIP2, index + 1];
        }
        if (node.type === "text") {
          const txt = node;
          const matches = matchTokensInText(txt.value, opts.docPath, opts.ctx);
          if (matches.length === 0) return void 0;
          const replacement = [];
          let cursor = 0;
          for (const m of matches) {
            if (m.start > cursor) {
              replacement.push({ type: "text", value: txt.value.slice(cursor, m.start) });
            }
            const isDangling = opts.danglingKeys?.has(m.entityKey) ?? false;
            const display = m.category.kind === "wiki" ? m.displayId : m.rawText;
            replacement.push(
              makeRefChipNode(
                display,
                m.entityKey,
                m.category.id,
                m.category.color,
                false,
                isDangling,
                m.category.kind
              )
            );
            cursor = m.end;
          }
          if (cursor < txt.value.length) {
            replacement.push({ type: "text", value: txt.value.slice(cursor) });
          }
          parentChildren.splice(index, 1, ...replacement);
          return [SKIP2, index + replacement.length];
        }
        return void 0;
      });
    };
  };
}
var activeRenderOpts = null;
var sharedProcessor = unified2().use(remarkParse2).use(remarkGfm2).use(createRemarkRefdocPlugin(() => activeRenderOpts)).use(remarkRehype, { allowDangerousHtml: false }).use(rehypeStringify);
var sharedCompiler = unified2().use(createRemarkRefdocPlugin(() => activeRenderOpts)).use(remarkRehype, { allowDangerousHtml: false }).use(rehypeStringify);
function renderAstToHtml(ast, opts) {
  activeRenderOpts = opts;
  try {
    const transformed = sharedCompiler.runSync(ast);
    return String(sharedCompiler.stringify(transformed));
  } finally {
    activeRenderOpts = null;
  }
}
function renderMarkdownToHtml(markdown, opts) {
  activeRenderOpts = opts;
  try {
    return String(sharedProcessor.processSync(markdown));
  } finally {
    activeRenderOpts = null;
  }
}

// src/core/answers.ts
import fs3 from "node:fs";
import path4 from "node:path";
var MD_EXT_RE = /\.(md|mdx|markdown)$/i;
var ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
var VALID_TYPES = /* @__PURE__ */ new Set(["yesno", "choice", "multi"]);
var VALID_STATUSES = /* @__PURE__ */ new Set(["open", "draft", "answered", "consumed"]);
var RevisionConflictError = class extends Error {
  code = "CONFLICT";
  expectedRevision;
  actualRevision;
  latest;
  constructor(expectedRevision, latest) {
    super(`Revision conflict: expected ${expectedRevision}, found ${latest.revision}`);
    this.name = "RevisionConflictError";
    this.expectedRevision = expectedRevision;
    this.actualRevision = latest.revision;
    this.latest = latest;
  }
};
var AnswerValidationError = class extends Error {
  code;
  details;
  constructor(message, code = "INVALID_ANSWER", details) {
    super(message);
    this.name = "AnswerValidationError";
    this.code = code;
    this.details = details;
  }
};
function sidecarPathForDoc(absDocPath) {
  if (MD_EXT_RE.test(absDocPath)) {
    return absDocPath.replace(MD_EXT_RE, ".answers.json");
  }
  return `${absDocPath}.answers.json`;
}
function matchesWritablePrefix(candidateRel, writablePaths) {
  const cleanRel = normalizePosixPath(candidateRel).replace(/^\.\//, "");
  if (!cleanRel || cleanRel.startsWith("..")) return false;
  for (const rawPrefix of writablePaths) {
    const prefix = normalizePosixPath(rawPrefix).replace(/^\.\//, "").replace(/\/+$/, "");
    if (!prefix || prefix === ".") return true;
    if (cleanRel === prefix || cleanRel.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}
function isPathWritable(relPath, writablePaths, absDocPath, configDir) {
  if (!writablePaths || writablePaths.length === 0) return false;
  if (matchesWritablePrefix(relPath, writablePaths)) return true;
  if (absDocPath && configDir) {
    const relFromConfig = path4.relative(configDir, absDocPath);
    if (relFromConfig && !path4.isAbsolute(relFromConfig) && !relFromConfig.startsWith("..")) {
      return matchesWritablePrefix(relFromConfig, writablePaths);
    }
  }
  return false;
}
function normalizeOption(raw) {
  if (typeof raw === "string" && raw.trim()) {
    const v = raw.trim();
    return { value: v, label: v };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw;
  const value = typeof obj.value === "string" ? obj.value.trim() : String(obj.value ?? "").trim();
  if (!value) return null;
  const label = typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : value;
  const detail = typeof obj.detail === "string" && obj.detail.trim() ? obj.detail.trim() : void 0;
  const recommended = Boolean(obj.recommended);
  return {
    value,
    label,
    ...detail ? { detail } : {},
    ...recommended ? { recommended: true } : {}
  };
}
function normalizeQuestion(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const prompt = typeof obj.prompt === "string" ? obj.prompt.trim() : "";
  const rawType = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "yesno";
  if (!ID_RE.test(id) || !prompt || !VALID_TYPES.has(rawType)) {
    return null;
  }
  const type = rawType;
  const required = obj.required === void 0 ? true : Boolean(obj.required);
  const context = typeof obj.context === "string" && obj.context.trim() ? obj.context.trim() : void 0;
  const anchor = typeof obj.anchor === "string" && obj.anchor.trim() ? obj.anchor.trim() : void 0;
  let options;
  if (type === "yesno" && (!Array.isArray(obj.options) || obj.options.length === 0)) {
    options = [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No" }
    ];
  } else if (Array.isArray(obj.options)) {
    const parsedOpts = [];
    const seen = /* @__PURE__ */ new Set();
    for (const o of obj.options) {
      const norm = normalizeOption(o);
      if (!norm || seen.has(norm.value)) return null;
      seen.add(norm.value);
      parsedOpts.push(norm);
    }
    if (parsedOpts.length === 0) return null;
    options = parsedOpts;
  } else {
    return null;
  }
  const optValues = new Set(options.map((o) => o.value));
  if (type === "yesno" && !(optValues.size === 2 && optValues.has("yes") && optValues.has("no"))) {
    return null;
  }
  let defaultVal;
  if (obj.default !== void 0 && obj.default !== null) {
    if (type === "multi") {
      const arr = Array.isArray(obj.default) ? obj.default.map(String) : [String(obj.default)];
      if (arr.every((v) => optValues.has(v))) {
        defaultVal = [...new Set(arr)];
      }
    } else {
      let v = type === "yesno" ? String(obj.default).trim().toLowerCase() : String(obj.default).trim();
      if (type === "yesno") {
        if (v === "true" || v === "y" || v === "1") v = "yes";
        else if (v === "false" || v === "n" || v === "0") v = "no";
      }
      if (optValues.has(v)) {
        defaultVal = v;
      }
    }
  } else {
    const recs = options.filter((o) => o.recommended).map((o) => o.value);
    if (recs.length > 0) {
      defaultVal = type === "multi" ? recs : recs[0];
    }
  }
  options = options.map((o) => {
    const isRec = Boolean(o.recommended) || (type === "multi" ? Array.isArray(defaultVal) && defaultVal.includes(o.value) : defaultVal === o.value);
    return isRec ? { ...o, recommended: true } : o;
  });
  return {
    id,
    prompt,
    type,
    required,
    options,
    ...context ? { context } : {},
    ...anchor ? { anchor } : {},
    ...defaultVal !== void 0 ? { default: defaultVal } : {}
  };
}
function loadAnswersSidecar(absDocPath) {
  const scPath = sidecarPathForDoc(absDocPath);
  if (!fs3.existsSync(scPath)) return null;
  try {
    const stat = fs3.statSync(scPath);
    if (!stat.isFile()) return null;
    const raw = JSON.parse(fs3.readFileSync(scPath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.version !== 1 || !Array.isArray(raw.questions)) return null;
    const questions = [];
    const seenIds = /* @__PURE__ */ new Set();
    for (const q of raw.questions) {
      const norm = normalizeQuestion(q);
      if (!norm || seenIds.has(norm.id)) return null;
      seenIds.add(norm.id);
      questions.push(norm);
    }
    if (questions.length === 0) return null;
    const status = typeof raw.status === "string" && VALID_STATUSES.has(raw.status) ? raw.status : "open";
    const answers = {};
    if (raw.answers && typeof raw.answers === "object" && !Array.isArray(raw.answers)) {
      for (const [k, v] of Object.entries(raw.answers)) {
        if (!seenIds.has(k) || !v || typeof v !== "object" || Array.isArray(v)) continue;
        const a = v;
        const value = typeof a.value === "string" || Array.isArray(a.value) ? a.value : null;
        answers[k] = {
          value,
          note: typeof a.note === "string" ? a.note : "",
          ...typeof a.answeredAt === "string" ? { answeredAt: a.answeredAt } : {}
        };
      }
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    return {
      version: 1,
      doc: typeof raw.doc === "string" && raw.doc ? raw.doc : path4.basename(absDocPath),
      title: typeof raw.title === "string" && raw.title ? raw.title : path4.basename(absDocPath),
      status,
      revision: typeof raw.revision === "number" && Number.isFinite(raw.revision) ? raw.revision : 1,
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
      submittedAt: typeof raw.submittedAt === "string" ? raw.submittedAt : null,
      consumedAt: typeof raw.consumedAt === "string" ? raw.consumedAt : null,
      consumedBy: typeof raw.consumedBy === "string" ? raw.consumedBy : null,
      summaryNote: typeof raw.summaryNote === "string" ? raw.summaryNote : "",
      questions,
      answers
    };
  } catch (err) {
    console.warn(
      `[refdoc] Warning: ignoring malformed answers sidecar ${scPath}:`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}
function isAnsweredValue(q, val) {
  if (q.type === "multi") {
    return Array.isArray(val) && val.length > 0;
  }
  return typeof val === "string" && val.trim().length > 0;
}
function computeAnswersSummary(sidecar) {
  const reqQuestions = sidecar.questions.filter((q) => q.required !== false);
  let answeredCount = 0;
  let requiredAnsweredCount = 0;
  for (const q of sidecar.questions) {
    const a = sidecar.answers[q.id];
    if (a && isAnsweredValue(q, a.value)) {
      answeredCount++;
      if (q.required !== false) requiredAnsweredCount++;
    }
  }
  return {
    status: sidecar.status,
    revision: sidecar.revision,
    totalCount: sidecar.questions.length,
    requiredCount: reqQuestions.length,
    answeredCount,
    requiredAnsweredCount,
    submittedAt: sidecar.submittedAt,
    consumedAt: sidecar.consumedAt,
    consumedBy: sidecar.consumedBy
  };
}
function stripOuterParagraph(html) {
  const trimmed = html.trim();
  const match = /^<p>([\s\S]*)<\/p>$/i.exec(trimmed);
  if (match && !match[1].includes("</p>")) {
    return match[1];
  }
  return trimmed;
}
function renderDocAnswers(sidecar, writable, renderOpts) {
  const renderedQuestions = sidecar.questions.map((q) => ({
    ...q,
    promptHtml: stripOuterParagraph(renderMarkdownToHtml(q.prompt, renderOpts)),
    contextHtml: q.context ? renderMarkdownToHtml(q.context, renderOpts) : void 0,
    options: q.options.map((o) => ({
      ...o,
      labelHtml: stripOuterParagraph(renderMarkdownToHtml(o.label, renderOpts)),
      detailHtml: o.detail ? stripOuterParagraph(renderMarkdownToHtml(o.detail, renderOpts)) : void 0
    }))
  }));
  return {
    sidecar,
    renderedQuestions,
    summary: computeAnswersSummary(sidecar),
    writable
  };
}
function validateAnswerValue(q, rawVal) {
  if (rawVal === null || rawVal === void 0) return null;
  const optValues = new Set(q.options.map((o) => o.value));
  if (q.type === "yesno") {
    if (typeof rawVal !== "string") {
      throw new AnswerValidationError(`Question "${q.id}" expects "yes" or "no".`);
    }
    const v = rawVal.trim().toLowerCase();
    if (!v) return null;
    if (v !== "yes" && v !== "no") {
      throw new AnswerValidationError(`Question "${q.id}" expects "yes" or "no", got "${rawVal}".`);
    }
    return v;
  }
  if (q.type === "choice") {
    if (typeof rawVal !== "string") {
      throw new AnswerValidationError(`Question "${q.id}" expects a string option value.`);
    }
    const v = rawVal.trim();
    if (!v) return null;
    if (!optValues.has(v)) {
      throw new AnswerValidationError(
        `Invalid option "${v}" for question "${q.id}". Expected one of: ${[...optValues].join(", ")}.`
      );
    }
    return v;
  }
  if (!Array.isArray(rawVal)) {
    throw new AnswerValidationError(`Question "${q.id}" expects an array of option values.`);
  }
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of rawVal) {
    if (typeof item !== "string") {
      throw new AnswerValidationError(`Question "${q.id}" options must be strings.`);
    }
    const v = item.trim();
    if (!v) continue;
    if (!optValues.has(v)) {
      throw new AnswerValidationError(
        `Invalid option "${v}" for question "${q.id}". Expected subset of: ${[...optValues].join(", ")}.`
      );
    }
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}
function applyAnswerUpdate(sidecar, req) {
  if (typeof req.expectedRevision === "number" && req.expectedRevision !== sidecar.revision) {
    throw new RevisionConflictError(req.expectedRevision, sidecar);
  }
  if (req.action !== "draft" && req.action !== "submit") {
    throw new AnswerValidationError(`Unsupported action "${String(req.action)}".`, "BAD_ACTION");
  }
  const qById = new Map(sidecar.questions.map((q) => [q.id, q]));
  const incomingAnswers = req.answers ?? {};
  for (const key of Object.keys(incomingAnswers)) {
    if (!qById.has(key)) {
      throw new AnswerValidationError(`Unknown question id "${key}".`, "UNKNOWN_QUESTION");
    }
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const nextAnswers = {};
  for (const q of sidecar.questions) {
    const prev = sidecar.answers[q.id];
    const hasIncoming = Object.prototype.hasOwnProperty.call(incomingAnswers, q.id);
    const inc = hasIncoming ? incomingAnswers[q.id] : void 0;
    const val = hasIncoming ? validateAnswerValue(q, inc?.value) : prev ? prev.value : null;
    const note = hasIncoming ? typeof inc?.note === "string" ? inc.note : "" : prev?.note ?? "";
    const hasVal = isAnsweredValue(q, val);
    if (hasVal || note.trim().length > 0) {
      const sameVal = prev !== void 0 && JSON.stringify(prev.value) === JSON.stringify(val);
      nextAnswers[q.id] = {
        value: val,
        note,
        ...hasVal ? { answeredAt: sameVal && prev?.answeredAt ? prev.answeredAt : now } : {}
      };
    }
  }
  const missingRequired = sidecar.questions.filter((q) => q.required !== false && !isAnsweredValue(q, nextAnswers[q.id]?.value)).map((q) => q.id);
  if (req.action === "submit" && missingRequired.length > 0) {
    throw new AnswerValidationError(
      `Cannot submit; unanswered required question(s): ${missingRequired.join(", ")}.`,
      "INCOMPLETE",
      { missing: missingRequired }
    );
  }
  const nextSummaryNote = typeof req.summaryNote === "string" ? req.summaryNote : sidecar.summaryNote;
  const hasAnyContent = Object.keys(nextAnswers).length > 0 || nextSummaryNote.trim().length > 0;
  const nextStatus = req.action === "submit" ? "answered" : hasAnyContent ? "draft" : "open";
  return {
    ...sidecar,
    status: nextStatus,
    revision: sidecar.revision + 1,
    updatedAt: now,
    submittedAt: nextStatus === "answered" ? now : null,
    consumedAt: null,
    consumedBy: null,
    summaryNote: nextSummaryNote,
    answers: nextAnswers
  };
}
function writeAnswersSidecarAtomic(absSidecarPath, sidecar) {
  const dir = path4.dirname(absSidecarPath);
  fs3.mkdirSync(dir, { recursive: true });
  const tmpPath = `${absSidecarPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  fs3.writeFileSync(tmpPath, JSON.stringify(sidecar, null, 2) + "\n", "utf8");
  fs3.renameSync(tmpPath, absSidecarPath);
}

// src/core/indexer.ts
function computeAuthorityScore(cand, config, sameCatTableDefsInDoc = 0) {
  let score = cand.baseWeight;
  for (let i = 0; i < config.authorityPaths.length; i++) {
    const prefix = config.authorityPaths[i].replace(/^\.\//, "");
    if (cand.docPath === prefix || cand.docPath.startsWith(prefix)) {
      score += (config.authorityPaths.length - i) * 35;
      break;
    }
  }
  if (cand.kind === "table" && sameCatTableDefsInDoc > 1) {
    score += Math.min(24, Math.floor(Math.log2(sameCatTableDefsInDoc + 1) * 5));
  }
  if (/\d{4}-\d{2}-\d{2}/.test(cand.docPath)) {
    score -= 25;
  }
  const depth = cand.docPath.split("/").length - 1;
  score -= depth * 3;
  return score;
}
function findEnclosingHeading(doc, line) {
  let latest;
  for (const h of doc.headings) {
    if (h.line <= line) latest = h.text;
    else break;
  }
  return latest;
}
function extractOutgoingKeysFromAst(ast, docPath, selfEntityKey, ctx) {
  const found = /* @__PURE__ */ new Set();
  visit3(ast, (node) => {
    if (node.type === "code" || node.type === "html" || node.type === "definition" || node.type === "link" || node.type === "linkReference" || node.type === "image" || node.type === "imageReference") {
      return SKIP3;
    }
    if (node.type === "text") {
      for (const m of matchTokensInText(node.value, docPath, ctx)) {
        if (m.entityKey !== selfEntityKey) found.add(m.entityKey);
      }
    } else if (node.type === "inlineCode") {
      const m = matchInlineCodeToken(node.value, docPath, ctx);
      if (m && m.entityKey !== selfEntityKey) found.add(m.entityKey);
    }
    return void 0;
  });
  return [...found].sort(naturalCompare);
}
function buildIndex(config) {
  const startedAt = performance.now();
  const files = scanMarkdownFiles(config.roots, config.ignore);
  const indexedDocSet = new Set(files.map((f) => f.relPath));
  const parsedDocs = files.map((file) => parseDocument(file, config));
  const parsedByPath = new Map(parsedDocs.map((d) => [d.file.relPath, d]));
  const { categories: activeCategories } = autodetectCategories(parsedDocs, config);
  const categoryById = new Map(activeCategories.map((c) => [c.id, c]));
  function matchCandidateCategory(cand) {
    if (cand.customCategoryId) {
      return categoryById.get(cand.customCategoryId);
    }
    for (const cat of activeCategories) {
      if (cat.kind === "doc") continue;
      if (cat.kind === "bracket" && cand.familyHint === "bracket") {
        if (!cat.knownIds || cat.knownIds.has(cand.rawId)) return cat;
      } else if (cat.kind === "wiki" && cand.familyHint === "wiki") {
        return cat;
      } else if (cat.kind === "dashed" && cand.familyHint === "dashed") {
        if (cat.inlineCodeRegex?.test(cand.rawId)) return cat;
      } else if (cat.kind === "compact" && cand.familyHint === "compact") {
        if (cat.inlineCodeRegex?.test(cand.rawId)) return cat;
      } else if (cat.kind === "custom") {
        if (cat.inlineCodeRegex?.test(cand.rawId)) return cat;
      }
    }
    return void 0;
  }
  const entities = /* @__PURE__ */ new Map();
  const definedLocalKeys = /* @__PURE__ */ new Set();
  const localCategoriesByDoc = /* @__PURE__ */ new Map();
  const docDefAnchors = /* @__PURE__ */ new Map();
  function ensureEntity(key, displayId, cat, localDocPath) {
    let ent = entities.get(key);
    if (!ent) {
      ent = {
        key,
        displayId,
        categoryId: cat.id,
        scope: cat.scope,
        localDocPath,
        childKeys: [],
        definitions: [],
        references: [],
        outgoingKeys: [],
        incomingKeys: [],
        isDangling: false,
        isOrphan: false,
        isMultiDefined: false
      };
      entities.set(key, ent);
    }
    return ent;
  }
  const docCategory = categoryById.get("docs");
  if (docCategory) {
    for (const doc of parsedDocs) {
      const ent = ensureEntity(doc.file.relPath, doc.file.relPath, docCategory);
      ent.definitions.push({
        entityKey: doc.file.relPath,
        displayId: doc.file.relPath,
        docPath: doc.file.relPath,
        line: 1,
        endLine: 1,
        kind: "doc",
        title: doc.title,
        excerptMd: doc.summary ? `**${doc.title}**

${doc.summary}` : `**${doc.title}**`,
        excerptHtml: "",
        anchorId: "top",
        score: 100,
        outgoingKeys: []
      });
    }
  }
  const docCatTableCounts = /* @__PURE__ */ new Map();
  for (const doc of parsedDocs) {
    for (const cand of doc.candidateDefs) {
      if (cand.kind !== "table" || config.excludeIds.has(cand.rawId)) continue;
      const cat = matchCandidateCategory(cand);
      if (!cat) continue;
      const k = `${doc.file.relPath}::${cat.id}`;
      docCatTableCounts.set(k, (docCatTableCounts.get(k) ?? 0) + 1);
    }
  }
  const defAnchorCounters = /* @__PURE__ */ new Map();
  for (const doc of parsedDocs) {
    const anchorsForDoc = /* @__PURE__ */ new Map();
    docDefAnchors.set(doc.file.relPath, anchorsForDoc);
    for (const cand of doc.candidateDefs) {
      if (config.excludeIds.has(cand.rawId)) continue;
      const cat = matchCandidateCategory(cand);
      if (!cat) continue;
      const entityKey = cat.scope === "local" ? `${doc.file.relPath}::${cand.rawId}` : cand.rawId;
      const displayId = cat.kind === "wiki" ? cand.rawId.replace(/^\[\[|\]\]$/g, "") : cand.rawId;
      if (cat.scope === "local") {
        definedLocalKeys.add(entityKey);
        let catSet = localCategoriesByDoc.get(doc.file.relPath);
        if (!catSet) {
          catSet = /* @__PURE__ */ new Set();
          localCategoriesByDoc.set(doc.file.relPath, catSet);
        }
        catSet.add(cat.id);
      }
      const ent = ensureEntity(
        entityKey,
        displayId,
        cat,
        cat.scope === "local" ? doc.file.relPath : void 0
      );
      const countIdx = defAnchorCounters.get(entityKey) ?? 0;
      defAnchorCounters.set(entityKey, countIdx + 1);
      const anchorId = anchorIdForDef(entityKey, countIdx);
      const nodeAnchorKey = `${cand.nodeType}:${cand.nodeLine}`;
      if (!anchorsForDoc.has(nodeAnchorKey)) {
        anchorsForDoc.set(nodeAnchorKey, { anchorId, entityKey });
      }
      const sameCatTableCount = docCatTableCounts.get(`${doc.file.relPath}::${cat.id}`) ?? 0;
      ent.definitions.push({
        entityKey,
        displayId,
        docPath: cand.docPath,
        line: cand.line,
        endLine: cand.endLine,
        kind: cand.kind,
        title: cand.title,
        section: cand.section,
        excerptMd: cand.excerptMd,
        excerptHtml: "",
        anchorId,
        score: computeAuthorityScore(cand, config, sameCatTableCount),
        outgoingKeys: []
      });
    }
  }
  for (const ent of entities.values()) {
    ent.definitions.sort(
      (a, b) => b.score - a.score || naturalCompare(a.docPath, b.docPath) || a.line - b.line
    );
  }
  const matcherCtx = {
    categories: activeCategories,
    config,
    definedLocalKeys,
    localCategoriesByDoc
  };
  const docRefsMap = /* @__PURE__ */ new Map();
  for (const doc of parsedDocs) {
    const lines = doc.file.content.split("\n");
    const refSummaryMap = /* @__PURE__ */ new Map();
    docRefsMap.set(doc.file.relPath, refSummaryMap);
    const recordOccurrence = (entityKey, displayId, cat, rawText, line, column) => {
      const ent = ensureEntity(
        entityKey,
        displayId,
        cat,
        cat.scope === "local" ? doc.file.relPath : void 0
      );
      const lineText = lines[line - 1] ?? "";
      const occ = {
        entityKey,
        displayId,
        docPath: doc.file.relPath,
        line,
        column,
        rawText,
        snippet: makeSnippet(lineText),
        heading: findEnclosingHeading(doc, line)
      };
      ent.references.push(occ);
      let summary = refSummaryMap.get(entityKey);
      if (!summary) {
        summary = {
          entityKey,
          displayId,
          categoryId: cat.id,
          count: 0,
          lines: []
        };
        refSummaryMap.set(entityKey, summary);
      }
      summary.count++;
      if (summary.lines[summary.lines.length - 1] !== line) {
        summary.lines.push(line);
      }
    };
    visit3(doc.ast, (node) => {
      if (node.type === "code" || node.type === "html" || node.type === "definition" || node.type === "link" || node.type === "linkReference" || node.type === "image" || node.type === "imageReference") {
        return SKIP3;
      }
      const line = node.position?.start?.line ?? 1;
      const baseCol = node.position?.start?.column ?? 1;
      if (node.type === "inlineCode") {
        const ic = node;
        const m = matchInlineCodeToken(ic.value, doc.file.relPath, matcherCtx);
        if (m) {
          recordOccurrence(m.entityKey, m.displayId, m.category, m.rawText, line, baseCol);
        }
      } else if (node.type === "text") {
        const txt = node;
        const matches = matchTokensInText(txt.value, doc.file.relPath, matcherCtx);
        for (const m of matches) {
          recordOccurrence(
            m.entityKey,
            m.displayId,
            m.category,
            m.rawText,
            line,
            baseCol + m.start
          );
        }
      }
      return void 0;
    });
  }
  for (const ent of entities.values()) {
    if (ent.scope === "local") continue;
    const cat = categoryById.get(ent.categoryId);
    if (!cat || cat.kind === "doc" || cat.kind === "bracket" || cat.kind === "wiki") continue;
    const parentId = inferParentId(ent.key, cat.parentSeparator);
    if (parentId && entities.has(parentId)) {
      ent.parentKey = parentId;
      entities.get(parentId).childKeys.push(ent.key);
    }
  }
  for (const ent of entities.values()) {
    ent.childKeys.sort(naturalCompare);
  }
  const danglingKeys = [];
  const orphanKeys = [];
  const multiDefinedKeys = [];
  const danglingSet = /* @__PURE__ */ new Set();
  const excerptAsts = /* @__PURE__ */ new Map();
  for (const ent of entities.values()) {
    ent.isDangling = ent.definitions.length === 0;
    if (ent.isDangling) {
      danglingKeys.push(ent.key);
      danglingSet.add(ent.key);
    }
    const defDocs = new Set(ent.definitions.map((d) => d.docPath));
    ent.isMultiDefined = ent.scope === "global" && defDocs.size >= 2;
    if (ent.isMultiDefined) {
      multiDefinedKeys.push(ent.key);
    }
    const defLinesByDoc = /* @__PURE__ */ new Map();
    for (const d of ent.definitions) {
      let s = defLinesByDoc.get(d.docPath);
      if (!s) {
        s = /* @__PURE__ */ new Set();
        defLinesByDoc.set(d.docPath, s);
      }
      s.add(d.line);
    }
    const externalRefs = ent.references.filter(
      (r) => !defLinesByDoc.get(r.docPath)?.has(r.line)
    );
    ent.isOrphan = ent.scope === "global" && !ent.isDangling && ent.categoryId !== "docs" && externalRefs.length === 0 && ent.childKeys.length === 0;
    if (ent.isOrphan) {
      orphanKeys.push(ent.key);
    }
    const outgoingSet = /* @__PURE__ */ new Set();
    for (const def of ent.definitions) {
      const ast = parseMarkdownAst(def.excerptMd);
      excerptAsts.set(def, ast);
      const outs = extractOutgoingKeysFromAst(ast, def.docPath, ent.key, matcherCtx);
      def.outgoingKeys = outs;
      for (const k of outs) outgoingSet.add(k);
    }
    ent.outgoingKeys = [...outgoingSet].sort(naturalCompare);
  }
  const incomingSets = /* @__PURE__ */ new Map();
  for (const ent of entities.values()) {
    for (const targetKey of ent.outgoingKeys) {
      if (!entities.has(targetKey)) continue;
      let set = incomingSets.get(targetKey);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        incomingSets.set(targetKey, set);
      }
      set.add(ent.key);
    }
  }
  for (const [key, set] of incomingSets) {
    const ent = entities.get(key);
    if (ent) ent.incomingKeys = [...set].sort(naturalCompare);
  }
  for (const ent of entities.values()) {
    for (const def of ent.definitions) {
      const ast = excerptAsts.get(def);
      def.excerptHtml = ast ? renderAstToHtml(ast, {
        docPath: def.docPath,
        ctx: matcherCtx,
        danglingKeys: danglingSet,
        indexedDocs: indexedDocSet
      }) : renderMarkdownToHtml(def.excerptMd, {
        docPath: def.docPath,
        ctx: matcherCtx,
        danglingKeys: danglingSet,
        indexedDocs: indexedDocSet
      });
    }
  }
  const docsRecord = {};
  const renderedDocs = {};
  const absPathByRelPath = {};
  const definedByDoc = /* @__PURE__ */ new Map();
  for (const ent of entities.values()) {
    for (const d of ent.definitions) {
      if (d.kind === "doc") continue;
      let set = definedByDoc.get(d.docPath);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        definedByDoc.set(d.docPath, set);
      }
      set.add(ent.key);
    }
  }
  for (const doc of parsedDocs) {
    const definedKeys = [...definedByDoc.get(doc.file.relPath) ?? []].sort(naturalCompare);
    const refSummaryMap = docRefsMap.get(doc.file.relPath) ?? /* @__PURE__ */ new Map();
    const referenced = [...refSummaryMap.values()].filter((r) => r.entityKey !== doc.file.relPath).sort((a, b) => b.count - a.count || naturalCompare(a.displayId, b.displayId));
    const backlinks = [];
    const seenBacklinkKeys = /* @__PURE__ */ new Set();
    const targetEntities = /* @__PURE__ */ new Set([doc.file.relPath, ...definedKeys]);
    for (const targetKey of targetEntities) {
      const targetEnt = entities.get(targetKey);
      if (!targetEnt || targetEnt.scope === "local") continue;
      for (const occ of targetEnt.references) {
        if (occ.docPath === doc.file.relPath) continue;
        const dedupeKey = `${occ.docPath}:${occ.line}:${targetKey}`;
        if (seenBacklinkKeys.has(dedupeKey)) continue;
        seenBacklinkKeys.add(dedupeKey);
        const fromDoc = parsedByPath.get(occ.docPath);
        backlinks.push({
          fromDocPath: occ.docPath,
          fromDocTitle: fromDoc?.title ?? occ.docPath,
          viaEntityKey: targetKey,
          viaDisplayId: targetEnt.displayId,
          line: occ.line,
          snippet: occ.snippet,
          heading: occ.heading
        });
      }
    }
    backlinks.sort(
      (a, b) => naturalCompare(a.fromDocPath, b.fromDocPath) || a.line - b.line
    );
    absPathByRelPath[doc.file.relPath] = doc.file.absPath;
    const sidecar = config.answers.enabled ? loadAnswersSidecar(doc.file.absPath) : null;
    const renderedAnswers = sidecar ? renderDocAnswers(
      sidecar,
      isPathWritable(
        doc.file.relPath,
        config.answers.writablePaths,
        doc.file.absPath,
        config.configDir
      ),
      {
        docPath: doc.file.relPath,
        ctx: matcherCtx,
        danglingKeys: danglingSet,
        indexedDocs: indexedDocSet
      }
    ) : void 0;
    const docRecord = {
      path: doc.file.relPath,
      rootName: doc.file.rootName,
      title: doc.title,
      summary: doc.summary,
      headings: doc.headings,
      definedKeys,
      referenced,
      backlinks,
      wordCount: doc.wordCount,
      lineCount: doc.lineCount,
      mtimeMs: doc.file.mtimeMs,
      ...renderedAnswers ? { answersSummary: renderedAnswers.summary } : {}
    };
    docsRecord[doc.file.relPath] = docRecord;
    const html = renderAstToHtml(doc.ast, {
      docPath: doc.file.relPath,
      ctx: matcherCtx,
      danglingKeys: danglingSet,
      defAnchors: docDefAnchors.get(doc.file.relPath),
      headings: doc.headings,
      indexedDocs: indexedDocSet
    });
    renderedDocs[doc.file.relPath] = {
      path: doc.file.relPath,
      html,
      rawMarkdown: doc.file.content,
      doc: docRecord,
      ...renderedAnswers ? { answers: renderedAnswers } : {}
    };
  }
  const categoryStats = /* @__PURE__ */ new Map();
  for (const cat of activeCategories) {
    categoryStats.set(cat.id, { entities: 0, definitions: 0, references: 0 });
  }
  let totalDefinitions = 0;
  let totalReferences = 0;
  let globalEntityCount = 0;
  let localEntityCount = 0;
  const entitiesObj = {};
  const sortedEntityKeys = [...entities.keys()].sort(naturalCompare);
  for (const key of sortedEntityKeys) {
    const ent = entities.get(key);
    entitiesObj[key] = ent;
    if (ent.scope === "global") globalEntityCount++;
    else localEntityCount++;
    totalDefinitions += ent.definitions.length;
    totalReferences += ent.references.length;
    const st = categoryStats.get(ent.categoryId);
    if (st) {
      st.entities++;
      st.definitions += ent.definitions.length;
      st.references += ent.references.length;
    }
  }
  const categoryRecords = activeCategories.map((cat) => {
    const st = categoryStats.get(cat.id) ?? { entities: 0, definitions: 0, references: 0 };
    return {
      id: cat.id,
      label: cat.label,
      kind: cat.kind,
      scope: cat.scope,
      color: cat.color,
      patternSource: cat.patternSource,
      autodetected: cat.autodetected,
      entityCount: st.entities,
      definitionCount: st.definitions,
      referenceCount: st.references
    };
  }).filter((c) => c.entityCount > 0 || !c.autodetected);
  danglingKeys.sort(naturalCompare);
  orphanKeys.sort(naturalCompare);
  multiDefinedKeys.sort(naturalCompare);
  const indexTimeMs = Math.round(performance.now() - startedAt);
  return {
    index: {
      version: 1,
      title: config.title,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      roots: config.roots,
      stats: {
        docCount: parsedDocs.length,
        entityCount: entities.size,
        globalEntityCount,
        localEntityCount,
        definitionCount: totalDefinitions,
        referenceCount: totalReferences,
        categoryCount: categoryRecords.length,
        indexTimeMs
      },
      categories: categoryRecords,
      entities: entitiesObj,
      docs: docsRecord,
      docOrder: parsedDocs.map((d) => d.file.relPath),
      diagnostics: {
        danglingKeys,
        orphanKeys,
        multiDefinedKeys
      }
    },
    renderedDocs,
    absPathByRelPath
  };
}

// src/core/navigate.ts
function normalizeViewMode(view) {
  if (!view) return void 0;
  const v = view.trim().toLowerCase();
  if (v === "reader" || v === "doc" || v === "docs") return "doc";
  if (v === "categories" || v === "category" || v === "matrix") return "matrix";
  if (v === "graph" || v === "ego") return "graph";
  if (v === "diagnostics" || v === "diag" || v === "health") return "diagnostics";
  throw new Error(
    `Invalid --view value "${view}". Expected one of: reader, categories, graph, diagnostics.`
  );
}
function resolveDocPath(index, query) {
  const clean = query.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!clean) return void 0;
  if (index.docs[clean]) return clean;
  const low = clean.toLowerCase();
  const exactCi = index.docOrder.find((p) => p.toLowerCase() === low);
  if (exactCi) return exactCi;
  const suffixMatches = index.docOrder.filter(
    (p) => p.toLowerCase().endsWith("/" + low) || p.toLowerCase() === low
  );
  if (suffixMatches.length === 1) return suffixMatches[0];
  const withMd = low.endsWith(".md") ? low : `${low}.md`;
  const baseMatches = index.docOrder.filter((p) => {
    const base = p.split("/").pop()?.toLowerCase() ?? "";
    return base === low || base === withMd;
  });
  if (baseMatches.length === 1) return baseMatches[0];
  return suffixMatches[0] ?? baseMatches[0];
}
function resolveEntity(index, query) {
  const clean = query.trim();
  if (!clean) return void 0;
  if (index.entities[clean]) return index.entities[clean];
  if (!clean.startsWith("[") && index.entities[`[${clean}]`]) {
    return index.entities[`[${clean}]`];
  }
  const low = clean.toLowerCase();
  const bracketLow = `[${low}]`;
  const allEnts = Object.values(index.entities);
  const globalMatch = allEnts.find(
    (e) => e.scope === "global" && (e.key.toLowerCase() === low || e.displayId.toLowerCase() === low || e.displayId.toLowerCase() === bracketLow)
  );
  if (globalMatch) return globalMatch;
  const localMatch = allEnts.find(
    (e) => e.scope === "local" && e.displayId.toLowerCase() === low
  );
  return localMatch;
}
function resolveNavigationTarget(index, req) {
  const warnings = [];
  const requestedMode = normalizeViewMode(req.view);
  const pinKeys = [];
  const resolvedEntities = [];
  for (const rawId of req.ids ?? []) {
    const ent = resolveEntity(index, rawId);
    if (ent) {
      if (!pinKeys.includes(ent.key)) {
        pinKeys.push(ent.key);
        resolvedEntities.push(ent);
      }
    } else {
      warnings.push(`ID not found in index: "${rawId}"`);
    }
  }
  let docPath;
  let anchorId;
  if (req.doc) {
    const matchedDoc = resolveDocPath(index, req.doc);
    if (matchedDoc) {
      docPath = matchedDoc;
    } else {
      warnings.push(`Document not found in index: "${req.doc}"`);
    }
  }
  const primaryEntity = resolvedEntities[0];
  if (!docPath && primaryEntity) {
    const primaryDef = primaryEntity.definitions[0];
    if (primaryDef) {
      docPath = primaryDef.docPath;
      anchorId = primaryDef.anchorId;
    } else if (primaryEntity.references[0]) {
      docPath = primaryEntity.references[0].docPath;
    }
  } else if (docPath && primaryEntity) {
    const defInDoc = primaryEntity.definitions.find((d) => d.docPath === docPath);
    if (defInDoc) anchorId = defInDoc.anchorId;
  }
  const mode = requestedMode ?? "doc";
  const focusKey = mode === "graph" ? primaryEntity?.key : void 0;
  return {
    mode,
    docPath,
    anchorId,
    pinKeys,
    focusKey,
    warnings
  };
}
function buildNavigationHash(target) {
  const params = new URLSearchParams();
  if (target.mode && target.mode !== "doc") params.set("mode", target.mode);
  if (target.docPath) params.set("doc", target.docPath);
  if (target.anchorId) params.set("anchor", target.anchorId);
  if (target.focusKey) params.set("focus", target.focusKey);
  if (target.pinKeys.length > 0) params.set("pin", target.pinKeys.join(","));
  const qs = params.toString();
  return qs ? `#${qs}` : "";
}

// src/cli/server.ts
import http from "node:http";
import fs4 from "node:fs";
import os from "node:os";
import path5 from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
var __dirname = path5.dirname(fileURLToPath(import.meta.url));
var INSTANCE_REGISTRY_PATH = path5.join(os.tmpdir(), "refdoc-instances.json");
var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};
function resolveWebDir() {
  const candidates = [
    path5.join(__dirname, "web"),
    path5.resolve(__dirname, "..", "dist", "web"),
    path5.resolve(__dirname, "..", "..", "dist", "web")
  ];
  for (const dir of candidates) {
    if (fs4.existsSync(path5.join(dir, "index.html"))) {
      return dir;
    }
  }
  throw new Error(
    `Could not locate built web assets (tried ${candidates.join(", ")}). Run "npm run build" first.`
  );
}
function openBrowser(url) {
  const platform = process.platform;
  try {
    if (platform === "darwin") {
      spawn("open", [url], { stdio: "ignore", detached: true }).unref();
    } else if (platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
    } else {
      spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
    }
  } catch {
  }
}
function readRegistry() {
  try {
    if (!fs4.existsSync(INSTANCE_REGISTRY_PATH)) return [];
    const parsed = JSON.parse(fs4.readFileSync(INSTANCE_REGISTRY_PATH, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function writeRegistry(entries) {
  try {
    fs4.writeFileSync(INSTANCE_REGISTRY_PATH, JSON.stringify(entries, null, 2), "utf8");
  } catch {
  }
}
function registerInstanceEntry(entry) {
  const existing = readRegistry().filter((e) => e.url !== entry.url && e.pid !== entry.pid);
  existing.push(entry);
  writeRegistry(existing);
}
function unregisterInstanceEntry(url) {
  const existing = readRegistry();
  const next = existing.filter((e) => e.url !== url);
  if (next.length !== existing.length) {
    writeRegistry(next);
  }
}
function rootsCoveredBy(requestedRoots, serverRoots) {
  if (requestedRoots.length === 0) return true;
  const normServer = serverRoots.map((r) => path5.resolve(r));
  return requestedRoots.every((req) => {
    const normReq = path5.resolve(req);
    return normServer.some(
      (srv) => normReq === srv || normReq.startsWith(srv + path5.sep)
    );
  });
}
async function probeHealth(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 450);
  try {
    const res = await fetch(`${url}/api/health`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.ok === true && data.app === "refdoc") {
      return data;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function findRunningInstance(opts) {
  const cwd = opts.cwd ?? process.cwd();
  const resolvedReqRoots = opts.explicitPaths.map((p) => path5.resolve(cwd, p));
  const directUrl = `http://${opts.host}:${opts.port}`;
  const directHealth = await probeHealth(directUrl);
  if (directHealth && rootsCoveredBy(resolvedReqRoots, directHealth.roots)) {
    return directHealth;
  }
  const entries = readRegistry();
  if (entries.length === 0) return null;
  const liveEntries = [];
  let matched = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    const health = await probeHealth(entry.url);
    if (!health) continue;
    liveEntries.unshift(entry);
    if (!matched && rootsCoveredBy(resolvedReqRoots, health.roots)) {
      matched = health;
    }
  }
  if (liveEntries.length !== entries.length) {
    writeRegistry(liveEntries);
  }
  return matched;
}
async function sendRemoteNavigate(baseUrl, req) {
  const res = await fetch(`${baseUrl}/api/navigate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req)
  });
  const data = await res.json();
  return data;
}
var MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let aborted = false;
    req.on("data", (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        aborted = true;
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (aborted) return;
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}
async function startServer(config, opts) {
  const webDir = opts.webDir ?? resolveWebDir();
  let current = buildIndex(config);
  const sseClients = /* @__PURE__ */ new Set();
  const answerWriteLocks = /* @__PURE__ */ new Map();
  const recentSelfWrites = /* @__PURE__ */ new Map();
  let boundUrl = "";
  const markSelfWrite = (absPath) => {
    const now = Date.now();
    recentSelfWrites.set(path5.resolve(absPath), now + 600);
    for (const [k, exp] of recentSelfWrites) {
      if (exp <= now) recentSelfWrites.delete(k);
    }
  };
  const isRecentSelfWrite = (root, filename) => {
    if (!filename) return false;
    const abs = path5.resolve(root, String(filename));
    const exp = recentSelfWrites.get(abs);
    if (!exp) return false;
    if (exp <= Date.now()) {
      recentSelfWrites.delete(abs);
      return false;
    }
    return true;
  };
  const withAnswerLock = (key, fn) => {
    const prev = answerWriteLocks.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(
      () => {
        if (answerWriteLocks.get(key) === cleanup) answerWriteLocks.delete(key);
      },
      () => {
        if (answerWriteLocks.get(key) === cleanup) answerWriteLocks.delete(key);
      }
    );
    answerWriteLocks.set(key, cleanup);
    return next;
  };
  const isAllowedOrigin = (originHeader) => {
    if (!originHeader) return true;
    try {
      const origin = new URL(originHeader);
      const bound = new URL(boundUrl);
      const samePort = origin.port === bound.port;
      const localHosts = /* @__PURE__ */ new Set(["127.0.0.1", "localhost", "[::1]", bound.hostname]);
      return origin.protocol === bound.protocol && samePort && localHosts.has(origin.hostname);
    } catch {
      return false;
    }
  };
  const broadcast = (payload) => {
    const data = `data: ${JSON.stringify(payload)}

`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch {
        sseClients.delete(res);
      }
    }
  };
  const triggerNavigate = (navReq) => {
    let target = resolveNavigationTarget(current.index, navReq);
    if (navReq.doc && !target.docPath) {
      try {
        current = buildIndex(config);
        broadcast({
          type: "reindexed",
          generatedAt: current.index.generatedAt,
          stats: current.index.stats
        });
        target = resolveNavigationTarget(current.index, navReq);
      } catch (err) {
        console.error(
          "[refdoc] Navigate re-index error:",
          err instanceof Error ? err.message : String(err)
        );
      }
    }
    broadcast({
      type: "navigate",
      mode: target.mode,
      docPath: target.docPath,
      anchorId: target.anchorId,
      pinKeys: target.pinKeys,
      focusKey: target.focusKey
    });
    return { target, clientsNotified: sseClients.size };
  };
  const watchers = [];
  let rebuildTimer = null;
  const scheduleRebuild = () => {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      try {
        current = buildIndex(config);
        broadcast({
          type: "reindexed",
          generatedAt: current.index.generatedAt,
          stats: current.index.stats
        });
      } catch (err) {
        console.error(
          "[refdoc] Re-index error:",
          err instanceof Error ? err.message : String(err)
        );
      }
    }, 220);
  };
  if (opts.watch) {
    for (const root of config.roots) {
      try {
        const w = fs4.watch(root, { recursive: true }, (_event, filename) => {
          if (filename && !/\.(md|mdx|markdown|json)$/i.test(String(filename))) return;
          if (isRecentSelfWrite(root, filename)) return;
          scheduleRebuild();
        });
        watchers.push(w);
      } catch {
        try {
          const w = fs4.watch(root, () => scheduleRebuild());
          watchers.push(w);
        } catch {
        }
      }
    }
  }
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = reqUrl.pathname;
    if (pathname === "/api/health") {
      const payload = {
        ok: true,
        app: "refdoc",
        pid: process.pid,
        url: boundUrl,
        roots: config.roots,
        clients: sseClients.size
      };
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(JSON.stringify(payload));
      return;
    }
    if (pathname === "/api/navigate" && req.method === "POST") {
      readJsonBody(req).then((body) => {
        const navReq = body ?? {};
        const { target, clientsNotified } = triggerNavigate(navReq);
        const hash = buildNavigationHash(target);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-cache"
        });
        res.end(
          JSON.stringify({
            ok: true,
            clientsNotified,
            target,
            openUrl: `${boundUrl}/${hash}`
          })
        );
      }).catch((err) => {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      });
      return;
    }
    if (pathname === "/api/index") {
      const body = JSON.stringify(current.index);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(body);
      return;
    }
    if (pathname === "/api/doc") {
      const docPath = reqUrl.searchParams.get("path") ?? "";
      const payload = current.renderedDocs[docPath];
      if (!payload) {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: `Document not found: ${docPath}` }));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(JSON.stringify(payload));
      return;
    }
    if (pathname === "/api/answers" && req.method === "GET") {
      const docPath = reqUrl.searchParams.get("path") ?? "";
      const payload = current.renderedDocs[docPath];
      if (!payload || !payload.answers) {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: `No answers sidecar for document: ${docPath}` }));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      res.end(JSON.stringify({ ok: true, ...payload.answers }));
      return;
    }
    if (pathname === "/api/answers" && req.method === "POST") {
      const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
      if (!contentType.includes("application/json")) {
        res.writeHead(415, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "Expected Content-Type: application/json" }));
        return;
      }
      if (!isAllowedOrigin(req.headers.origin)) {
        res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "Cross-origin answer writes are forbidden" }));
        return;
      }
      readJsonBody(req).then(async (body) => {
        const updateReq = body ?? {};
        const docPath = typeof updateReq.path === "string" ? updateReq.path : "";
        const absDocPath = current.absPathByRelPath[docPath];
        if (!docPath || !absDocPath) {
          res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: `Document not found: ${docPath}` }));
          return;
        }
        if (!config.answers.enabled || !isPathWritable(docPath, config.answers.writablePaths, absDocPath, config.configDir)) {
          res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              code: "READ_ONLY",
              error: `Answers for "${docPath}" are read-only (configure answers.writablePaths or --writable).`
            })
          );
          return;
        }
        await withAnswerLock(docPath, async () => {
          const latest = loadAnswersSidecar(absDocPath);
          if (!latest) {
            res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: `No answers sidecar found for ${docPath}` }));
            return;
          }
          try {
            const updated = applyAnswerUpdate(latest, updateReq);
            const absSidecarPath = sidecarPathForDoc(absDocPath);
            markSelfWrite(absSidecarPath);
            writeAnswersSidecarAtomic(absSidecarPath, updated);
            current = buildIndex(config);
            const refreshed = current.renderedDocs[docPath]?.answers;
            broadcast({
              type: "answers-updated",
              docPath,
              revision: updated.revision,
              summary: refreshed?.summary
            });
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-cache"
            });
            res.end(
              JSON.stringify({
                ok: true,
                sidecar: updated,
                summary: refreshed?.summary,
                answers: refreshed
              })
            );
          } catch (err) {
            if (err instanceof RevisionConflictError) {
              res.writeHead(409, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  ok: false,
                  code: err.code,
                  error: err.message,
                  latest: err.latest
                })
              );
              return;
            }
            if (err instanceof AnswerValidationError) {
              res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  ok: false,
                  code: err.code,
                  error: err.message,
                  details: err.details
                })
              );
              return;
            }
            throw err;
          }
        });
      }).catch((err) => {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          })
        );
      });
      return;
    }
    if (pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      });
      res.write(`data: ${JSON.stringify({ type: "connected", watch: opts.watch })}

`);
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }
    const cleanRel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const assetPath = path5.resolve(webDir, cleanRel);
    if (!assetPath.startsWith(path5.resolve(webDir))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (fs4.existsSync(assetPath) && fs4.statSync(assetPath).isFile()) {
      const ext = path5.extname(assetPath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      fs4.createReadStream(assetPath).pipe(res);
      return;
    }
    const indexHtml = path5.join(webDir, "index.html");
    if (fs4.existsSync(indexHtml)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      fs4.createReadStream(indexHtml).pipe(res);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });
  const boundPort = await new Promise((resolve, reject) => {
    let attemptPort = opts.port;
    const maxAttempts = 20;
    let attempts = 0;
    const tryListen = () => {
      server.once("error", (err) => {
        if (err.code === "EADDRINUSE" && attempts < maxAttempts) {
          attempts++;
          attemptPort++;
          tryListen();
        } else {
          reject(err);
        }
      });
      server.listen(attemptPort, opts.host, () => {
        const addr = server.address();
        resolve(typeof addr === "object" && addr ? addr.port : attemptPort);
      });
    };
    tryListen();
  });
  boundUrl = `http://${opts.host}:${boundPort}`;
  let initialHash = "";
  if (opts.initialNav && (opts.initialNav.doc || opts.initialNav.ids?.length || opts.initialNav.view)) {
    const initialTarget = resolveNavigationTarget(current.index, opts.initialNav);
    for (const w of initialTarget.warnings) {
      console.warn(`  [refdoc] Warning: ${w}`);
    }
    initialHash = buildNavigationHash(initialTarget);
  }
  const openUrl = initialHash ? `${boundUrl}/${initialHash}` : boundUrl;
  if (opts.registerInstance !== false) {
    registerInstanceEntry({
      pid: process.pid,
      url: boundUrl,
      host: opts.host,
      port: boundPort,
      roots: config.roots,
      startedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  if (opts.open) {
    openBrowser(openUrl);
  }
  return {
    url: boundUrl,
    openUrl,
    port: boundPort,
    getBuildResult: () => current,
    navigate: triggerNavigate,
    close: async () => {
      if (opts.registerInstance !== false) {
        unregisterInstanceEntry(boundUrl);
      }
      if (rebuildTimer) clearTimeout(rebuildTimer);
      for (const w of watchers) w.close();
      for (const res of sseClients) res.end();
      sseClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    }
  };
}

// src/cli/build.ts
import fs5 from "node:fs";
import path6 from "node:path";
import crypto from "node:crypto";
function staticDocFilename(docPath) {
  const hash = crypto.createHash("sha1").update(docPath).digest("hex").slice(0, 12);
  const base = docPath.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(-40);
  return `${base}-${hash}.json`;
}
function buildStaticSite(config, outDir) {
  const absOut = path6.resolve(outDir);
  const webDir = resolveWebDir();
  const result = buildIndex(config);
  fs5.mkdirSync(path6.join(absOut, "data", "docs"), { recursive: true });
  const html = fs5.readFileSync(path6.join(webDir, "index.html"), "utf8");
  const docFileMap = {};
  for (const docPath of result.index.docOrder) {
    const filename = staticDocFilename(docPath);
    docFileMap[docPath] = `data/docs/${filename}`;
    const rawPayload = result.renderedDocs[docPath];
    const staticPayload = rawPayload.answers ? { ...rawPayload, answers: { ...rawPayload.answers, writable: false } } : rawPayload;
    fs5.writeFileSync(
      path6.join(absOut, "data", "docs", filename),
      JSON.stringify(staticPayload),
      "utf8"
    );
  }
  fs5.writeFileSync(
    path6.join(absOut, "data", "index.json"),
    JSON.stringify(result.index),
    "utf8"
  );
  fs5.writeFileSync(
    path6.join(absOut, "data", "manifest.json"),
    JSON.stringify({ docs: docFileMap }, null, 2),
    "utf8"
  );
  const staticHtml = html.replace(
    "</head>",
    `  <script>window.__REFDOC_STATIC__ = true;</script>
</head>`
  );
  fs5.writeFileSync(path6.join(absOut, "index.html"), staticHtml, "utf8");
  fs5.copyFileSync(path6.join(webDir, "app.js"), path6.join(absOut, "app.js"));
  fs5.copyFileSync(path6.join(webDir, "app.css"), path6.join(absOut, "app.css"));
  return {
    outDir: absOut,
    docCount: result.index.stats.docCount,
    entityCount: result.index.stats.entityCount,
    indexTimeMs: result.index.stats.indexTimeMs
  };
}

// src/cli/index.ts
var HELP_TEXT = `
refdoc \u2014 Cross-referenced markdown documentation indexer & web explorer

USAGE
  refdoc [paths...] [options]              Index docs & start web UI (or navigate running UI)
  refdoc serve [paths...] [options]        Index docs, watch for changes, and serve web UI
  refdoc build [paths...] --out <dir>      Export standalone static web bundle
  refdoc inspect [paths...] [--json]       Print detected ID categories, counts & diagnostics
  refdoc init [paths...]                   Generate a starter refdoc.config.json

OPTIONS
  -d, --doc <path>         Open a specific document (e.g. docs/features.md or features.md)
  -i, --id <id>            Jump to an ID's definition & pin it (repeatable: --id F-38 --id "[model]")
  -V, --view <mode>        Open a specific view: reader | categories | graph | diagnostics
  -p, --port <number>      Server port (default: 4173)
  -H, --host <addr>        Server bind address (default: 127.0.0.1)
  -c, --config <file>      Path to refdoc.config.json
  -o, --out <dir>          Output directory for "build" (default: ./refdoc-site)
  -t, --title <text>       Custom title shown in the UI header
  -w, --writable <prefix>  Allow saving .answers.json sidecars under path prefix (repeatable)
      --no-open            Do not open the browser automatically
      --no-watch           Disable file watching / live reload
      --no-local-ids       Disable document-local ID autodetection
      --json               Output machine-readable JSON (for "inspect")
  -h, --help               Show this help message
  -v, --version            Show version

EXAMPLES
  npx podgorniy/refdoc ./docs ./backstage
  npx podgorniy/refdoc ./docs ./backstage --id F-32.9
  npx podgorniy/refdoc --id M3 --view graph        # navigates already-running UI!
  npx podgorniy/refdoc inspect ./docs ./backstage
  npx podgorniy/refdoc build ./docs --out ./site
`.trim();
function parseArgs(argv) {
  const res = {
    command: "serve",
    paths: [],
    port: 4173,
    explicitPort: false,
    host: "127.0.0.1",
    open: true,
    watch: true,
    outDir: "./refdoc-site",
    json: false,
    noLocalIds: false,
    ids: [],
    writablePaths: []
  };
  let i = 0;
  if (argv[0] && ["serve", "build", "inspect", "init"].includes(argv[0])) {
    res.command = argv[0];
    i = 1;
  }
  for (; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      res.command = "help";
      return res;
    }
    if (arg === "-v" || arg === "--version") {
      res.command = "version";
      return res;
    }
    if (arg === "-p" || arg === "--port") {
      const val = Number(argv[++i]);
      if (!Number.isInteger(val) || val < 1 || val > 65535) {
        throw new Error(`Invalid --port value: ${argv[i]}`);
      }
      res.port = val;
      res.explicitPort = true;
    } else if (arg === "-H" || arg === "--host") {
      res.host = argv[++i] ?? "127.0.0.1";
    } else if (arg === "-c" || arg === "--config") {
      res.configPath = argv[++i];
    } else if (arg === "-o" || arg === "--out") {
      res.outDir = argv[++i] ?? "./refdoc-site";
    } else if (arg === "-t" || arg === "--title") {
      res.title = argv[++i];
    } else if (arg === "-w" || arg === "--writable") {
      const val = argv[++i];
      if (!val) throw new Error("Missing value for --writable");
      res.writablePaths.push(val);
    } else if (arg === "-d" || arg === "--doc") {
      const val = argv[++i];
      if (!val) throw new Error("Missing value for --doc");
      res.doc = val;
    } else if (arg === "-i" || arg === "--id") {
      const val = argv[++i];
      if (!val) throw new Error("Missing value for --id");
      res.ids.push(val);
    } else if (arg === "-V" || arg === "--view") {
      const val = argv[++i];
      if (!val) throw new Error("Missing value for --view");
      normalizeViewMode(val);
      res.view = val;
    } else if (arg === "--no-open") {
      res.open = false;
    } else if (arg === "--no-watch") {
      res.watch = false;
    } else if (arg === "--no-local-ids") {
      res.noLocalIds = true;
    } else if (arg === "--json") {
      res.json = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg} (run "refdoc --help" for usage)`);
    } else {
      res.paths.push(arg);
    }
  }
  return res;
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "help") {
    console.log(HELP_TEXT);
    return;
  }
  if (args.command === "version") {
    console.log("refdoc 0.1.0");
    return;
  }
  const hasNavTarget = Boolean(args.doc || args.ids.length > 0 || args.view);
  if (args.command === "serve" && (hasNavTarget || !args.explicitPort)) {
    const running2 = await findRunningInstance({
      host: args.host,
      port: args.port,
      explicitPaths: args.paths
    });
    if (running2 && (hasNavTarget || args.paths.length > 0)) {
      const navReq = {
        doc: args.doc,
        ids: args.ids.length > 0 ? args.ids : void 0,
        view: args.view
      };
      const result = await sendRemoteNavigate(running2.url, navReq);
      if (!result.ok) {
        throw new Error(result.error ?? "Failed to navigate running refdoc server");
      }
      for (const w of result.target.warnings) {
        console.warn(`  [refdoc] Warning: ${w}`);
      }
      const summaryParts = [];
      if (result.target.pinKeys.length > 0) summaryParts.push(result.target.pinKeys.join(", "));
      if (result.target.docPath) summaryParts.push(result.target.docPath);
      if (result.target.mode !== "doc") summaryParts.push(`view=${result.target.mode}`);
      if (result.clientsNotified > 0) {
        console.log(
          `  Navigated running refdoc (${running2.url}) -> ${summaryParts.join(" \xB7 ") || "home"} (${result.clientsNotified} connected tab${result.clientsNotified === 1 ? "" : "s"})`
        );
      } else {
        console.log(
          `  Running refdoc found at ${running2.url} (no active browser tab connected).`
        );
        if (args.open) {
          openBrowser(result.openUrl);
          console.log(`  Opened ${result.openUrl}`);
        } else {
          console.log(`  URL: ${result.openUrl}`);
        }
      }
      return;
    }
  }
  const config = resolveConfig(args.paths, {
    configPath: args.configPath,
    overrides: {
      ...args.title ? { title: args.title } : {},
      ...args.noLocalIds ? { autodetect: { localIds: false } } : {},
      ...args.writablePaths.length > 0 ? { answers: { writablePaths: args.writablePaths } } : {}
    }
  });
  if (args.command === "inspect") {
    const { index: index2 } = buildIndex(config);
    if (args.json) {
      console.log(
        JSON.stringify(
          {
            title: index2.title,
            roots: index2.roots,
            stats: index2.stats,
            categories: index2.categories,
            diagnostics: {
              danglingCount: index2.diagnostics.danglingKeys.length,
              orphanCount: index2.diagnostics.orphanKeys.length,
              multiDefinedCount: index2.diagnostics.multiDefinedKeys.length,
              danglingSample: index2.diagnostics.danglingKeys.slice(0, 20),
              orphanSample: index2.diagnostics.orphanKeys.slice(0, 20),
              multiDefinedSample: index2.diagnostics.multiDefinedKeys.slice(0, 20)
            }
          },
          null,
          2
        )
      );
      return;
    }
    console.log(`
refdoc inspect \u2014 ${index2.title}`);
    console.log(
      `Indexed ${index2.stats.docCount} docs, ${index2.stats.entityCount} IDs (${index2.stats.globalEntityCount} global, ${index2.stats.localEntityCount} local), ${index2.stats.definitionCount} definitions, ${index2.stats.referenceCount} references in ${index2.stats.indexTimeMs}ms.
`
    );
    console.log("Detected Categories:");
    for (const cat of index2.categories) {
      const badge = cat.autodetected ? "auto" : "custom";
      console.log(
        `  - ${cat.label.padEnd(32)} [${cat.scope}/${badge}]  ${String(cat.entityCount).padStart(4)} IDs \xB7 ${String(cat.definitionCount).padStart(4)} defs \xB7 ${String(cat.referenceCount).padStart(5)} refs   (${cat.patternSource})`
      );
    }
    console.log("\nDiagnostics:");
    console.log(
      `  - Undefined (dangling) IDs : ${index2.diagnostics.danglingKeys.length}${index2.diagnostics.danglingKeys.length ? "  e.g. " + index2.diagnostics.danglingKeys.slice(0, 8).join(", ") : ""}`
    );
    console.log(
      `  - Orphan (unreferenced) IDs: ${index2.diagnostics.orphanKeys.length}${index2.diagnostics.orphanKeys.length ? "  e.g. " + index2.diagnostics.orphanKeys.slice(0, 8).join(", ") : ""}`
    );
    console.log(
      `  - Multi-defined global IDs : ${index2.diagnostics.multiDefinedKeys.length}${index2.diagnostics.multiDefinedKeys.length ? "  e.g. " + index2.diagnostics.multiDefinedKeys.slice(0, 8).join(", ") : ""}`
    );
    console.log("");
    return;
  }
  if (args.command === "init") {
    const outPath = path7.resolve(process.cwd(), "refdoc.config.json");
    if (fs6.existsSync(outPath)) {
      throw new Error(`refdoc.config.json already exists at ${outPath}`);
    }
    const { index: index2 } = buildIndex(config);
    const starter = {
      title: index2.title,
      roots: args.paths.length > 0 ? args.paths : ["./docs"],
      autodetect: {
        dashed: true,
        compact: true,
        bracketed: true,
        wikilinks: true,
        docPaths: true,
        localIds: true
      },
      excludeIds: ["SHA-256", "UTF-8"],
      authorityPaths: [],
      categories: [
        {
          id: "example-custom",
          label: "Custom IDs (example)",
          pattern: "\\bCUSTOM-\\d+\\b",
          color: "#10b981",
          scope: "global"
        }
      ]
    };
    fs6.writeFileSync(outPath, JSON.stringify(starter, null, 2) + "\n", "utf8");
    console.log(
      `Created ${outPath} (autodetected ${index2.categories.length} categories across ${index2.stats.docCount} docs).`
    );
    return;
  }
  if (args.command === "build") {
    const res = buildStaticSite(config, args.outDir);
    console.log(
      `Built static refdoc site at ${res.outDir} (${res.docCount} docs, ${res.entityCount} IDs, ${res.indexTimeMs}ms).`
    );
    return;
  }
  const running = await startServer(config, {
    host: args.host,
    port: args.port,
    open: args.open,
    watch: args.watch,
    initialNav: hasNavTarget ? { doc: args.doc, ids: args.ids, view: args.view } : void 0
  });
  const { index } = running.getBuildResult();
  console.log(`
  refdoc ready at ${running.openUrl}`);
  console.log(
    `  Indexed ${index.stats.docCount} docs \xB7 ${index.stats.globalEntityCount} global IDs \xB7 ${index.stats.referenceCount} cross-refs (${index.stats.indexTimeMs}ms)`
  );
  console.log(`  Watching: ${args.watch ? "enabled (live reload)" : "disabled"}`);
  console.log("  Press Ctrl+C to stop.\n");
  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
main().catch((err) => {
  console.error("refdoc error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
