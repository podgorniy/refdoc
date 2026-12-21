import { visit, SKIP } from 'unist-util-visit';
import type { InlineCode, Text } from 'mdast';
import {
  BuildIndexResult,
  CategoryRecord,
  DefinitionRecord,
  DocBacklink,
  DocRecord,
  DocRefSummary,
  EntityRecord,
  RefOccurrence,
  RenderedDocPayload,
  ResolvedRefdocConfig,
} from './types.js';
import { scanMarkdownFiles } from './scanner.js';
import { CandidateDefinition, parseDocument, ParsedDoc, parseMarkdownAst } from './definitions.js';
import { ActiveCategory, autodetectCategories } from './autodetect.js';
import { MatcherContext, matchInlineCodeToken, matchTokensInText } from './references.js';
import { renderAstToHtml, renderMarkdownToHtml } from './renderer.js';
import {
  isPathWritable,
  loadAnswersSidecar,
  renderDocAnswers,
} from './answers.js';
import {
  anchorIdForDef,
  inferParentId,
  makeSnippet,
  naturalCompare,
} from './utils.js';

function computeAuthorityScore(
  cand: CandidateDefinition,
  config: ResolvedRefdocConfig,
  sameCatTableDefsInDoc = 0,
): number {
  let score = cand.baseWeight;

  // Config authorityPaths boost
  for (let i = 0; i < config.authorityPaths.length; i++) {
    const prefix = config.authorityPaths[i].replace(/^\.\//, '');
    if (cand.docPath === prefix || cand.docPath.startsWith(prefix)) {
      score += (config.authorityPaths.length - i) * 35;
      break;
    }
  }

  // Dedicated catalog/glossary tables defining many IDs of the same category are more authoritative
  // than a topical document with one incidental row mentioning an ID.
  if (cand.kind === 'table' && sameCatTableDefsInDoc > 1) {
    score += Math.min(24, Math.floor(Math.log2(sameCatTableDefsInDoc + 1) * 5));
  }

  // General heuristic: non-dated docs slightly preferred over dated reviews/notes
  if (/\d{4}-\d{2}-\d{2}/.test(cand.docPath)) {
    score -= 25;
  }

  // Shallower paths slightly preferred over deeply nested paths
  const depth = cand.docPath.split('/').length - 1;
  score -= depth * 3;

  return score;
}

function findEnclosingHeading(doc: ParsedDoc, line: number): string | undefined {
  let latest: string | undefined;
  for (const h of doc.headings) {
    if (h.line <= line) latest = h.text;
    else break;
  }
  return latest;
}

function extractOutgoingKeysFromAst(
  ast: ReturnType<typeof parseMarkdownAst>,
  docPath: string,
  selfEntityKey: string,
  ctx: MatcherContext,
): string[] {
  const found = new Set<string>();

  visit(ast, (node) => {
    if (
      node.type === 'code' ||
      node.type === 'html' ||
      node.type === 'definition' ||
      node.type === 'link' ||
      node.type === 'linkReference' ||
      node.type === 'image' ||
      node.type === 'imageReference'
    ) {
      return SKIP;
    }
    if (node.type === 'text') {
      for (const m of matchTokensInText((node as Text).value, docPath, ctx)) {
        if (m.entityKey !== selfEntityKey) found.add(m.entityKey);
      }
    } else if (node.type === 'inlineCode') {
      const m = matchInlineCodeToken((node as InlineCode).value, docPath, ctx);
      if (m && m.entityKey !== selfEntityKey) found.add(m.entityKey);
    }
    return undefined;
  });

  return [...found].sort(naturalCompare);
}

export function buildIndex(config: ResolvedRefdocConfig): BuildIndexResult {
  const startedAt = performance.now();

  // 1. Scan markdown files across all roots
  const files = scanMarkdownFiles(config.roots, config.ignore);
  const indexedDocSet = new Set(files.map((f) => f.relPath));

  // 2. Parse each markdown file's AST and extract candidate definitions
  const parsedDocs = files.map((file) => parseDocument(file, config));
  const parsedByPath = new Map<string, ParsedDoc>(parsedDocs.map((d) => [d.file.relPath, d]));

  // 3. Autodetect active ID categories (custom + dashed + compact + bracket + wiki + docs)
  const { categories: activeCategories } = autodetectCategories(parsedDocs, config);
  const categoryById = new Map<string, ActiveCategory>(activeCategories.map((c) => [c.id, c]));

  // Helper to match a candidate definition to its active category
  function matchCandidateCategory(cand: CandidateDefinition): ActiveCategory | undefined {
    if (cand.customCategoryId) {
      return categoryById.get(cand.customCategoryId);
    }
    for (const cat of activeCategories) {
      if (cat.kind === 'doc') continue;
      if (cat.kind === 'bracket' && cand.familyHint === 'bracket') {
        if (!cat.knownIds || cat.knownIds.has(cand.rawId)) return cat;
      } else if (cat.kind === 'wiki' && cand.familyHint === 'wiki') {
        return cat;
      } else if (cat.kind === 'dashed' && cand.familyHint === 'dashed') {
        if (cat.inlineCodeRegex?.test(cand.rawId)) return cat;
      } else if (cat.kind === 'compact' && cand.familyHint === 'compact') {
        if (cat.inlineCodeRegex?.test(cand.rawId)) return cat;
      } else if (cat.kind === 'custom') {
        if (cat.inlineCodeRegex?.test(cand.rawId)) return cat;
      }
    }
    return undefined;
  }

  // 4. Build initial entities map from all accepted definitions + document entities
  const entities = new Map<string, EntityRecord>();
  const definedLocalKeys = new Set<string>();
  const localCategoriesByDoc = new Map<string, Set<string>>();
  const docDefAnchors = new Map<string, Map<string, { anchorId: string; entityKey: string }>>();

  function ensureEntity(
    key: string,
    displayId: string,
    cat: ActiveCategory,
    localDocPath?: string,
  ): EntityRecord {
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
        isMultiDefined: false,
      };
      entities.set(key, ent);
    }
    return ent;
  }

  // Add document entities if docPaths category is active
  const docCategory = categoryById.get('docs');
  if (docCategory) {
    for (const doc of parsedDocs) {
      const ent = ensureEntity(doc.file.relPath, doc.file.relPath, docCategory);
      ent.definitions.push({
        entityKey: doc.file.relPath,
        displayId: doc.file.relPath,
        docPath: doc.file.relPath,
        line: 1,
        endLine: 1,
        kind: 'doc',
        title: doc.title,
        excerptMd: doc.summary ? `**${doc.title}**\n\n${doc.summary}` : `**${doc.title}**`,
        excerptHtml: '',
        anchorId: 'top',
        score: 100,
        outgoingKeys: [],
      });
    }
  }

  // Precompute table-definition density per (docPath, categoryId) for authority scoring
  const docCatTableCounts = new Map<string, number>();
  for (const doc of parsedDocs) {
    for (const cand of doc.candidateDefs) {
      if (cand.kind !== 'table' || config.excludeIds.has(cand.rawId)) continue;
      const cat = matchCandidateCategory(cand);
      if (!cat) continue;
      const k = `${doc.file.relPath}::${cat.id}`;
      docCatTableCounts.set(k, (docCatTableCounts.get(k) ?? 0) + 1);
    }
  }

  // Add structural definitions
  const defAnchorCounters = new Map<string, number>();

  for (const doc of parsedDocs) {
    const anchorsForDoc = new Map<string, { anchorId: string; entityKey: string }>();
    docDefAnchors.set(doc.file.relPath, anchorsForDoc);

    for (const cand of doc.candidateDefs) {
      if (config.excludeIds.has(cand.rawId)) continue;
      const cat = matchCandidateCategory(cand);
      if (!cat) continue;

      const entityKey = cat.scope === 'local' ? `${doc.file.relPath}::${cand.rawId}` : cand.rawId;
      const displayId =
        cat.kind === 'wiki' ? cand.rawId.replace(/^\[\[|\]\]$/g, '') : cand.rawId;

      if (cat.scope === 'local') {
        definedLocalKeys.add(entityKey);
        let catSet = localCategoriesByDoc.get(doc.file.relPath);
        if (!catSet) {
          catSet = new Set();
          localCategoriesByDoc.set(doc.file.relPath, catSet);
        }
        catSet.add(cat.id);
      }

      const ent = ensureEntity(
        entityKey,
        displayId,
        cat,
        cat.scope === 'local' ? doc.file.relPath : undefined,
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
        excerptHtml: '',
        anchorId,
        score: computeAuthorityScore(cand, config, sameCatTableCount),
        outgoingKeys: [],
      });
    }
  }

  // Sort each entity's definitions by score desc, then docPath, then line
  for (const ent of entities.values()) {
    ent.definitions.sort(
      (a, b) => b.score - a.score || naturalCompare(a.docPath, b.docPath) || a.line - b.line,
    );
  }

  const matcherCtx: MatcherContext = {
    categories: activeCategories,
    config,
    definedLocalKeys,
    localCategoriesByDoc,
  };

  // 5. Extract all references from safe AST nodes across every document
  const docRefsMap = new Map<string, Map<string, DocRefSummary>>();

  for (const doc of parsedDocs) {
    const lines = doc.file.content.split('\n');
    const refSummaryMap = new Map<string, DocRefSummary>();
    docRefsMap.set(doc.file.relPath, refSummaryMap);

    const recordOccurrence = (
      entityKey: string,
      displayId: string,
      cat: ActiveCategory,
      rawText: string,
      line: number,
      column: number,
    ) => {
      const ent = ensureEntity(
        entityKey,
        displayId,
        cat,
        cat.scope === 'local' ? doc.file.relPath : undefined,
      );

      // Avoid recording a definition's own ID cell on the same line as a "reference" if it's the sole self-occurrence?
      // Wait: keeping occurrences lets "highlight in doc" find every spot; we'll distinguish
      // non-definition references when computing orphan status & backlinks!
      const lineText = lines[line - 1] ?? '';
      const occ: RefOccurrence = {
        entityKey,
        displayId,
        docPath: doc.file.relPath,
        line,
        column,
        rawText,
        snippet: makeSnippet(lineText),
        heading: findEnclosingHeading(doc, line),
      };
      ent.references.push(occ);

      let summary = refSummaryMap.get(entityKey);
      if (!summary) {
        summary = {
          entityKey,
          displayId,
          categoryId: cat.id,
          count: 0,
          lines: [],
        };
        refSummaryMap.set(entityKey, summary);
      }
      summary.count++;
      if (summary.lines[summary.lines.length - 1] !== line) {
        summary.lines.push(line);
      }
    };

    visit(doc.ast, (node) => {
      if (
        node.type === 'code' ||
        node.type === 'html' ||
        node.type === 'definition' ||
        node.type === 'link' ||
        node.type === 'linkReference' ||
        node.type === 'image' ||
        node.type === 'imageReference'
      ) {
        return SKIP;
      }

      const line = node.position?.start?.line ?? 1;
      const baseCol = node.position?.start?.column ?? 1;

      if (node.type === 'inlineCode') {
        const ic = node as InlineCode;
        const m = matchInlineCodeToken(ic.value, doc.file.relPath, matcherCtx);
        if (m) {
          recordOccurrence(m.entityKey, m.displayId, m.category, m.rawText, line, baseCol);
        }
      } else if (node.type === 'text') {
        const txt = node as Text;
        const matches = matchTokensInText(txt.value, doc.file.relPath, matcherCtx);
        for (const m of matches) {
          recordOccurrence(
            m.entityKey,
            m.displayId,
            m.category,
            m.rawText,
            line,
            baseCol + m.start,
          );
        }
      }

      return undefined;
    });
  }

  // 6. Infer parent/child hierarchy (e.g. F-32.9 -> F-32, M2.2 -> M2)
  for (const ent of entities.values()) {
    if (ent.scope === 'local') continue;
    const cat = categoryById.get(ent.categoryId);
    if (!cat || cat.kind === 'doc' || cat.kind === 'bracket' || cat.kind === 'wiki') continue;
    const parentId = inferParentId(ent.key, cat.parentSeparator);
    if (parentId && entities.has(parentId)) {
      ent.parentKey = parentId;
      entities.get(parentId)!.childKeys.push(ent.key);
    }
  }
  for (const ent of entities.values()) {
    ent.childKeys.sort(naturalCompare);
  }

  // 7. Compute outgoing/incoming grounding graph from definition excerpts & diagnostics
  const danglingKeys: string[] = [];
  const orphanKeys: string[] = [];
  const multiDefinedKeys: string[] = [];
  const danglingSet = new Set<string>();

  const excerptAsts = new Map<DefinitionRecord, ReturnType<typeof parseMarkdownAst>>();

  for (const ent of entities.values()) {
    ent.isDangling = ent.definitions.length === 0;
    if (ent.isDangling) {
      danglingKeys.push(ent.key);
      danglingSet.add(ent.key);
    }

    const defDocs = new Set(ent.definitions.map((d) => d.docPath));
    ent.isMultiDefined = ent.scope === 'global' && defDocs.size >= 2;
    if (ent.isMultiDefined) {
      multiDefinedKeys.push(ent.key);
    }

    // Check if entity is referenced anywhere outside its own definition lines
    const defLinesByDoc = new Map<string, Set<number>>();
    for (const d of ent.definitions) {
      let s = defLinesByDoc.get(d.docPath);
      if (!s) {
        s = new Set();
        defLinesByDoc.set(d.docPath, s);
      }
      s.add(d.line);
    }
    const externalRefs = ent.references.filter(
      (r) => !(defLinesByDoc.get(r.docPath)?.has(r.line)),
    );
    ent.isOrphan =
      ent.scope === 'global' &&
      !ent.isDangling &&
      ent.categoryId !== 'docs' &&
      externalRefs.length === 0 &&
      ent.childKeys.length === 0;
    if (ent.isOrphan) {
      orphanKeys.push(ent.key);
    }

    // Compute outgoing grounding refs from definition excerpts (parse once, reuse AST for rendering)
    const outgoingSet = new Set<string>();
    for (const def of ent.definitions) {
      const ast = parseMarkdownAst(def.excerptMd);
      excerptAsts.set(def, ast);
      const outs = extractOutgoingKeysFromAst(ast, def.docPath, ent.key, matcherCtx);
      def.outgoingKeys = outs;
      for (const k of outs) outgoingSet.add(k);
    }
    ent.outgoingKeys = [...outgoingSet].sort(naturalCompare);
  }

  // Populate incomingKeys (reverse of outgoingKeys + definition grounding)
  const incomingSets = new Map<string, Set<string>>();
  for (const ent of entities.values()) {
    for (const targetKey of ent.outgoingKeys) {
      if (!entities.has(targetKey)) continue;
      let set = incomingSets.get(targetKey);
      if (!set) {
        set = new Set();
        incomingSets.set(targetKey, set);
      }
      set.add(ent.key);
    }
  }
  for (const [key, set] of incomingSets) {
    const ent = entities.get(key);
    if (ent) ent.incomingKeys = [...set].sort(naturalCompare);
  }

  // 8. Pre-render definition excerpts to HTML for 0ms hover previews (reusing parsed ASTs)
  for (const ent of entities.values()) {
    for (const def of ent.definitions) {
      const ast = excerptAsts.get(def);
      def.excerptHtml = ast
        ? renderAstToHtml(ast, {
            docPath: def.docPath,
            ctx: matcherCtx,
            danglingKeys: danglingSet,
            indexedDocs: indexedDocSet,
          })
        : renderMarkdownToHtml(def.excerptMd, {
            docPath: def.docPath,
            ctx: matcherCtx,
            danglingKeys: danglingSet,
            indexedDocs: indexedDocSet,
          });
    }
  }

  // 9. Build DocRecords (definedKeys, referenced, backlinks) and render full HTML for each doc
  const docsRecord: Record<string, DocRecord> = {};
  const renderedDocs: Record<string, RenderedDocPayload> = {};
  const absPathByRelPath: Record<string, string> = {};

  // Precompute which global entities are defined in each doc
  const definedByDoc = new Map<string, Set<string>>();
  for (const ent of entities.values()) {
    for (const d of ent.definitions) {
      if (d.kind === 'doc') continue;
      let set = definedByDoc.get(d.docPath);
      if (!set) {
        set = new Set();
        definedByDoc.set(d.docPath, set);
      }
      set.add(ent.key);
    }
  }

  for (const doc of parsedDocs) {
    const definedKeys = [...(definedByDoc.get(doc.file.relPath) ?? [])].sort(naturalCompare);
    const refSummaryMap = docRefsMap.get(doc.file.relPath) ?? new Map();
    const referenced = [...refSummaryMap.values()]
      .filter((r) => r.entityKey !== doc.file.relPath)
      .sort((a, b) => b.count - a.count || naturalCompare(a.displayId, b.displayId));

    // Backlinks: other docs referencing either this doc path OR any entity defined in this doc
    const backlinks: DocBacklink[] = [];
    const seenBacklinkKeys = new Set<string>();
    const targetEntities = new Set<string>([doc.file.relPath, ...definedKeys]);

    for (const targetKey of targetEntities) {
      const targetEnt = entities.get(targetKey);
      if (!targetEnt || targetEnt.scope === 'local') continue;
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
          heading: occ.heading,
        });
      }
    }

    backlinks.sort(
      (a, b) => naturalCompare(a.fromDocPath, b.fromDocPath) || a.line - b.line,
    );

    absPathByRelPath[doc.file.relPath] = doc.file.absPath;

    const sidecar = config.answers.enabled ? loadAnswersSidecar(doc.file.absPath) : null;
    const renderedAnswers = sidecar
      ? renderDocAnswers(
          sidecar,
          isPathWritable(
            doc.file.relPath,
            config.answers.writablePaths,
            doc.file.absPath,
            config.configDir,
          ),
          {
            docPath: doc.file.relPath,
            ctx: matcherCtx,
            danglingKeys: danglingSet,
            indexedDocs: indexedDocSet,
          },
        )
      : undefined;

    const docRecord: DocRecord = {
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
      ...(renderedAnswers ? { answersSummary: renderedAnswers.summary } : {}),
    };
    docsRecord[doc.file.relPath] = docRecord;

    const html = renderAstToHtml(doc.ast, {
      docPath: doc.file.relPath,
      ctx: matcherCtx,
      danglingKeys: danglingSet,
      defAnchors: docDefAnchors.get(doc.file.relPath),
      headings: doc.headings,
      indexedDocs: indexedDocSet,
    });

    renderedDocs[doc.file.relPath] = {
      path: doc.file.relPath,
      html,
      rawMarkdown: doc.file.content,
      doc: docRecord,
      ...(renderedAnswers ? { answers: renderedAnswers } : {}),
    };
  }

  // 10. Summarize categories and overall stats
  const categoryStats = new Map<
    string,
    { entities: number; definitions: number; references: number }
  >();
  for (const cat of activeCategories) {
    categoryStats.set(cat.id, { entities: 0, definitions: 0, references: 0 });
  }

  let totalDefinitions = 0;
  let totalReferences = 0;
  let globalEntityCount = 0;
  let localEntityCount = 0;

  const entitiesObj: Record<string, EntityRecord> = {};
  const sortedEntityKeys = [...entities.keys()].sort(naturalCompare);
  for (const key of sortedEntityKeys) {
    const ent = entities.get(key)!;
    entitiesObj[key] = ent;
    if (ent.scope === 'global') globalEntityCount++;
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

  const categoryRecords: CategoryRecord[] = activeCategories
    .map((cat) => {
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
        referenceCount: st.references,
      };
    })
    .filter((c) => c.entityCount > 0 || !c.autodetected);

  danglingKeys.sort(naturalCompare);
  orphanKeys.sort(naturalCompare);
  multiDefinedKeys.sort(naturalCompare);

  const indexTimeMs = Math.round(performance.now() - startedAt);

  return {
    index: {
      version: 1,
      title: config.title,
      generatedAt: new Date().toISOString(),
      roots: config.roots,
      stats: {
        docCount: parsedDocs.length,
        entityCount: entities.size,
        globalEntityCount,
        localEntityCount,
        definitionCount: totalDefinitions,
        referenceCount: totalReferences,
        categoryCount: categoryRecords.length,
        indexTimeMs,
      },
      categories: categoryRecords,
      entities: entitiesObj,
      docs: docsRecord,
      docOrder: parsedDocs.map((d) => d.file.relPath),
      diagnostics: {
        danglingKeys,
        orphanKeys,
        multiDefinedKeys,
      },
    },
    renderedDocs,
    absPathByRelPath,
  };
}
