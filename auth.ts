import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  type WebAuthnCredential,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
export const random = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex");
export const digest = async (s: string) =>
  Buffer.from(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
  ).toString("hex");
const lifetime = 14 * 86400;
const cookie = "__Host-poppy";
type Key = { email: string; credential: WebAuthnCredential; invite: string };
type Session = { expires: number; key: string };
type Challenge = { expires: number; challenge: string; invite: string | null };
type Config = { ORIGIN: string; DEVICES: string };
const slots = z.record(
  z.string(),
  z.object({ email: z.email(), expires: z.number() }),
);
export function auth(
  storage: DurableObjectStorage,
  env: Config,
  allowed: string[],
) {
  const devices = slots.parse(JSON.parse(env.DEVICES || "{}"));
  const rpID = new URL(env.ORIGIN).hostname;
  const valid = (key: Key) =>
    allowed.includes(key.email) && devices[key.invite]?.email === key.email;
  const options = {
    expectedOrigin: env.ORIGIN,
    expectedRPID: rpID,
    requireUserVerification: true,
  };
  const sessionKey = async (req: Request) => {
    const value = req.headers
      .get("Cookie")
      ?.match(/(?:^|;\s*)__Host-poppy=([a-f0-9]{48})(?:;|$)/)?.[1];
    return value ? "session:" + (await digest(value)) : null;
  };
  const deny = () => new Response("Odmowa dostępu", { status: 403 });
  function signed(value: string, age: number) {
    return new Response(null, {
      status: 204,
      headers: {
        "Set-Cookie":
          cookie +
          "=" +
          value +
          "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" +
          age,
        "Cache-Control": "no-store",
      },
    });
  }
  return {
    async user(req: Request) {
      const id = await sessionKey(req);
      if (!id) return;
      const session = await storage.get<Session>(id);
      if (!session || session.expires <= Date.now()) return;
      const key = await storage.get<Key>(session.key);
      if (key && valid(key)) return key.email;
    },
    async handle(req: Request) {
      if (req.method !== "POST" || req.headers.get("Origin") !== env.ORIGIN)
        return deny();
      const path = new URL(req.url).pathname;
      if (path === "/logout") {
        const id = await sessionKey(req);
        if (id) await storage.delete(id);
        return new Response(null, {
          status: 303,
          headers: {
            Location: "/",
            "Set-Cookie": signed("", 0).headers.get("Set-Cookie")!,
          },
        });
      }
      if (req.headers.get("content-type") !== "application/json") return deny();
      const data = z.record(z.string(), z.unknown()).parse(await req.json());
      if (path === "/auth/start") {
        const invite = data.token
          ? await digest(
              z
                .string()
                .regex(/^[a-f0-9]{48}$/)
                .parse(data.token),
            )
          : null;
        const slot = invite ? devices[invite] : undefined;
        if (
          invite &&
          (!slot ||
            !allowed.includes(slot.email) ||
            slot.expires <= Date.now() ||
            (await storage.get("used:" + invite)))
        )
          return deny();
        const publicKey = slot
          ? await generateRegistrationOptions({
              rpID,
              rpName: "Poppy · Iramako",
              userName: slot.email,
              userID: new Uint8Array(
                await crypto.subtle.digest(
                  "SHA-256",
                  new TextEncoder().encode(slot.email),
                ),
              ),
              authenticatorSelection: {
                residentKey: "required",
                userVerification: "required",
              },
              attestationType: "none",
            })
          : await generateAuthenticationOptions({
              rpID,
              userVerification: "required",
            });
        const id = random();
        await storage.put("nonce:" + id, {
          challenge: publicKey.challenge,
          invite,
          expires: Date.now() + 180000,
        });
        return Response.json(
          { id, publicKey },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      if (path !== "/auth/finish") return deny();
      const nonce =
        "nonce:" +
        z
          .string()
          .regex(/^[a-f0-9]{48}$/)
          .parse(data.id);
      const state = await storage.get<Challenge>(nonce);
      if (
        !state ||
        !(await storage.delete(nonce)) ||
        state.expires <= Date.now()
      )
        return deny();
      const response = z
        .looseObject({
          id: z.string().regex(/^[\w-]{1,1400}$/),
          type: z.literal("public-key"),
          response: z.object({}).passthrough(),
        })
        .parse(data.response);
      const keyId = "passkey:" + response.id;
      const check = { ...options, expectedChallenge: state.challenge };
      if (state.invite) {
        const invite = state.invite;
        const slot = devices[invite];
        if (
          !slot ||
          slot.expires <= Date.now() ||
          !allowed.includes(slot.email)
        )
          return deny();
        const result = await verifyRegistrationResponse({
          ...check,
          response: response as unknown as RegistrationResponseJSON,
        });
        if (
          !result.verified ||
          result.registrationInfo.credential.id !== response.id
        )
          return deny();
        const credential = result.registrationInfo.credential;
        await storage.transaction(async (tx) => {
          if ((await tx.get("used:" + invite)) || (await tx.get(keyId)))
            throw Error("Used");
          await tx.put("used:" + invite, true);
          await tx.put(keyId, { credential, invite, email: slot.email });
        });
      } else {
        const key = await storage.get<Key>(keyId);
        if (!key || !valid(key)) return deny();
        const result = await verifyAuthenticationResponse({
          ...check,
          response: response as unknown as AuthenticationResponseJSON,
          credential: key.credential,
        });
        if (!result.verified) return deny();
        const counter = result.authenticationInfo.newCounter;
        await storage.transaction(async (tx) => {
          const current = await tx.get<Key>(keyId);
          if (
            !current ||
            ((counter || current.credential.counter) &&
              counter <= current.credential.counter)
          )
            throw Error("Replay");
          current.credential.counter = counter;
          await tx.put(keyId, current);
        });
      }
      const token = random();
      await storage.put("session:" + (await digest(token)), {
        key: keyId,
        expires: Date.now() + lifetime * 1000,
      });
      return signed(token, lifetime);
    },
  };
}

export function loginPage(enroll: boolean) {
  const nonce = random();
  return new Response(
    `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Poppy · Iramako</title>
<style>body{background:#faf8f1;color:#233c32;font:17px system-ui;margin:16vh auto;padding:24px;max-width:380px}h1{font:42px Georgia}button{background:#234635;color:white;border:0;border-radius:32px;padding:16px;width:100%;font:inherit}</style>
<main>iramako / Poppy<h1>${enroll ? "Dodaj klucz dostępu" : "Zaloguj się"}</h1><p>Na tym urządzeniu sesja pozostanie aktywna przez 14 dni.</p>
<button>${enroll ? "Utwórz klucz dostępu" : "Użyj klucza dostępu"}</button><p role="status"></p></main>
<script nonce="${nonce}">
const enroll=${enroll},token=enroll?location.hash.slice(1):null,button=document.querySelector('button')
if(enroll)history.replaceState(null,'','/enroll')
async function post(path,data){
 const r=await fetch('/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 if(!r.ok)throw Error()
 return r
}
button.onclick=async()=>{
 button.disabled=true
 try{
 if(enroll&&!token)throw Error()
 const {id,publicKey}=await (await post('start',{token})).json()
 const key=enroll?await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(publicKey)}):await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(publicKey)})
 await post('finish',{id,response:key.toJSON()})
 location.replace(enroll?'/':location.href)
 }catch{document.querySelector('[role=status]').textContent='Spróbuj ponownie w aktualnej wersji Safari lub Chrome. Sprawdź, czy link jest ważny.';button.disabled=false}
}
</script></html>`,
    {
      headers: {
        "Content-Type": "text/html;charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
