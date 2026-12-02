---
"@packall/web": patch
---

When an `npmb` run runs out of room in the tab, the guidance gives the local command as
`npx --package @packall/npm npmb …` rather than `npx @packall/cli …`. A counted run that fails
because no one version satisfies every dependency on a package records `conflict` as its reason.
