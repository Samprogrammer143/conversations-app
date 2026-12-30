// A key and a self-signed certificate for a pretend https site, made afresh at each run (none is kept).
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const seq = (...parts) => der(0x30, ...parts);
const utc = (d) => der(0x17, Buffer.from(d.toISOString().replace(/^..|[-:T]|\.\d+/g, "")));

export function selfSigned(host) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const ecdsaSha256 = seq(der(0x06, Buffer.from("2a8648ce3d040302", "hex")));
  const name = seq(der(0x31, seq(der(0x06, Buffer.from("550403", "hex")), der(0x0c, Buffer.from(host)))));
  const altName = seq(der(0x06, Buffer.from("551d11", "hex")), der(0x04, seq(der(0x82, Buffer.from(host)))));
  const day = 86_400_000;
  const body = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ecdsaSha256,
    name,
    seq(utc(new Date(Date.now() - day)), utc(new Date(Date.now() + 30 * day))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, seq(altName)),
  );
  const cert = seq(body, ecdsaSha256, der(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${cert.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n` };
}
