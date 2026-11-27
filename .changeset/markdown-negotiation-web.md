---
"@packall/web": minor
---

The home page and the docs answer `Accept: text/markdown` with Markdown at the same URL, and every
page sends `Vary: Accept`. A missing page still returns 404, with a Markdown body that links to the
docs when Markdown is requested.
