---
"@packall/web": minor
---

Add link previews.

A packall link now unfurls into a card wherever it is pasted. Three are drawn — the landing
page, the runner, and the docs — each 1200×630, in the site's own palette, carrying the
section, the headline, and the command that page is about. They are rendered by takumi as a
build step, so they are regenerated rather than maintained.

Every route carries the Open Graph and Twitter tags that point at them, absolute against the
origin the deployment is served from: the production domain in production, the deployment's own
URL in a preview, so a card under review shows the images being reviewed. WhatsApp, LinkedIn
and X each drop a relative `og:image`, which is what makes the whole URL the point rather than
a detail.
