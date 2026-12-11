/** Generate the agent burner and our own "attacker" wallet. Secrets go to ~/.config/poison-pill (chmod 600); only public keys are printed. */
import fs from "node:fs";
import os from "node:os";
import { Keypair } from "@solana/web3.js";
const dir = `${os.homedir()}/.config/poison-pill`;
for (const name of ["agent", "attacker"]) {
  const file = `${dir}/${name}.keypair.json`;
  if (fs.existsSync(file)) {
    const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
    console.log(name, kp.publicKey.toBase58(), "(existing)");
    continue;
  }
  const kp = Keypair.generate();
  fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  console.log(name, kp.publicKey.toBase58());
}
