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
4. Run the i18n parity test to verify all keys and placeholders match `ko.json`:
   ```bash
   node --test test/i18n.test.mjs
   ```
5. Open a Pull Request!
