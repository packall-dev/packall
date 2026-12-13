---
"@packall/web": patch
---

The API reference documents two packages. `@packall/plugin` holds `Transport`. `@packall/host`
holds `layerBrowserTransport`, with `Tty` and `announcePlatform` under `@packall/host/cli` and
`layerNodeTransport` and `layerTty` under `@packall/host/node`. The integration guide imports the
Node layers from `@packall/host/node`.
