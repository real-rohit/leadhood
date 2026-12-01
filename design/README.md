# Design tokens

`design/tokens.json` is the single source for every color, shadow, radius and font in the
web app (including the landing page) and the Flutter app.

## Changing the design

```bash
# 1. edit design/tokens.json
# 2. regenerate (from frontend/)
npm run tokens:gen
```

That's it. The generator (`scripts/gen-design-tokens.mjs`, plain Node) writes:

| File | Used by |
| --- | --- |
| `frontend/src/theme/tokens.generated.ts` | Mantine theme (`providers/index.tsx`), `cssVar.*` / `color.*` in TSX |
| `frontend/src/theme/tokens.generated.css` | `:root` CSS variables, imported by `globals.css` |
| `mobile/lib/core/theme/tokens.g.dart` | `AppTokens` for Flutter |
| `mobile/android/app/src/main/res/values/design_tokens.xml` | Android launch screen + window color (`styles.xml`, `launch_background.xml`) |
| `mobile/ios/Runner/Assets.xcassets/LaunchBackground.colorset` | iOS launch screen color (`LaunchScreen.storyboard`) |

The app is light-only on every layer: no `values-night` styles, `forceDarkAllowed` is off on Android,
and `UIUserInterfaceStyle` is `Light` on iOS, so system pickers and dialogs match too.

Never edit the generated files by hand. `npm run tokens:check` fails when they are stale.

## What is in tokens.json

- **palette**: 10-step ramps (`stone`, `jade`, `brass`, `brick`, `terracotta`, `ochre`, `denim`,
  `sea`, `rose`, `olive`, `ink`) plus single colors (hairline, brand colors, …). Only here do
  hex values appear.
- **semantic**: what the UI asks for (`bg.card`, `text.secondary`, `status.danger.bg`, `money.fg`,
  `chat.outgoing`, `marketing.ctaFill`, …). Values reference the palette (`"{stone.1}"`,
  `"{black}/0.6"`) and never repeat a hex.
- **mantine**: theme color names. Components use semantic names (`primary`, `success`, `danger`,
  `warning`, `caution`, `info`, `highlight`, `accent`, `neutral`, `ink`) and `series1…8` for
  charts and categories. `dataHues` (`red`, `violet`, …) exist only so colors stored in data
  (stage / label colors saved as Mantine hue names) keep rendering.
- **radius**, **shadow**, **font** (families + weights).

## Using tokens in code

- TSX styles: `style={{ background: cssVar.bg.card }}` or `'var(--color-bg-card)'`.
- Mantine props: `color="primary"`, `c="danger"`, `color="series3"`.
- CSS: `var(--color-border-default)`, `var(--shadow-sm)`, `var(--font-family-heading)`.
- Need a literal hex (chart library, color math)? Import `palette` / `color` / `seriesHex`
  from `@/theme/tokens.generated`.
- Need a new color? Add it to `tokens.json` (palette, then a semantic name), regenerate.

## Guard

`npm run lint` fails on hex / rgb literals in `frontend/src` (ESLint `no-restricted-syntax` for
TS/TSX, `scripts/check-color-literals.mjs` for CSS). Exempt: the generated files and
`components/catalogs/catalog-theme.ts` (customer-facing catalog themes the org picks, which are
data). A literal that really is data can be marked with an
`eslint-disable no-restricted-syntax` comment that says why.

### Flutter

`npm run tokens:check` also runs `scripts/check-mobile-colors.mjs`, which fails on any
`Color(0x…)`, `Color.fromARGB` / `fromRGBO`, `Colors.<color>` (except `Colors.transparent`) or
`PdfColors.<color>` in `mobile/lib`, outside the generated `tokens.g.dart`. In Flutter code use
`AppTokens.*` (semantic names first, palette steps for chart/category colors, `AppTokens.series`
for categorical lists) or `Theme.of(context)`. `AppTheme` in `core/theme/app_theme.dart` only
aliases `AppTokens` and re-exports it. PDF colors go through `PdfColor.fromInt(AppTokens.x.toARGB32())`.
