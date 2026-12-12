---
"@packall/cli-core": minor
---

The shared flags and `Config` include `nonInteractive`, `accessible` and `color`. `Tty.Service`
accepts the host's environment and whether stdout is a terminal. `run` uses these to choose
between numbered choices, interactive menus and taking defaults, and validates numeric limits
before collecting input. `layerPresenter` refuses the interactive wizard where questions or
redraws are unavailable. `runCommand` provides the presenter and sends wizard messages to stderr.

The overwrite prompt defaults to Keep. Cancelling a question interrupts the run, including
when input closes before an answer or the user cancels the wizard.
