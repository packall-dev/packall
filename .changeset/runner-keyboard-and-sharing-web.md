---
"@packall/web": patch
---

Press Escape, then Tab or Shift+Tab, to leave the runner's terminal with the keyboard. A line under
the terminal says so, and an outline shows when the terminal has focus.

Back now leaves the runner instead of stepping through each edit to the command. The address and
Share match the command on the page. Screen readers announce a copied link, and opening a shared
link no longer logs a hydration error.

The terminal's sample manifest is now `package.web.json`. A link that names `package.json` reports
it missing until you attach one.

Up arrow and `history` include commands started from the page. `tar -O` prints files instead of
writing them, and `tar` lists or extracts only the paths you name.

The command a dry run prints now repeats the options you typed, such as `--timeout` and `--yes`.
