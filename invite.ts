import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { z } from "zod";

import { slots, random, digest } from "./auth.ts";
const [origin, mail] = process.argv.slice(2);
if (!origin || new URL(origin).origin !== origin || !origin.startsWith("https://") || !mail)
  throw new Error("Usage: nub run invite https://poppy.example.org user@example.org");
const file = ".devices.json";
const devices = slots.parse(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
const token = random();
const slot = await digest(token);
devices[slot] = {
  email: z.email().parse(mail.toLowerCase()),
  expires: Date.now() + 15 * 60 * 1000,
};
writeFileSync(file, JSON.stringify(devices, null, 2), { mode: 0o600 });
process.stdout.write(
  "Update the DEVICES secret from .devices.json before sharing the link privately. Expires in 15 minutes.\n" +
    origin +
    "/enroll#" +
    token +
    "\n",
);
