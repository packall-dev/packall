// Every runtime's layers sit behind `/browser`, `/cli` and `/node`, so this
// entry exports nothing yet and importing it loads none of them.
// oxlint-disable-next-line unicorn/require-module-specifiers -- The package needs a main entry; nothing platform-independent belongs in it yet.
export {};
