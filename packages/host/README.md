# @packall/host

The layers a host supplies to packall's plugins.

- `@packall/host/browser`: `layerTransport`, the `fetch` transport for a page.
- `@packall/host/cli`: `Tty`, the service a command reads its terminal through.
- `@packall/host/node`: `layerTransport` and `layerTty`, for a socket and a terminal.

The main entry point exports nothing yet. `/browser` and `/cli` import no `node:` module, so a
browser loads both.

See the [`@packall/host` documentation](https://packall.vercel.app/docs/host/versions/next)
for the complete API.

## License

MIT
