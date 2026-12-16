import { randomBytes, createHash } from "node:crypto";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { z } from "zod";
const [origin, mail] = process.argv.slice(2);
if (
  !origin ||
  new URL(origin).origin !== origin ||
  !origin.startsWith("https://") ||
  !mail
)
  throw Error(
    "Usage: nub run invite https://poppy.example.org user@example.org",
  );
const file = ".devices.json";
const devices = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const token = randomBytes(24).toString("hex");
const slot = createHash("sha256").update(token).digest("hex");
devices[slot] = {
  email: z.email().parse(mail.toLowerCase()),
  expires: Date.now() + 15 * 60 * 1000,
};
writeFileSync(file, JSON.stringify(devices, null, 2), { mode: 0o600 });
console.log(
  "Update the DEVICES secret from .devices.json before sharing the link privately. Expires in 15 minutes.\n" +
    origin +
    "/enroll#" +
    token,
);
