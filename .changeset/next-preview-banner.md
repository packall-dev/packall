---
"@packall/web": minor
---

Mark preview deployments with a banner that cannot be dismissed. It reads "Next preview · Unreleased" on `next` and "Branch preview · Unreleased" on any other branch, and it shows the revision, a feedback link and a link back to the stable site. Production can show one dated, dismissible announcement; none is configured. The terminal welcome now reads "The Packall CLI runs in your browser" on every deployment, and on a preview the version line adds the channel and the short revision.
