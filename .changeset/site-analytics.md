---
"@packall/web": minor
---

Count page views, runner runs and downloads, and add a privacy page that says what is sent.

Page views record the path without its query or fragment, so a command in a `/run` link is
never sent. A run records whether it succeeded and which `--layout` it asked for; help,
the version and rejected command lines are not counted. A download records only that it
happened. No cookies are set and nothing is written to browser storage. The footer links to
`/privacy`, and the landing page now says it is the CLI that sends no telemetry.
