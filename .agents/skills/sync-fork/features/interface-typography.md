---
change: owomkspu
retention: permanent
summary: "Web/desktop: the interface font size changes text alone, leaving spacing and layout, and the interface font row also sets a font weight."
watch:
  - apps/web/src/index.css
---

# Interface typography

## Behavior

The interface font size (12 to 20 px, 16 by default) scales text by its ratio to 16 px; the root stays 16 px, so spacing, icons, and layout keep their size. Whole-interface zoom stays with the desktop View menu and browser zoom. The weight (300 to 500 in steps of 50, 400 by default) moves normal, medium, semibold, and bold text by the same amount, so emphasis keeps its contrast. A code font with only regular and bold faces renders as before; the terminal keeps its own weight. Prompt and code sizes stay their own pixel settings. At the defaults, text renders as it does upstream.

## Upstream files

- `packages/contracts/src/settings.ts`: adds the `fontWeightInterface` client setting, its limits and default, and its patch key.
- `apps/web/src/appearanceFonts.ts`: `applyAppearanceFontVariables` sets the root to 16 px and writes `--text-scale` and `--font-weight-shift` from the size and weight.
- `apps/web/src/appInit.tsx`: passes the weight and reapplies when it changes.
- `apps/web/src/index.css`: the `@theme` text sizes from `xs` to `4xl` multiply by `--text-scale`, the weight tokens add `--font-weight-shift`, and `2xs` and `3xs` scale too; `body` takes `--text-base` and the normal weight; Markdown headings, footnotes, and tables use the text tokens and Markdown weights use the weight tokens instead of fixed values.
- `apps/web/src/components/settings/TypographySettings.tsx`: the interface font row gains a weight select after its size, each option showing a sample in its weight; its reset also resets the weight.
- `apps/web/src/components/settings/SettingsPanels.logic.ts`, `apps/web/src/components/settings/SettingsPanels.tsx`: the changed-typography label and Restore defaults include the weight.
- `apps/web/src/components/settings/settingsSearch.ts`: the interface font entry gains weight search terms.
- `apps/desktop/src/settings/DesktopClientSettings.test.ts`: the settings fixture names the weight.
- `apps/web/src/i18n/translations/*.json`: the weight select's label and the search terms, inserted after the opening `{`; both keep their English value.
- `apps/web/src/index.css`, watched: when upstream adds or changes a text rule in a fixed `rem` or `px` size, or a fixed font weight, check whether it is interface text and give it the matching token.
