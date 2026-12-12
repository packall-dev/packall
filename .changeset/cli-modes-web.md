---
"@packall/web": patch
---

The browser runner honors the shell's terminal settings and suppresses questions when a command
receives piped data. The guide and CLI reference explain when the commands ask questions, how to
use numbered choices, which flags permit replacement and which numeric values the commands accept.
At overwrite prompts, Enter keeps the existing file. Cancelling a live question exits 130.
The integration guide shows how to use `runCommand` from `@packall/cli-core`.
