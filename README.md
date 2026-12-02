# JBase

Single-file Feishu/Lark-style multi-dimensional database (`.j-base`) inside Obsidian.

> Desktop only (`isDesktopOnly: true`). Automatically adapts to Obsidian's UI language (English and Simplified Chinese).

![JBase Grid View](assets/jbase-grid.png)

![JBase Kanban View](assets/jbase-kanban.png)

## Features

- **Single-file multi-table container (`.j-base`)**: Store multiple related tables, views, field definitions, and records in one local `.j-base` file in your vault.
- **Multiple views**:
  - **Grid View**: Inline cell editing, drag-to-reorder rows, resizable columns, configurable row heights (`Low` / `Medium` / `High` / `Extra High`), and field summaries.
  - **Kanban View**: Group records by single-select or status fields with drag-and-drop cards.
  - **Dashboard / Chart View**: Visualize summaries and distributions from your table records.
- **Rich field types**: Text, Number, Currency, Progress, Rating, Single Select, Multi Select, Checkbox, Date, URL, Link, Created Time, and Last Modified Time.
- **Filtering, sorting, grouping & conditional colors**: Per-view or table-wide rules for filters, multi-column sorting, grouping, and row/cell color highlights.
- **Import & Export**:
  - Import tables from Feishu/Lark Bitable snapshots.
  - Export the active table to **CSV** (UTF-8 BOM, RFC 4180 compliant) or **Markdown** pipe tables right into your vault.

## Commands

- **Create new database**: Create a new `.j-base` file in the current folder.
- **Import Feishu Bitable**: Import data into a `.j-base` database.
- **Export current table to CSV**: Save the active table view as a `.csv` file in the same directory.
- **Export current table to Markdown**: Save the active table view as a `.md` file in the same directory.

## Data Storage & Portability

- `.j-base` files live directly inside your Obsidian vault alongside your Markdown notes, stored as plain structured container data with no cloud lock-in.
- View collapse state is stored per-vault via Obsidian's `app.loadLocalStorage` / `app.saveLocalStorage`.
- Every table can be exported to standard `.csv` or `.md` at any time.

## Installation

### From Obsidian Community Plugins (once listed)

1. Open **Settings → Community plugins → Browse**.
2. Search for **JBase**, click **Install**, and enable it.

### Via BRAT

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Add beta plugin `https://github.com/JacoryCYJin/obsidian-jbase`.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/JacoryCYJin/obsidian-jbase/releases).
2. Place them in `<vault>/.obsidian/plugins/jbase/` and reload Obsidian.

## Development

```bash
npm install
npm run build   # Production minified build to dist/
npm test        # Compliance checks and unit tests
```

## License

[MIT](LICENSE)
