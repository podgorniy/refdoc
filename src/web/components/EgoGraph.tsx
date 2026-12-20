import { useMemo } from 'preact/hooks';
import type { EntityRecord, RefdocIndex } from '../../core/types.js';

interface EgoGraphProps {
  index: RefdocIndex;
  focusKey: string;
  onFocusEntity(entityKey: string): void;
  onInspectEntity(entityKey: string): void;
  onJumpToDef(docPath: string, anchorId?: string): void;
  onHoverEntity(entityKey: string, rect: DOMRect, depth: number): void;
  onHoverLeave(depth: number): void;
}

interface PositionedNode {
  key: string;
  label: string;
  sublabel: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  role: 'incoming' | 'focus' | 'outgoing' | 'parent' | 'child';
}

function ellipsize(str: string, max: number): string {
  if (str.length <= max) return str;
  return str.slice(0, max - 1).trimEnd() + '…';
}

export function EgoGraph({
  index,
  focusKey,
  onFocusEntity,
  onInspectEntity,
  onJumpToDef,
  onHoverEntity,
  onHoverLeave,
}: EgoGraphProps) {
  const focus = index.entities[focusKey];
  const catColor = (catId: string) =>
    index.categories.find((c) => c.id === catId)?.color ?? '#3b82f6';

  const layout = useMemo(() => {
    if (!focus) return null;

    // Collect incoming entities (definitions that cite focus) — cap to 14 for readability
    const incomingEnts: EntityRecord[] = [];
    for (const k of focus.incomingKeys) {
      const e = index.entities[k];
      if (e && e.key !== focus.key) incomingEnts.push(e);
    }
    // If no definition-level incoming links, fall back to docs that reference this entity!
    if (incomingEnts.length === 0) {
      const seenDocs = new Set<string>();
      for (const r of focus.references) {
        if (seenDocs.has(r.docPath)) continue;
        seenDocs.add(r.docPath);
        const docEnt = index.entities[r.docPath];
        if (docEnt && docEnt.key !== focus.key) incomingEnts.push(docEnt);
        if (incomingEnts.length >= 12) break;
      }
    }

    const outgoingEnts: EntityRecord[] = [];
    for (const k of focus.outgoingKeys) {
      const e = index.entities[k];
      if (e && e.key !== focus.key) outgoingEnts.push(e);
    }

    const parentEnt = focus.parentKey ? index.entities[focus.parentKey] : undefined;
    const childEnts = focus.childKeys
      .map((k) => index.entities[k])
      .filter((e): e is EntityRecord => Boolean(e))
      .slice(0, 10);

    const maxIn = incomingEnts.slice(0, 14);
    const maxOut = outgoingEnts.slice(0, 14);

    const rowH = 54;
    const colCount = Math.max(maxIn.length, maxOut.length, 3);
    const centerExtra = (parentEnt ? 80 : 0) + (childEnts.length > 0 ? 110 : 0);
    const svgHeight = Math.max(460, colCount * rowH + 100 + centerExtra);
    const svgWidth = 900;

    const nodes: PositionedNode[] = [];
    const edges: { x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean }[] = [];

    const centerX = svgWidth / 2;
    const centerY = svgHeight / 2 - (childEnts.length > 0 ? 30 : 0);
    const focusW = 190;
    const focusH = 54;

    nodes.push({
      key: focus.key,
      label: focus.displayId,
      sublabel: focus.definitions[0]?.title
        ? ellipsize(focus.definitions[0].title, 25)
        : `${focus.references.length} refs`,
      color: catColor(focus.categoryId),
      x: centerX - focusW / 2,
      y: centerY - focusH / 2,
      w: focusW,
      h: focusH,
      role: 'focus',
    });

    // Parent node above center
    if (parentEnt) {
      const pw = 160;
      const ph = 42;
      const px = centerX - pw / 2;
      const py = centerY - focusH / 2 - 84;
      nodes.push({
        key: parentEnt.key,
        label: parentEnt.displayId,
        sublabel: 'parent',
        color: catColor(parentEnt.categoryId),
        x: px,
        y: py,
        w: pw,
        h: ph,
        role: 'parent',
      });
      edges.push({
        x1: centerX,
        y1: py + ph,
        x2: centerX,
        y2: centerY - focusH / 2,
        color: catColor(parentEnt.categoryId),
        dashed: true,
      });
    }

    // Incoming nodes (left column)
    const inStartY = centerY - ((maxIn.length - 1) * rowH) / 2;
    maxIn.forEach((e, i) => {
      const nw = 185;
      const nh = 40;
      const nx = 36;
      const ny = Math.max(24, inStartY + i * rowH - nh / 2);
      const col = catColor(e.categoryId);
      nodes.push({
        key: e.key,
        label: e.displayId.length > 22 ? '…' + e.displayId.slice(-21) : e.displayId,
        sublabel: e.definitions[0]?.title
          ? ellipsize(e.definitions[0].title, 24)
          : `${e.references.length} refs`,
        color: col,
        x: nx,
        y: ny,
        w: nw,
        h: nh,
        role: 'incoming',
      });
      edges.push({
        x1: nx + nw,
        y1: ny + nh / 2,
        x2: centerX - focusW / 2,
        y2: centerY,
        color: col,
      });
    });

    // Outgoing nodes (right column)
    const outStartY = centerY - ((maxOut.length - 1) * rowH) / 2;
    maxOut.forEach((e, i) => {
      const nw = 185;
      const nh = 40;
      const nx = svgWidth - nw - 36;
      const ny = Math.max(24, outStartY + i * rowH - nh / 2);
      const col = catColor(e.categoryId);
      nodes.push({
        key: e.key,
        label: e.displayId.length > 22 ? '…' + e.displayId.slice(-21) : e.displayId,
        sublabel: e.definitions[0]?.title
          ? ellipsize(e.definitions[0].title, 24)
          : `${e.references.length} refs`,
        color: col,
        x: nx,
        y: ny,
        w: nw,
        h: nh,
        role: 'outgoing',
      });
      edges.push({
        x1: centerX + focusW / 2,
        y1: centerY,
        x2: nx,
        y2: ny + nh / 2,
        color: col,
      });
    });

    // Child nodes below center
    if (childEnts.length > 0) {
      const cw = 96;
      const ch = 34;
      const gap = 8;
      const totalW = childEnts.length * cw + (childEnts.length - 1) * gap;
      const startX = Math.max(24, centerX - totalW / 2);
      const cy = centerY + focusH / 2 + 64;
      childEnts.forEach((e, i) => {
        const cx = startX + i * (cw + gap);
        const col = catColor(e.categoryId);
        nodes.push({
          key: e.key,
          label: e.displayId,
          sublabel: '',
          color: col,
          x: cx,
          y: cy,
          w: cw,
          h: ch,
          role: 'child',
        });
        edges.push({
          x1: centerX,
          y1: centerY + focusH / 2,
          x2: cx + cw / 2,
          y2: cy,
          color: col,
          dashed: true,
        });
      });
    }

    return {
      svgWidth,
      svgHeight,
      nodes,
      edges,
      totalIn: focus.incomingKeys.length,
      totalOut: focus.outgoingKeys.length,
      totalChildren: focus.childKeys.length,
    };
  }, [focus, index]);

  if (!focus || !layout) {
    return (
      <div class="empty-state">
        Select any ID to explore its grounding & citation graph.
      </div>
    );
  }

  return (
    <div class="graph-page">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          marginBottom: '12px',
          flexWrap: 'wrap',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
          Grounding Graph: <code style={{ color: catColor(focus.categoryId) }}>{focus.displayId}</code>
        </h1>
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
          Left: cited by ({layout.totalIn}) · Right: grounded in ({layout.totalOut})
          {layout.totalChildren > 0 ? ` · Below: sub-IDs (${layout.totalChildren})` : ''}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
          <button class="mini-btn primary" onClick={() => onInspectEntity(focus.key)}>
            Pin Card
          </button>
          {focus.definitions[0] && (
            <button
              class="mini-btn"
              onClick={() =>
                onJumpToDef(focus.definitions[0].docPath, focus.definitions[0].anchorId)
              }
            >
              Jump to Source ↗
            </button>
          )}
        </div>
      </div>

      <div class="graph-canvas-wrap">
        <svg
          class="graph-svg"
          viewBox={`0 0 ${layout.svgWidth} ${layout.svgHeight}`}
          height={layout.svgHeight}
        >
          {/* Column headers */}
          <text x="36" y="18" font-size="11" font-weight="700" fill="var(--text-faint)">
            INCOMING / CITED BY
          </text>
          <text
            x={layout.svgWidth / 2}
            y="18"
            text-anchor="middle"
            font-size="11"
            font-weight="700"
            fill="var(--text-faint)"
          >
            FOCUSED ID
          </text>
          <text
            x={layout.svgWidth - 36}
            y="18"
            text-anchor="end"
            font-size="11"
            font-weight="700"
            fill="var(--text-faint)"
          >
            OUTGOING / GROUNDING
          </text>

          {/* Curved edges */}
          {layout.edges.map((e, idx) => {
            const mx = (e.x1 + e.x2) / 2;
            const d = `M ${e.x1} ${e.y1} C ${mx} ${e.y1}, ${mx} ${e.y2}, ${e.x2} ${e.y2}`;
            return (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke={e.color}
                stroke-opacity="0.42"
                stroke-width={e.dashed ? '1.3' : '1.6'}
                stroke-dasharray={e.dashed ? '4 3' : undefined}
              />
            );
          })}

          {/* Nodes */}
          {layout.nodes.map((n) => (
            <g
              key={`${n.role}:${n.key}`}
              class="graph-node"
              transform={`translate(${n.x}, ${n.y})`}
              onClick={() => {
                if (n.key === focus.key) onInspectEntity(n.key);
                else {
                  onFocusEntity(n.key);
                  onInspectEntity(n.key);
                }
              }}
              onMouseEnter={(ev) =>
                onHoverEntity(n.key, (ev.currentTarget as unknown as Element).getBoundingClientRect(), 0)
              }
              onMouseLeave={() => onHoverLeave(0)}
            >
              <rect
                width={n.w}
                height={n.h}
                rx="8"
                fill={n.role === 'focus' ? 'var(--bg-elevated)' : 'var(--bg)'}
                stroke={n.color}
                stroke-width={n.role === 'focus' ? '2.4' : '1.3'}
              />
              <text
                x={n.w / 2}
                y={n.sublabel ? n.h / 2 - 3 : n.h / 2 + 4}
                text-anchor="middle"
                font-size={n.role === 'focus' ? '13.5' : '12'}
                font-weight="700"
                font-family="var(--font-mono)"
                fill={n.color}
              >
                {n.label}
              </text>
              {n.sublabel && (
                <text
                  x={n.w / 2}
                  y={n.h / 2 + 13}
                  text-anchor="middle"
                  font-size="10.5"
                  fill="var(--text-muted)"
                >
                  {n.sublabel}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
