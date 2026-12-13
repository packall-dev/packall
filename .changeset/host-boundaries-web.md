---
"@packall/web": patch
---

The API reference documents two packages. `@packall/plugin` holds `Transport`. `@packall/host`
holds `layerBrowserTransport`, with `Tty` and `announcePlatform` under `@packall/host/cli` and
`layerNodeTransport` and `layerTty` under `@packall/host/node`. The `@packall/plugin` overview
says that a `Transport` client puts no deadline on a request, so a backend bounds each request
itself, and what each platform does with `tls` and the connect phase. The integration guide
imports the Node layers from `@packall/host/node`.
