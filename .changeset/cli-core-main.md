---
"@packall/cli-core": minor
---

`@packall/cli-core/node` exports `main`, which runs a command in the current process with Node's
terminal and network layers. Its second argument supplies the services the command's plugins ask
the host for. `Tty`, in `@packall/host/cli`, and `Transport`, in `@packall/plugin`, keep the keys
`@packall/cli-core/Tty` and `@packall/cli-core/Transport`.
