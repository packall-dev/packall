# @packall/host

The layers a host supplies to packall's plugins.

- `@packall/host`: `layerBrowserTransport`, the `fetch` transport for a page.
- `@packall/host/cli`: `Tty`, the service a command reads its terminal through.
- `@packall/host/node`: `layerNodeTransport` and `layerTty`, for a socket and a terminal.

The main entry point and `/cli` import no `node:` module, so a browser loads both.

See the [`@packall/host` API reference](https://packall.vercel.app/docs/host/versions/next/api)
for the complete API.

## License

MIT
