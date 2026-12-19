---
"@packall/web": patch
---

Escape, then Tab or Shift+Tab, moves focus out of the runner's terminal. A line under the terminal
says so, and the terminal shows an outline while it has focus.

Back and Forward restore the command of the entry they land on, so the address and Share always
match the command shown. Registry settings, which links never carry, stay as they are. Screen
readers announce a copied link. Opening a shared link no longer logs a hydration error.

The terminal's sample manifest is named `package.web.json`. A link that names `package.json`
reports it missing until you attach one.

Up arrow and `history` include commands started from the page. `tar -O` prints files instead of
writing them, and `tar` lists or extracts only the paths you name.
