# @packall/plugin

The service contracts a host supplies to every packall plugin. A plugin written against this
package loads no CLI code, and its main entry point imports no `node:` module.

`Transport` opens the connections a registry backend makes. A plugin asks for it, and the host
supplies it: `layerNodeTransport` from `@packall/host/node` in a terminal, or
`layerBrowserTransport` from `@packall/host` in a page.

See the [`@packall/plugin` API reference](https://packall.vercel.app/docs/plugin/versions/next/api)
for the complete API.

## License

MIT
