import { useMemo, useState } from 'preact/hooks';
import type { CategoryRecord, EntityRecord, RefdocIndex } from '../../core/types.js';
import { naturalCompare } from '../../core/utils.js';
import { isNewTabModifier, type ModifierEventLike } from '../interactions.js';

interface SidebarProps {
  index: RefdocIndex;
  activeDocPath: string;
  activeEntityKey?: string;
  width?: number;
  onSelectDoc(docPath: string): void;
  onOpenDocInNewTab(docPath: string): void;
  onClickEntity(entityKey: string, ev?: ModifierEventLike): void;
  onOpenCategoryMatrix(categoryId: string): void;
  onOpenDiagnostics(): void;
  onHoverEntity(entityKey: string, anchorRect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}

interface TreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildFileTree(docPaths: string[]): TreeNode[] {
  const root: TreeNode = { name: '', fullPath: '', isDir: true, children: [] };

  for (const p of docPaths) {
    const parts = p.split('/');
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isDir = i < parts.length - 1;
      const fullPath = parts.slice(0, i + 1).join('/');
      let child = cur.children.find((c) => c.name === part && c.isDir === isDir);
      if (!child) {
        child = { name: part, fullPath, isDir, children: [] };
        cur.children.push(child);
      }
      cur = child;
    }
  }

  function sortTree(nodes: TreeNode[]): TreeNode[] {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return naturalCompare(a.name, b.name);
    });
    for (const n of nodes) {
      if (n.isDir) sortTree(n.children);
    }
    return nodes;
  }

  return sortTree(root.children);
}

export function Sidebar({
  index,
  activeDocPath,
  activeEntityKey,
  width,
  onSelectDoc,
  onOpenDocInNewTab,
  onClickEntity,
  onOpenCategoryMatrix,
  onOpenDiagnostics,
  onHoverEntity,
  onHoverLeave,
}: SidebarProps) {
  const [tab, setTab] = useState<'files' | 'ids'>('files');
  const [fileFilter, setFileFilter] = useState('');
  const [onlyQa, setOnlyQa] = useState(false);
  const [idFilter, setIdFilter] = useState('');
  const [idSort, setIdSort] = useState<'id' | 'refs' | 'dangling'>('id');
  const [showLocal, setShowLocal] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(() => new Set(['docs']));
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());

  const catColorMap = useMemo(() => {
    const map = new Map<string, CategoryRecord>();
    for (const c of index.categories) map.set(c.id, c);
    return map;
  }, [index.categories]);

  const qaDocStats = useMemo(() => {
    let total = 0;
    let pending = 0;
    for (const p of index.docOrder) {
      const s = index.docs[p]?.answersSummary;
      if (!s) continue;
      total++;
      if (s.status === 'open' || s.status === 'draft') pending++;
    }
    return { total, pending };
  }, [index.docOrder, index.docs]);

  const filteredDocs = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    return index.docOrder.filter((p) => {
      const d = index.docs[p];
      if (onlyQa && !d?.answersSummary) return false;
      if (!q) return true;
      return p.toLowerCase().includes(q) || (d?.title.toLowerCase().includes(q) ?? false);
    });
  }, [index.docOrder, index.docs, fileFilter, onlyQa]);

  const fileTree = useMemo(() => buildFileTree(filteredDocs), [filteredDocs]);

  const toggleFolder = (pathKey: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(pathKey)) next.delete(pathKey);
      else next.add(pathKey);
      return next;
    });
  };

  const toggleCat = (catId: string) => {
    setCollapsedCats((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const toggleParent = (key: string, ev: MouseEvent) => {
    ev.stopPropagation();
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const globalCategories = useMemo(
    () => index.categories.filter((c) => c.scope === 'global'),
    [index.categories],
  );
  const localCategories = useMemo(
    () => index.categories.filter((c) => c.scope === 'local'),
    [index.categories],
  );

  const entitiesByCategory = useMemo(() => {
    const map = new Map<string, EntityRecord[]>();
    const q = idFilter.trim().toLowerCase();

    for (const ent of Object.values(index.entities)) {
      if (q) {
        const defTitle = ent.definitions[0]?.title ?? '';
        const match =
          ent.displayId.toLowerCase().includes(q) ||
          defTitle.toLowerCase().includes(q) ||
          (ent.localDocPath?.toLowerCase().includes(q) ?? false);
        if (!match) continue;
      }
      if (idSort === 'dangling' && !ent.isDangling) continue;

      const list = map.get(ent.categoryId) ?? [];
      list.push(ent);
      map.set(ent.categoryId, list);
    }

    for (const list of map.values()) {
      list.sort((a, b) => {
        if (idSort === 'refs') {
          return b.references.length - a.references.length || naturalCompare(a.displayId, b.displayId);
        }
        return naturalCompare(a.displayId, b.displayId);
      });
    }
    return map;
  }, [index.entities, idFilter, idSort]);

  const renderTree = (nodes: TreeNode[]) => {
    return nodes.map((node) => {
      if (node.isDir) {
        const collapsed = !fileFilter && !onlyQa && collapsedFolders.has(node.fullPath);
        return (
          <div key={node.fullPath}>
            <button
              class="tree-folder-btn"
              onClick={() => toggleFolder(node.fullPath)}
              title={node.fullPath}
            >
              <span class="expand-caret">{collapsed ? '▸' : '▾'}</span>
              <span class="tree-folder-name">{node.name}</span>
            </button>
            {!collapsed && <div class="tree-children">{renderTree(node.children)}</div>}
          </div>
        );
      }

      const doc = index.docs[node.fullPath];
      const active = node.fullPath === activeDocPath;
      return (
        <button
          key={node.fullPath}
          class={`tree-file-btn ${active ? 'active' : ''}`}
          onClick={(e) => {
            if (isNewTabModifier(e)) {
              onOpenDocInNewTab(node.fullPath);
            } else {
              onSelectDoc(node.fullPath);
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onOpenDocInNewTab(node.fullPath);
            }
          }}
          title={`${node.fullPath}\n${doc?.title ?? ''}`}
        >
          <span class="tree-file-name">{node.name}</span>
          {doc?.answersSummary && (
            <span
              class={`tree-qa-badge tree-qa-${doc.answersSummary.status}`}
              title={`Q&A: ${doc.answersSummary.status} (${doc.answersSummary.answeredCount}/${doc.answersSummary.totalCount})`}
            >
              {doc.answersSummary.status === 'open' || doc.answersSummary.status === 'draft'
                ? `${doc.answersSummary.totalCount}?`
                : '✓'}
            </span>
          )}
          {doc && (doc.definedKeys.length > 0 || doc.referenced.length > 0) && (
            <span class="tree-counts" title="Defined / Referenced IDs">
              {doc.definedKeys.length > 0 ? `${doc.definedKeys.length}d` : ''}
              {doc.definedKeys.length > 0 && doc.referenced.length > 0 ? '·' : ''}
              {doc.referenced.length > 0 ? `${doc.referenced.length}r` : ''}
            </span>
          )}
        </button>
      );
    });
  };

  const renderEntityRow = (ent: EntityRecord, color: string, indent = 0) => {
    const hasChildren = ent.childKeys.length > 0 && !idFilter && idSort === 'id';
    const isExpanded = expandedParents.has(ent.key);
    const title = ent.definitions[0]?.title || (ent.isDangling ? 'undefined' : '');

    return (
      <div key={ent.key} style={indent > 0 ? { paddingLeft: `${indent * 14}px` } : undefined}>
        <div
          class={`entity-row ${activeEntityKey === ent.key ? 'selected' : ''}`}
          onMouseDown={(e) => {
            if (e.shiftKey) e.preventDefault();
          }}
          onClick={(e) => onClickEntity(ent.key, e)}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onClickEntity(ent.key, e);
            }
          }}
          onMouseEnter={(e) => {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            onHoverEntity(ent.key, rect, 0);
          }}
          onMouseLeave={() => onHoverLeave(0)}
          title={`${ent.displayId}${title ? ' — ' + title : ''}`}
        >
          {hasChildren ? (
            <button
              class="expand-caret"
              onClick={(e) => toggleParent(ent.key, e)}
              aria-label="Toggle sub-IDs"
            >
              {isExpanded ? '▾' : '▸'}
            </button>
          ) : (
            <span class="expand-caret" />
          )}
          <span
            class="entity-id-label"
            style={{ color, textDecoration: ent.isDangling ? 'underline dotted' : undefined }}
          >
            {ent.displayId}
          </span>
          <span class="entity-title-preview">
            {ent.scope === 'local' && ent.localDocPath
              ? ent.localDocPath.split('/').pop()
              : title}
          </span>
          <span class="entity-ref-count">{ent.references.length}</span>
        </div>
        {hasChildren &&
          isExpanded &&
          ent.childKeys.map((ck) => {
            const child = index.entities[ck];
            return child ? renderEntityRow(child, color, indent + 1) : null;
          })}
      </div>
    );
  };

  const renderCategoryList = (cats: CategoryRecord[]) =>
    cats.map((cat) => {
      const allInCat = entitiesByCategory.get(cat.id) ?? [];
      if (idFilter && allInCat.length === 0) return null;
      const isCollapsed = !idFilter && collapsedCats.has(cat.id);

      // When showing tree view (no filter & sorted by ID), hide child entities at top level
      const topLevel =
        !idFilter && idSort === 'id'
          ? allInCat.filter((e) => !e.parentKey || !index.entities[e.parentKey])
          : allInCat;

      return (
        <div class="cat-group" key={cat.id}>
          <div class="cat-header">
            <span
              class="expand-caret"
              style={{ cursor: 'pointer' }}
              onClick={() => toggleCat(cat.id)}
            >
              {isCollapsed ? '▸' : '▾'}
            </span>
            <span class="cat-dot" style={{ background: cat.color }} />
            <span class="cat-label" onClick={() => toggleCat(cat.id)} title={cat.patternSource}>
              {cat.label}
            </span>
            <span class="badge-count">{allInCat.length}</span>
            <button
              class="cat-matrix-btn"
              onClick={() => onOpenCategoryMatrix(cat.id)}
              title={`Open full matrix for ${cat.label}`}
            >
              Matrix ↗
            </button>
          </div>
          {!isCollapsed && (
            <div style={{ paddingLeft: '4px' }}>
              {topLevel.slice(0, 250).map((ent) => renderEntityRow(ent, cat.color))}
              {topLevel.length > 250 && (
                <button
                  class="mini-btn"
                  style={{ margin: '6px 8px', width: 'calc(100% - 16px)' }}
                  onClick={() => onOpenCategoryMatrix(cat.id)}
                >
                  View all {topLevel.length} in Matrix…
                </button>
              )}
            </div>
          )}
        </div>
      );
    });

  const diagCount = index.diagnostics.danglingKeys.length;

  return (
    <aside class="left-sidebar" style={width ? { width: `${width}px` } : undefined}>
      <div class="panel-tabs">
        <button
          class={`panel-tab ${tab === 'files' ? 'active' : ''}`}
          onClick={() => setTab('files')}
        >
          Files <span class="badge-count">{index.stats.docCount}</span>
        </button>
        <button
          class={`panel-tab ${tab === 'ids' ? 'active' : ''}`}
          onClick={() => setTab('ids')}
        >
          IDs <span class="badge-count">{index.stats.globalEntityCount}</span>
        </button>
      </div>

      {tab === 'files' ? (
        <>
          <div class="panel-search">
            <input
              type="search"
              placeholder="Filter files..."
              value={fileFilter}
              onInput={(e) => setFileFilter((e.target as HTMLInputElement).value)}
            />
            {qaDocStats.total > 0 && (
              <button
                type="button"
                class={`mini-btn ${onlyQa ? 'primary' : ''}`}
                onClick={() => setOnlyQa((v) => !v)}
                title="Show only documents with Q&A sidecars"
              >
                Q&A {qaDocStats.pending > 0 ? `(${qaDocStats.pending})` : `(${qaDocStats.total})`}
              </button>
            )}
          </div>
          <div class="panel-scroll">
            {fileTree.length > 0 ? (
              renderTree(fileTree)
            ) : (
              <div class="empty-state">No matching files</div>
            )}
          </div>
        </>
      ) : (
        <>
          <div class="panel-search">
            <input
              type="search"
              placeholder="Filter IDs or titles..."
              value={idFilter}
              onInput={(e) => setIdFilter((e.target as HTMLInputElement).value)}
            />
            <select
              value={idSort}
              onChange={(e) =>
                setIdSort((e.target as HTMLSelectElement).value as 'id' | 'refs' | 'dangling')
              }
              title="Sort IDs"
            >
              <option value="id">By ID</option>
              <option value="refs">Most cited</option>
              <option value="dangling">Undefined</option>
            </select>
          </div>
          <div class="panel-scroll">
            {renderCategoryList(globalCategories)}

            {localCategories.length > 0 && (
              <div class="local-toggle-bar">
                <span>
                  Document-local IDs ({index.stats.localEntityCount})
                </span>
                <button
                  class="mini-btn"
                  onClick={() => setShowLocal((v) => !v)}
                >
                  {showLocal ? 'Hide' : 'Show'}
                </button>
              </div>
            )}
            {showLocal && renderCategoryList(localCategories)}

            {diagCount > 0 && (
              <div class="local-toggle-bar">
                <span style={{ color: 'var(--warn)' }}>
                  {diagCount} undefined ID{diagCount === 1 ? '' : 's'}
                </span>
                <button class="mini-btn" onClick={onOpenDiagnostics}>
                  Diagnostics
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
