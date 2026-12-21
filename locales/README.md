# Translations (`locales/`)

`duggle` keeps all UI translations in `locales/<lang>.json` (Single Source of Truth) and loads them via `lib/i18n.mjs`.

## Supported Languages

- `ko.json` — 한국어 (default / fallback source)
- `en.json` — English
- `ja.json` — 日本語
- `zh-CN.json` — 简体中文

## Contributing a New Translation (PR Guide)

1. Copy `locales/en.json` (or `locales/ko.json`) to `locales/<code>.json` (e.g. `locales/es.json`, `locales/fr.json`, `locales/zh-TW.json`).
2. Translate every value while keeping all JSON keys and `{placeholder}` variables (such as `{n}`, `{name}`) intact.
3. Register the new locale in `SUPPORTED_LOCALES` and `normalizeLocale()` inside `lib/i18n.mjs`.
4. Run the i18n tests to verify all keys and placeholders match `ko.json`, that no Korean is left in the pack, and that every `!command` shown in help still parses:
   ```bash
   node --test test/i18n.test.mjs test/i18n-runtime.test.mjs
   ```
5. Add the locale to `LOCALES` in `e2e/i18n.spec.mjs` (scans the web UI for leftover Korean) and, if Discord supports it, to `LOCALES` in `discord/commands.mjs` (slash-menu localizations).
6. Open a Pull Request!

## What stays Korean

- Prompts sent to the AI are not translated.
- Values stored in history/state files and compared by code keep their Korean form (command names, debate styles, role names, votes, proposal names). They are mapped to the selected language only when displayed; see the i18n section of `ARCHITECTURE.md`.
