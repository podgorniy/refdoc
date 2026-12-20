export type CategoryKind = 'dashed' | 'compact' | 'bracket' | 'wiki' | 'doc' | 'custom';
export type CategoryScope = 'global' | 'local';
export type DefinitionKind = 'table' | 'heading' | 'list' | 'doc';

export interface CustomCategoryConfig {
  id: string;
  label: string;
  /** JavaScript regex source matching the ID (without surrounding slashes). */
  pattern: string;
  flags?: string;
  color?: string;
  scope?: CategoryScope;
  /** Whether to match inside fenced code blocks (default false). */
  matchInCodeBlocks?: boolean;
  /** Optional separator for parent/child hierarchy (default "."). */
  parentSeparator?: string;
}

export interface AutodetectConfig {
  dashed?: boolean;
  compact?: boolean;
  bracketed?: boolean;
  wikilinks?: boolean;
  docPaths?: boolean;
  localIds?: boolean;
}

export interface RefdocConfig {
  /** Root files or directories to index. */
  roots?: string[];
  /** Glob-like path segments/patterns to ignore. */
  ignore?: string[];
  /** Autodetection toggles. */
  autodetect?: AutodetectConfig;
  /** Exact IDs or prefixes to exclude from autodetection. */
  excludeIds?: string[];
  /** Path prefixes ordered by definition authority preference (most authoritative first). */
  authorityPaths?: string[];
  /** User-defined custom ID categories. */
  categories?: CustomCategoryConfig[];
  /** Optional site title shown in the UI header. */
  title?: string;
}

export interface ResolvedRefdocConfig {
  roots: string[];
  ignore: string[];
  autodetect: Required<AutodetectConfig>;
  excludeIds: Set<string>;
  authorityPaths: string[];
  categories: CustomCategoryConfig[];
  title: string;
}

export interface ScannedFile {
  absPath: string;
  /** Clean POSIX relative path used as the canonical doc ID (e.g. "docs/model.md"). */
  relPath: string;
  rootName: string;
  content: string;
  mtimeMs: number;
  sizeBytes: number;
}

export interface HeadingItem {
  depth: number;
  text: string;
  slug: string;
  line: number;
}

export interface DefinitionRecord {
  /** Unique entity key (for global: canonical ID like "F-32.9"; for local: "docPath::B1"). */
  entityKey: string;
  /** Display ID shown to the user (e.g. "F-32.9", "[model]", "B1"). */
  displayId: string;
  docPath: string;
  line: number;
  endLine: number;
  kind: DefinitionKind;
  /** Optional human-readable title extracted alongside the ID. */
  title: string;
  /** Optional section heading or table group context. */
  section?: string;
  /** Raw markdown excerpt for this definition. */
  excerptMd: string;
  /** Pre-rendered interactive HTML excerpt for 0ms hover previews. */
  excerptHtml: string;
  /** DOM anchor id in the rendered document for jump-to-definition. */
  anchorId: string;
  /** Authority score (higher = preferred primary definition). */
  score: number;
  /** Entity keys referenced inside this definition's excerpt (grounding). */
  outgoingKeys: string[];
}

export interface RefOccurrence {
  entityKey: string;
  displayId: string;
  docPath: string;
  line: number;
  column: number;
  rawText: string;
  /** Surrounding plain-text snippet for backlink cards. */
  snippet: string;
  /** Nearest enclosing heading text. */
  heading?: string;
}

export interface CategoryRecord {
  id: string;
  label: string;
  kind: CategoryKind;
  scope: CategoryScope;
  color: string;
  patternSource: string;
  autodetected: boolean;
  entityCount: number;
  definitionCount: number;
  referenceCount: number;
}

export interface EntityRecord {
  /** Unique key: canonical ID for global, "docPath::ID" for local. */
  key: string;
  /** Display ID (e.g., "F-32.9", "[model]", "M2.2", "docs/model.md"). */
  displayId: string;
  categoryId: string;
  scope: CategoryScope;
  localDocPath?: string;
  /** Parent entity key if hierarchical (e.g. F-32.9 -> F-32). */
  parentKey?: string;
  /** Naturally sorted direct child entity keys. */
  childKeys: string[];
  /** Definitions sorted by authority score descending (index 0 is primary). */
  definitions: DefinitionRecord[];
  /** Reference occurrences across all docs. */
  references: RefOccurrence[];
  /** Unique entity keys cited inside this entity's definitions (grounding). */
  outgoingKeys: string[];
  /** Unique entity keys whose definitions cite this entity. */
  incomingKeys: string[];
  /** True when referenced in docs but has zero structural definitions. */
  isDangling: boolean;
  /** True when defined but never referenced anywhere outside its own definition. */
  isOrphan: boolean;
  /** True when defined in multiple distinct files (for global entities). */
  isMultiDefined: boolean;
}

export interface DocRefSummary {
  entityKey: string;
  displayId: string;
  categoryId: string;
  count: number;
  lines: number[];
}

export interface DocBacklink {
  fromDocPath: string;
  fromDocTitle: string;
  viaEntityKey: string;
  viaDisplayId: string;
  line: number;
  snippet: string;
  heading?: string;
}

export interface DocRecord {
  path: string;
  rootName: string;
  title: string;
  summary: string;
  headings: HeadingItem[];
  definedKeys: string[];
  referenced: DocRefSummary[];
  backlinks: DocBacklink[];
  wordCount: number;
  lineCount: number;
  mtimeMs: number;
}

export interface DiagnosticsSummary {
  danglingKeys: string[];
  orphanKeys: string[];
  multiDefinedKeys: string[];
}

export interface RefdocIndex {
  version: 1;
  title: string;
  generatedAt: string;
  roots: string[];
  stats: {
    docCount: number;
    entityCount: number;
    globalEntityCount: number;
    localEntityCount: number;
    definitionCount: number;
    referenceCount: number;
    categoryCount: number;
    indexTimeMs: number;
  };
  categories: CategoryRecord[];
  entities: Record<string, EntityRecord>;
  docs: Record<string, DocRecord>;
  docOrder: string[];
  diagnostics: DiagnosticsSummary;
}

export interface RenderedDocPayload {
  path: string;
  html: string;
  rawMarkdown: string;
  doc: DocRecord;
}

export interface BuildIndexResult {
  index: RefdocIndex;
  renderedDocs: Record<string, RenderedDocPayload>;
}
