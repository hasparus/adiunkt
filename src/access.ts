import type { z } from "zod";

import type { GitHub } from "./github-service.ts";

import { auth, digest, loginPage, random, type slots } from "./auth.ts";
import { settings } from "./settings.ts";

type Access = {
  ORIGIN: string;
  ADMIN_EMAIL: string;
  EMAIL: SendEmail;
  GITHUB: Service<GitHub>;
  WEB?: string;
  MIGRATE_INBOX?: string;
  MIGRATE_REPOSITORY?: string;
};
export type Viewer = { email: string; names: string[] };
const deny = () => new Response(null, { status: 403 });

function setup(sent: boolean) {
  return new Response(
    `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>adiunkt</title><style>:root{color-scheme:light dark}body{max-width:28rem;margin:10vh auto;padding:24px;font:16px/1.5 system-ui}button{font:inherit;padding:12px 20px;cursor:pointer}</style><strong>adiunkt</strong>${sent ? "<p>Sprawdź pocztę administratora. Zaproszenie jest ważne przez 15 minut.</p>" : '<p>Dodaj pierwszy klucz dostępu administratora.</p><form method="post"><button name="setup" value="start">Wyślij zaproszenie</button></form>'}</html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      },
    },
  );
}

export async function identity(
  req: Request,
  env: Access,
  storage: DurableObjectStorage,
): Promise<Response | Viewer | null> {
  const { ADMIN_EMAIL: admin, ORIGIN: origin } = env;
  const url = new URL(req.url);
  const { kv } = storage;
  const devices: z.infer<typeof slots> = {};
  for (const [key, device] of kv.list<{ email: string; expires: number }>({ prefix: "device:" })) {
    const id = key.slice(7);
    if (device.expires < Date.now() && !kv.get("used:" + id)) kv.delete(key);
    else devices[id] = device;
  }
  async function invite(email: string) {
    const token = random();
    const id = await digest(token);
    kv.put("device:" + id, { email, expires: Date.now() + 900_000 });
    return origin + "/enroll#" + token;
  }
  if (
    url.pathname === "/admin" &&
    admin &&
    !Object.entries(devices).some(([id, device]) => device.email === admin && kv.get("used:" + id))
  ) {
    if (req.method === "GET") return setup(false);
    if (
      req.headers.get("Origin") !== origin ||
      new URLSearchParams(await req.text()).get("setup") !== "start"
    )
      return deny();
    if ((kv.get<number>("setup-until") ?? 0) > Date.now()) return setup(true);
    kv.put("setup-until", Date.now() + 900_000);
    try {
      const link = await invite(admin);
      await env.EMAIL.send({
        from: { email: "adiunkt@" + url.hostname, name: "adiunkt" },
        to: admin,
        subject: "klucz dostępu do adiunkta",
        text:
          "dodaj pierwszy klucz administratora. link działa przez 15 minut.\n\n" +
          link +
          "\n\nadiunkt",
      });
      return setup(true);
    } catch {
      kv.delete("setup-until");
      return new Response("Nie udało się wysłać zaproszenia.", { status: 503 });
    }
  }
  const accounts = await env.GITHUB.list();
  const active = accounts.filter((a) => a.active);
  const allowed = [...new Set([admin, ...active.flatMap((a) => a.senders)])];
  const login = auth(storage, origin, devices, allowed);
  if (url.pathname.startsWith("/auth/") || url.pathname === "/logout") {
    try {
      return await login.handle(req);
    } catch {
      return deny();
    }
  }
  if (url.pathname === "/enroll") return loginPage(true);
  const user = await login.user(req);
  const manage = url.pathname === "/admin";
  if (!user)
    return manage || url.pathname === "/settings"
      ? req.method === "GET"
        ? loginPage(false)
        : deny()
      : null;
  const authorized = active.filter((a) => user === admin || a.senders.includes(user));
  if (manage || url.pathname === "/settings") {
    if (manage && user !== admin) return deny();
    return settings(req, env, manage ? accounts : authorized, invite, manage);
  }
  return { email: user, names: authorized.map((a) => a.name) };
}
