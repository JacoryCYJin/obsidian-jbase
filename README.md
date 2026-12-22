# JBase

Single-file Feishu/Lark-style multi-dimensional database (`.j-base`) for Obsidian.

**English** · [简体中文](README.zh-CN.md)

> Desktop only (`isDesktopOnly: true`). Automatically follows Obsidian's UI language (English and Simplified Chinese).

![JBase grid view](assets/jbase-grid.png)

## What it is

One `.j-base` file holds several related tables, their views, field definitions and records. It lives inside your vault next to your notes, needs no server, and can be exported to CSV or Markdown at any time.

![JBase timeline view](assets/jbase-gantt.png)

## Five views

| View | What it is for | Highlights |
| --- | --- | --- |
| **Grid** | Day-to-day editing | Inline cell editing, drag-to-reorder rows, resizable columns, four row heights (`Low` / `Medium` / `High` / `Extra High`), per-field summaries |
| **Timeline** | Scheduling | Multi-color duration bars, day/week/month/quarter/year zoom, today line, drag a bar to reschedule, drag its edge to change the end date |
| **Board** | Status flow | Columns from a single select or status field, drag cards between columns, adjustable card density |
| **Calendar** | Deadlines | Month grid, status-colored event bars, today marker, undated tray |
| **Dashboard** | Reporting | Bar and line charts, free 12-column layout, drag and resize cards |

![JBase board view](assets/jbase-kanban.png)

![JBase calendar view](assets/jbase-calendar.png)

![JBase dashboard view](assets/jbase-dashboard.png)

## Fields

Text, Number, Currency, Progress, Rating, Single Select, Multi Select, Checkbox, Date, URL, Link, Created Time and Last Modified Time.

- **Attachments** are stored as a dedicated field type: files are copied into the vault, shown as a gallery, and re-pointed automatically when a note or the attachment folder moves.
- **Created / modified time** fields are read-only and maintained by the plugin.
- **Links** relate records inside the same table; **currency** uses a per-field symbol and precision; **progress** supports a custom start and target.

## Structure and rules

- **Sub-items** — a record can own child records, up to four levels, with expand/collapse and parent-child ordering.
- **Grouping** — group by one or more fields, collapse groups, and keep a summary row per group.
- **Sorting** — multi-column sort with an explicit priority order.
- **Filtering** — combine conditions with `all` / `any`, including date and numeric comparisons.
- **Conditional color** — color a whole row, a whole column or a single cell from rules.
- **Global rules** — the first view can publish filters, sorts, groups, colors and row height to every other view, so a base behaves consistently until a view opts out.
- **Seven accents** — Klein Blue, Cinnabar Red, Sunset Orange, Ochre Yellow, Turquoise Green, Iris Purple and Graphite Gray, applied to the whole base.

## Performance

- **Partial refresh** — a cell edit repaints only the affected record instead of the whole grid.
- **Virtual scrolling** — only the rows inside the viewport are mounted, so thousand-row tables stay responsive.

## Export

- **CSV** — RFC 4180 compliant, UTF-8 with BOM so Excel opens Chinese text correctly.
- **Markdown** — GitHub pipe tables with escaped pipes, ready to paste into a note.

Both commands export the *active* table exactly as the current view renders it.

## Commands

- **Create new database** — create a `.j-base` file in the current folder.
- **Export current table to CSV** — write a `.csv` next to the database.
- **Export current table to Markdown** — write a `.md` next to the database.

## Data and portability

- Everything is stored in the `.j-base` file itself: tables, views, field schemas, records and dashboards. There is no cloud dependency and no hidden index.
- Collapse state is kept per vault through Obsidian's own `app.loadLocalStorage` / `app.saveLocalStorage`.
- Any table can be exported to standard `.csv` or `.md` at any time, so the data is never locked in.

## Installation

### From Obsidian Community Plugins (once listed)

1. Open **Settings → Community plugins → Browse**.
2. Search for **JBase**, click **Install**, and enable it.

### Via BRAT

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Add beta plugin `https://github.com/JacoryCYJin/obsidian-jbase`.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/JacoryCYJin/obsidian-jbase/releases).
2. Place them in `<vault>/.obsidian/plugins/jbase/` and reload Obsidian.

## Development

```bash
npm install
npm run build   # production build to dist/
npm test        # compliance checks and unit tests
```

## License

[MITNC-1.0](LICENSE)
