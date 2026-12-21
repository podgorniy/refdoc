# refdoc

Cross-referenced markdown documentation indexer and interactive web explorer.

Point `refdoc` at one or more markdown folders and it automatically detects ID conventions (`F-32.9`, `S-05`, `M2.2`, `[model]`, `ADR-001`, `[[wikilinks]]`, document paths, and custom patterns), builds a full cross-reference & grounding graph, and launches an explorable local web UI.

## Screenshots

### Document Reader, Categorized IDs & Pinned Reference Stack
Browse autodetected ID categories on the left, jump straight to highlighted definitions in the rendered doc, and keep multiple references open with a grounding trail on the right.

![Document reader with categorized ID sidebar and pinned reference stack](screenshots/Screenshot%202026-12-20%20at%2014.56.46.png)

### Interactive Grounding Graph
Visualize incoming citations, child sub-IDs, and outgoing grounding concepts for any ID.

![Interactive grounding graph for milestone M3](screenshots/Screenshot%202026-12-20%20at%2014.56.55.png)

### Recursive Hover Previews (L1 → L2 → L3)
Hover any ID to preview its definition, then hover IDs inside the preview (`[kind]` → `[entry]` → `[model]`) to dig deeper without losing your place.

![Recursive chained hover previews across concepts](screenshots/Screenshot%202026-12-20%20at%2014.57.06.png)

## Quick Start

Run directly from GitHub via `npx`:

```bash
npx podgorniy/refdoc ./docs ./backstage
```

Or with explicit GitHub prefix:

```bash
npx github:podgorniy/refdoc ./docs ./backstage
```

## CLI Commands

```bash
# Index one or more paths and start the local web UI (with live reload)
refdoc [paths...] [--port 4173] [--no-open] [--no-watch] [--config refdoc.config.json]

# Launch directly to a specific document, ID (definition + pinned card), or view
refdoc ./docs ./backstage --doc docs/features.md
refdoc ./docs ./backstage --id F-32.9
refdoc ./docs ./backstage --id F-38 --id "[derivation]"
refdoc ./docs ./backstage --id M3 --view graph

# When a refdoc server is already running, navigate its open browser UI live
refdoc --id F-32.9
refdoc --id M3 --view graph
refdoc --doc docs/model.md

# Print a CLI summary of autodetected ID categories, counts, and diagnostics
refdoc inspect [paths...] [--json]

# Export a standalone static site (GitHub Pages / offline sharing)
refdoc build [paths...] --out ./refdoc-site

# Generate a starter refdoc.config.json
refdoc init [paths...]
```

## Features

- **Zero-config ID autodetection** — discovers dashed IDs (`F-32.9`, `S-05`, `ADR-001`), compact IDs (`M2.2`, `M4`), bracketed glossary terms (`` `[model]` ``, `` `[entry]`s ``), `[[wikilinks]]`, and document path mentions (`docs/model.md`).
- **Markdown-safe AST parsing** — powered by `remark` + `remark-gfm`, so markdown links (`[text](url)`), reference links (`[foo][bar]`), URL fragments (`#L393-L396`), checkboxes (`- [x]`), footnotes, and fenced code blocks are never corrupted or falsely linked.
- **Global vs. document-local scoping** — IDs redefined independently across many review/meeting notes (like `B1`, `R1`) automatically resolve within their own file without polluting the global catalog.
- **Hierarchical IDs** — dotted IDs (`F-32.9` → `F-32`, `M2.2` → `M2`) automatically link parents and children with natural numeric sorting.
- **Recursive hover previews** — hover any ID to preview its formatted definition; hover IDs *inside* the preview to dig deeper through chained popovers.
- **Multi-reference stack & grounding trail** — keep multiple references open simultaneously, pin cards, follow grounding breadcrumbs, and inspect usages/backlinks.
- **Category Explorer Matrix, Grounding Ego-Graph, `⌘K` Command Palette, Occurrence Highlighter, & Doc Diagnostics** (undefined/dangling, orphan, and multi-defined IDs).
- **Optional Stateful Sidecar Q&A (`<stem>.answers.json`)** — place a v1 `.answers.json` sidecar next to any markdown file to render interactive Yes/No, single-choice, and multi-select questions (with full cross-reference hover previews inside prompts and options) both inline and in the right-hand `Questions` tab. Write-back is strictly opt-in via `answers.writablePaths` or `--writable <prefix>`.

## Custom Configuration (`refdoc.config.json`)

Place a `refdoc.config.json` (or `.refdocrc.json`) in your project root, or pass `--config <file>`:

```json
{
  "title": "My Project Docs",
  "roots": ["./docs", "./backstage"],
  "ignore": ["**/archive/**"],
  "autodetect": {
    "dashed": true,
    "compact": true,
    "bracketed": true,
    "wikilinks": true,
    "docPaths": true,
    "localIds": true
  },
  "excludeIds": ["SHA-256", "UTF-8"],
  "authorityPaths": ["docs/model.md", "docs/glossary.md", "docs/features.md", "docs/"],
  "categories": [
    {
      "id": "adr",
      "label": "Architecture Decisions",
      "pattern": "\\bADR-\\d{3,4}\\b",
      "color": "#8b5cf6",
      "scope": "global"
    }
  ],
  "answers": {
    "enabled": true,
    "writablePaths": ["open/"]
  }
}
```
