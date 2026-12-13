# @packall/plugin

The service contracts a host supplies to every packall plugin. A plugin written against this
package loads no CLI code, and its main entry point imports no `node:` module.

`Transport` opens the connections a registry backend makes. A plugin asks for it, and the host
supplies it: `layerTransport` from `@packall/host/node` in a terminal, or from
`@packall/host/browser` in a page.

`Setting` declares a plugin's settings: typed defaults, lists, presets to spread and override,
secrets, and validation through Standard Schema or Effect schemas.
`RunInputs` is what a plugin receives for a run: the harness options every plugin shares, and its
own decoded settings, kept apart.

See the [`@packall/plugin` API reference](https://packall.vercel.app/docs/plugin/versions/next/api)
for the complete API.

## License

MIT
