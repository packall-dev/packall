import { host } from "./host.mjs";

const { routes } = host.inspect({ specs: process.argv.slice(2) });
for (const { registration, spec } of routes) {
	process.stdout.write(`${registration.padEnd(5)} ${spec}\n`);
}
