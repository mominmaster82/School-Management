const ITERATIONS = 210_000;

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error("লগইন তথ্যটি সঠিক নয়।");
  return new Uint8Array(hex.match(/.{2}/g).map((byte) => Number.parseInt(byte, 16)));
}

async function deriveKey(password, salt) {
  if (!globalThis.crypto?.subtle) throw new Error("এই ব্রাউজারে নিরাপদ পাসওয়ার্ড যাচাই সমর্থিত নয়। localhost বা HTTPS-এ অ্যাপ চালান।");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    material,
    256,
  ));
}

export async function createAccount({ name, username, password, role = "teacher" }) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await deriveKey(password, salt);
  return {
    id: crypto.randomUUID(),
    name: name.trim(),
    username: username.trim().toLowerCase(),
    role,
    salt: bytesToHex(salt),
    passwordHash: bytesToHex(passwordHash),
    iterations: ITERATIONS,
  };
}

export async function verifyAccount(account, password) {
  try {
    const salt = hexToBytes(account.salt);
    const hash = await deriveKey(password, salt);
    const expected = hexToBytes(account.passwordHash);
    if (hash.length !== expected.length) return false;
    let difference = 0;
    for (let index = 0; index < hash.length; index += 1) difference |= hash[index] ^ expected[index];
    return difference === 0;
  } catch {
    return false;
  }
}
