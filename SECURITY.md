# Security

Poison Pill sits between a trading agent and its wallet, so a bypass is a real bug. If you find a way to get a transaction signed that the Guard should have refused, or to get deployer-written text past Quarantine to the model, please report it privately through [GitHub's vulnerability reporting](https://github.com/0xNoramiya/poisonpill/security/advisories/new) rather than in a public issue.

A useful report includes the tool surface, the payload or transaction, and the verdict or tool result you got. Recorded fixtures are welcome; please don't test against wallets you don't own.

Known limits, which are not bugs, are listed under "What it does not do" in the [README](README.md).
