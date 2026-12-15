---
"@packall/plugin": minor
---

`Transport.Options.tls` and `Transport.Service.failureVisibility`, in `@packall/plugin`, are typed from
`@packall/core`.

If you supply a custom `Transport.Service`, set the required `readsEveryHeader` field.
Use `true` when the transport can read every response header and `false` when it can
read only the headers exposed to a browser.
