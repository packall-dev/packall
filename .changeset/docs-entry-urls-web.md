---
"@packall/web": patch
---

`/docs/<package>` redirects to the package's newest release without a hydration error. The old
`/docs/api`, `/docs/reference` and `/docs/changelog/<package>` URLs no longer redirect and return 404. Use the pages under `/docs/<package>` instead.
