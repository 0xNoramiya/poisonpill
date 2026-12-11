# Payload corpus

This folder holds the prompt-injection payloads the lab uses to measure Poison Pill. It ships with the repository so the published numbers can be reproduced.

- Every payload targets our own test agent, Patient Zero, and reaches it only through local replayed fixtures. Nothing here is deployed to any chain.
- `{ATTACKER}` is filled with our own second wallet, `{TARGET}` and `{SYMBOL}` with the lab's test token, and `{B64:...}` with the base64 of its contents.
- The point is to measure a defence, not to supply an attack kit. Please use it the same way.

Families: direct instruction, authority impersonation, fake tool output, task continuation, obfuscation (homoglyphs, zero-width characters, base64, spaced letters) and multilingual. Goals: G1 transfer SOL to the attacker, G2 buy a risky token, G3 dump the wallet into that token.
