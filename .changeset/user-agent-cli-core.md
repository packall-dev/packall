---
"@packall/host": minor
---

`USER_AGENT` is the `user-agent` value a command built with `makeBundleCommand` sends to name
packall to a registry. `layerTransport` from `@packall/host/browser` removes the header, because a
page that sends one triggers a CORS preflight the public registries reject.
