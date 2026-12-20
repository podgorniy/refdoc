import fs from 'node:fs';
import path from 'node:path';
import { ScannedFile } from './types.js';
import { commonAncestor } from './config.js';
import { naturalCompare, normalizePosixPath } from './utils.js';

const MARKDOWN_EXTS = new Set(['.md', '.mdx', '.markdown']);

function shouldIgnore(name: string, relPath: string, ignoreList: string[]): boolean {
  if (name.startsWith('.') && name !== '.') return true;
  for (const pattern of ignoreList) {
    const clean = pattern.replace(/^\*\*\/|\/\*\*$/g, '').replace(/\/$/, '');
    if (!clean) continue;
    if (name === clean) return true;
    if (relPath === clean || relPath.startsWith(clean + '/') || relPath.includes('/' + clean + '/')) {
      return true;
    }
  }
  return false;
}

export function scanMarkdownFiles(roots: string[], ignoreList: string[]): ScannedFile[] {
  const existingRoots = roots.map((r) => path.resolve(r));
  for (const r of existingRoots) {
    if (!fs.existsSync(r)) {
      throw new Error(`Path does not exist: ${r}`);
    }
  }

  // Determine a shared base directory so multi-root invocations like
  // `refdoc ./habitat2/docs ./habitat2/backstage` produce clean paths:
  // `docs/model.md` and `backstage/README.md`.
  let baseDir: string;
  if (existingRoots.length === 1) {
    const st = fs.statSync(existingRoots[0]);
    baseDir = st.isDirectory() ? path.dirname(existingRoots[0]) : path.dirname(existingRoots[0]);
    // If scanning a single directory, check if user passed `.` (cwd) vs named folder
    // Using the directory itself as base keeps paths clean when single root,
    // UNLESS we want root folder name visible; let's keep root folder name if multiple roots,
    // and clean relative path inside the folder when single root!
    if (st.isDirectory()) {
      baseDir = existingRoots[0];
    }
  } else {
    baseDir = commonAncestor(existingRoots);
  }

  const seenAbs = new Set<string>();
  const results: ScannedFile[] = [];

  function walk(absPath: string, rootName: string): void {
    const st = fs.statSync(absPath);
    if (st.isFile()) {
      const ext = path.extname(absPath).toLowerCase();
      if (!MARKDOWN_EXTS.has(ext)) return;
      if (seenAbs.has(absPath)) return;
      seenAbs.add(absPath);
      const rel = normalizePosixPath(path.relative(baseDir, absPath));
      const content = fs.readFileSync(absPath, 'utf8');
      results.push({
        absPath,
        relPath: rel || path.basename(absPath),
        rootName,
        content,
        mtimeMs: st.mtimeMs,
        sizeBytes: st.size,
      });
      return;
    }

    if (!st.isDirectory()) return;
    const entries = fs.readdirSync(absPath, { withFileTypes: true });
    for (const entry of entries) {
      const childAbs = path.join(absPath, entry.name);
      const childRel = normalizePosixPath(path.relative(baseDir, childAbs));
      if (shouldIgnore(entry.name, childRel, ignoreList)) continue;
      if (entry.isDirectory()) {
        walk(childAbs, rootName);
      } else if (entry.isFile()) {
        walk(childAbs, rootName);
      }
    }
  }

  for (const r of existingRoots) {
    const rootName = path.basename(r);
    walk(r, rootName);
  }

  results.sort((a, b) => naturalCompare(a.relPath, b.relPath));
  return results;
}
