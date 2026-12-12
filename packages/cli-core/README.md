# @packall/cli-core

Build a command with the same parser, prompts and summaries as
[`packall`](https://www.npmjs.com/package/@packall/cli), `npmb` and `pypib`.
The plugins you supply determine which ecosystems and ecosystem-specific flags the command accepts.

## Install

The npm example below uses the plugin from `@packall/npm`.

```bash
npm install @packall/cli-core @packall/core @packall/npm effect
```

## Build a command

`makeBundleCommand` builds a command from a name and one plugin for each ecosystem it bundles
from. An ecosystem package supplies its plugin, such as `npmPlugin` from `@packall/npm/command`:

```ts
import { makeBundleCommand } from "@packall/cli-core";
import { npmPlugin } from "@packall/npm/command";

const mirror = makeBundleCommand({ name: "mirror", ecosystems: [npmPlugin] });
```

With one plugin and no `default`, the command is fixed to that ecosystem and has no
`--ecosystem` flag. With a `default`, the id of the plugin a spec with no prefix belongs to, the
command takes `--ecosystem`. `definePlugin` builds a plugin, and `EcosystemPlugin` lists what one
supplies.

`main` in `@packall/cli-core/node` runs a command in this process, with the Node layers for the
terminal and the network. It takes one more layer for the services the plugins ask the host for,
such as `layerNpmrc` from `@packall/npm/node`:

```ts
import { main } from "@packall/cli-core/node";
import { layerNpmrc } from "@packall/npm/node";

main(mirror, layerNpmrc);
```

## What else is here

The flag descriptors that the parser, `--help` and the documentation are all built from; the
input readers, prompts and progress renderer a run uses; and `toText` and `toJson`, which format
its summary. The main entry point imports no `node:` module, so a browser can run a command built
from it with layers of its own.

See the [`@packall/cli-core` API reference](https://packall.vercel.app/docs/cli-core/versions/next/api) for the
complete API.

## License

MIT
