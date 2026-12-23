---
"@packall/cli": minor
"@packall/npm": minor
---

**Breaking: Enter at an overwrite question now keeps the existing file.** It used to select Replace.
Ctrl-C, Escape or the end of input at a question cancels the run with exit code 130.

An invalid concurrency, timeout, retry count, version limit or threshold now fails before any request.

`--non-interactive` takes defaults without asking, as `--yes` does. `--accessible` uses numbered
choices and plain progress lines, and `--no-color` removes styling.
