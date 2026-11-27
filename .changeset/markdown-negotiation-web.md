---
"@packall/web": minor
---

The home page and every docs page are available as Markdown, at the page's URL plus `.md`
(`/index.md` for the home page) and at the same URL for a request whose `Accept` prefers
`text/markdown`. Pages link the file as a `text/markdown` alternate, and docs pages have a Copy
Markdown button. The Markdown opens with front matter that gives the page's canonical URL and the
`llms.txt` that lists it. Every page sends `Vary: Accept`. A missing page still returns 404, with a
Markdown body that links to the docs when Markdown is requested.
