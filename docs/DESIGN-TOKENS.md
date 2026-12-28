# GeoPulse design tokens

All tokens live in `src/styles/tokens.css` and are used by `src/styles/app.css`. GeoPulse keeps its own colours, dark theme and amber accent; only IBM Carbon's grid and spacing principles are adopted, not its components or IBM Plex.

## Typography

Font stack: `"Avenir", "Avenir Next", "Montserrat", system-ui, -apple-system, "Segoe UI", sans-serif`.
Avenir is used where the visitor's device has it (macOS and iOS). No font files are downloaded or redistributed, so Windows and Android show Montserrat if installed, otherwise the system UI face. Map labels stay in the basemap's own font (Noto Sans from OpenFreeMap), which cannot be changed.

| Token | Size / line height | Weight | Used for |
| --- | --- | --- | --- |
| `--type-display` | 40 / 48 px | Heavy 800 | KPI numbers, launcher title, big counts |
| `--type-h1` | 32 / 40 px | Heavy 800 | Screen titles |
| `--type-h2` | 24 / 32 px | Heavy 800 | Panel and sheet titles |
| `--type-h3` | 20 / 28 px | Heavy 800 | Sub-panels |
| `--type-h4` | 16 / 24 px | Heavy 800 | Section titles (timeline, crash context) |
| `--type-body-lg` | 16 / 24 px | Book 400 | Lead text |
| `--type-body` | 14 / 20 px | Book 400 | Body, notes |
| `--type-label` | 14 / 20 px | Medium 500 | Form labels |
| `--type-caption` | 12 / 16 px | Book or Medium | Metadata, captions, small labels |

Weights: `--fw-book` 400, `--fw-medium` 500, `--fw-heavy` 800. Tabular numerals are on for the whole app. Uppercase labels and wide letter spacing were removed.

## Spacing (Carbon scale, 8px grid)

| Token | Value | Typical use |
| --- | --- | --- |
| `--spacing-01` | 2px | Hairline offsets |
| `--spacing-02` | 4px | Related metadata |
| `--spacing-03` | 8px | Icon to label, badge padding |
| `--spacing-04` | 12px | Compact padding |
| `--spacing-05` | 16px | Form fields, card padding, mobile margins |
| `--spacing-06` | 24px | Card padding, section separation |
| `--spacing-07` | 32px | Section separation, desktop margins, standard gutter |
| `--spacing-08` | 40px | Large sections |
| `--spacing-09` | 48px | Major desktop sections |
| `--spacing-10` to `--spacing-13` | 64, 80, 96, 160px | Page-level space |

Every padding, margin and gap in `app.css` now uses these tokens (values snapped to the nearest step). Older aliases `--s-1` to `--s-8` point at the same scale.

## Layout grid

`--grid-gutter` 32px, `--grid-gutter-condensed` 16px, `--margin-mobile` 16px, `--margin-desktop` 32px. Columns follow Carbon's 4 (mobile), 8 (tablet) and 16 (desktop) structure where a layout is a grid; full-bleed maps and their controls are left as they are.

## Before and after

Screenshots of seven screens before (live site before the pass) and after are in `docs/design-review/` (`*-before.png`, `*-after.png`): launcher, Intelligence overview, Safety Map, Community observations, Navigate map (mobile), Civic (mobile) and Journey (tablet).
