# @packall/host

The layers a host supplies to packall's plugins, and the inputs it gives each one.

- `@packall/host`: `Host.make` checks registrations, aliases and explicit overrides without
  running plugins. Call `inspect` on the host to preview routing and experimental approvals
  in memory. `projectRunInputs` decodes one registration's settings and pairs them
  with the harness options every plugin shares.
- `@packall/host/browser`: `layerTransport`, the `fetch` transport for a page.
- `@packall/host/cli`: `Tty`, the service a command reads its terminal through.
- `@packall/host/node`: `layerTransport` and `layerTty`, for a socket and a terminal.

The main entry point, `/browser` and `/cli` import no `node:` module, so a browser loads all
three.

See the [`@packall/host` documentation](https://packall.vercel.app/docs/host/versions/next)
for the complete API.

## License

MIT
