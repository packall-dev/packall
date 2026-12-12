---
"@packall/cli": minor
"@packall/npm": minor
"@packall/pypi": minor
---

`packall`, `npmb` and `pypib` accept `--non-interactive` to take defaults without asking,
as `--yes` does. Neither permits overwrites. CI, redirected stdin, `--json` and `--dry-run`
also suppress questions. Redirecting stdout keeps prompts on stderr when a terminal is available.
The exported `cli` uses the same wizard checks as the installed command. Wizard previews hide
URL credentials, query strings and fragments.

`--accessible`, `TERM=dumb` and terminals narrower than 80 columns use numbered choices and
plain progress lines. `--no-color` removes styling while allowing redraws.

Enter now keeps an existing file at an overwrite question. Earlier releases selected Replace.
Ctrl-C, Escape or end of input at a question cancels the whole run with exit 130. No earlier
answer takes effect and no lockfile is chosen by default.

Invalid concurrency, timeout, retry count, version limit or threshold exits 2 before a registry
request. Earlier releases silently raised concurrency below 1 to 1.
