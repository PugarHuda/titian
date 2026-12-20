// A Stellar account from a passkey, with no wallet extension: WebAuthn's PRF extension turns the
// passkey plus a fixed salt into 32 secret bytes, used as the ed25519 seed. The same passkey always
// gives the same account; the seed is never stored, only re-derived at each use (a fingerprint or
// PIN). Testnet only.
// ponytail: a classic account keyed by the PRF output. A Soroban smart wallet with the passkey as
// its secp256r1 signer (passkey-kit) is the upgrade; it needs a deployer and a fee relayer.
import { Keypair } from "@stellar/stellar-sdk";

const SALT = new TextEncoder().encode("titian:stellar-testnet:passkey-wallet:v1");
const KEY = "titian:passkey:id";
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;

type Prf = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };

async function seedFrom(id: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const a = (await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: "public-key", id }],
      userVerification: "required",
      extensions: { prf: { eval: { first: SALT } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const first = (a?.getClientExtensionResults() as Prf | undefined)?.prf?.results?.first;
  if (!first) throw new Error("this passkey or browser does not support the PRF extension (try Chrome with a platform passkey)");
  return new Uint8Array(first);
}

/** The passkey wallet's keypair, creating the passkey the first time. */
export async function passkeyKeypair(): Promise<Keypair> {
  if (!window.PublicKeyCredential) throw new Error("this browser has no passkeys");
  let id = localStorage.getItem(KEY);
  if (!id) {
    const c = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: "Titian", id: location.hostname },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "Titian testnet wallet", displayName: "Titian testnet wallet" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!c) throw new Error("no passkey was created");
    if (!(c.getClientExtensionResults() as Prf).prf?.enabled) throw new Error("this authenticator cannot derive keys (no PRF support): use a wallet or the test wallet");
    id = b64(c.rawId);
    localStorage.setItem(KEY, id);
  }
  return Keypair.fromRawEd25519Seed((await seedFrom(unb64(id))) as unknown as Buffer);
}
