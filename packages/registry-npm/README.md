# @packall/registry-npm

**For new code use [`@packall/npm`](https://www.npmjs.com/package/@packall/npm).**

This version re-exports `@packall/npm` and `@packall/npm/node`, so code that imports the old name
keeps working while it moves. Replace the name in imports and in `package.json`:

```bash
npm uninstall @packall/registry-npm
npm install @packall/npm
```

For the `npmb` command or the command plugin, install `@packall/npm` directly.

## License

MIT
