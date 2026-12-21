import fs from 'node:fs';
import path from 'node:path';
import {
  CustomCategoryConfig,
  RefdocConfig,
  ResolvedRefdocConfig,
} from './types.js';
import { DEFAULT_NOISE_IDS } from './utils.js';

const DEFAULT_CONFIG_FILENAMES = ['refdoc.config.json', '.refdocrc.json'];

const DEFAULT_IGNORES = [
  'node_modules',
  '.git',
  'dist',
  'dist-test',
  '.next',
  '.cache',
  'coverage',
  'refdoc-site',
];

export function findConfigFile(startDir: string): string | undefined {
  for (const name of DEFAULT_CONFIG_FILENAMES) {
    const candidate = path.join(startDir, name);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return undefined;
}

export function loadConfigFile(configPath: string): RefdocConfig {
  const raw = fs.readFileSync(configPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in config file ${configPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Config file ${configPath} must contain a JSON object.`);
  }
  return parsed as RefdocConfig;
}

function validateCustomCategories(categories: CustomCategoryConfig[]): CustomCategoryConfig[] {
  const out: CustomCategoryConfig[] = [];
  for (const cat of categories) {
    if (!cat.id || !cat.label || !cat.pattern) {
      throw new Error(
        `Custom category requires "id", "label", and "pattern": ${JSON.stringify(cat)}`,
      );
    }
    let re: RegExp;
    try {
      re = new RegExp(cat.pattern, cat.flags ?? '');
    } catch (err) {
      throw new Error(
        `Invalid regex pattern in category "${cat.id}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    // Guard against zero-length infinite match patterns
    const emptyMatch = re.exec('');
    if (emptyMatch && emptyMatch[0] === '') {
      throw new Error(
        `Custom category "${cat.id}" pattern "${cat.pattern}" matches empty strings; please make it match non-empty tokens.`,
      );
    }
    out.push({
      ...cat,
      scope: cat.scope ?? 'global',
      matchInCodeBlocks: cat.matchInCodeBlocks ?? false,
      parentSeparator: cat.parentSeparator ?? '.',
    });
  }
  return out;
}

export function resolveConfig(
  cliRoots: string[],
  options: {
    configPath?: string;
    cwd?: string;
    overrides?: Partial<RefdocConfig>;
  } = {},
): ResolvedRefdocConfig {
  const cwd = options.cwd ?? process.cwd();
  let fileConfig: RefdocConfig = {};
  let configDir = cwd;

  const explicitConfigPath = options.configPath
    ? path.resolve(cwd, options.configPath)
    : findConfigFile(cwd);

  if (explicitConfigPath) {
    fileConfig = loadConfigFile(explicitConfigPath);
    configDir = path.dirname(explicitConfigPath);
  }

  const merged: RefdocConfig = {
    ...fileConfig,
    ...options.overrides,
    autodetect: {
      ...fileConfig.autodetect,
      ...options.overrides?.autodetect,
    },
    answers: {
      enabled: options.overrides?.answers?.enabled ?? fileConfig.answers?.enabled ?? true,
      writablePaths: [
        ...(fileConfig.answers?.writablePaths ?? []),
        ...(options.overrides?.answers?.writablePaths ?? []),
      ],
    },
  };

  let roots: string[];
  if (cliRoots.length > 0) {
    roots = cliRoots.map((r) => path.resolve(cwd, r));
  } else if (merged.roots && merged.roots.length > 0) {
    roots = merged.roots.map((r) => path.resolve(configDir, r));
  } else {
    roots = [cwd];
  }

  const excludeIds = new Set<string>(DEFAULT_NOISE_IDS);
  for (const ex of merged.excludeIds ?? []) {
    excludeIds.add(ex);
  }

  const categories = validateCustomCategories(merged.categories ?? []);

  const defaultTitle =
    roots.length === 1
      ? path.basename(roots[0])
      : path.basename(commonAncestor(roots)) || 'refdoc';

  return {
    roots,
    configDir,
    ignore: [...DEFAULT_IGNORES, ...(merged.ignore ?? [])],
    autodetect: {
      dashed: merged.autodetect?.dashed ?? true,
      compact: merged.autodetect?.compact ?? true,
      bracketed: merged.autodetect?.bracketed ?? true,
      wikilinks: merged.autodetect?.wikilinks ?? true,
      docPaths: merged.autodetect?.docPaths ?? true,
      localIds: merged.autodetect?.localIds ?? true,
    },
    excludeIds,
    authorityPaths: merged.authorityPaths ?? [],
    categories,
    title: merged.title ?? defaultTitle,
    answers: {
      enabled: merged.answers?.enabled ?? true,
      writablePaths: [...new Set((merged.answers?.writablePaths ?? []).filter(Boolean))],
    },
  };
}

export function commonAncestor(paths: string[]): string {
  if (paths.length === 0) return process.cwd();
  if (paths.length === 1) {
    const p = paths[0];
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return path.dirname(p);
    return p;
  }
  const split = paths.map((p) => path.resolve(p).split(path.sep));
  const minLen = Math.min(...split.map((s) => s.length));
  const common: string[] = [];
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
