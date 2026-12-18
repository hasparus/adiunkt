import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { z } from "zod";
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const random = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const sha256 = async (s: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
export const digest = async (s: string) => hex(await sha256(s));
const lifetime = 14 * 86_400;
const cookie = "__Host-poppy";
type Key = { email: string; credential: WebAuthnCredential; invite: string };
const sessionSchema = z.object({ expires: z.number(), key: z.string() });
const keyOwner = z.object({ email: z.email(), invite: z.string() });
const credentialBase = z.object({
  id: z.string().regex(/^[\w-]{1,1400}$/),
  rawId: z.string().regex(/^[\w-]{1,1400}$/),
  type: z.literal("public-key"),
  clientExtensionResults: z.object({}),
});
const registration = credentialBase.extend({
  response: z.object({ clientDataJSON: z.string(), attestationObject: z.string() }),
});
const assertion = credentialBase.extend({
  response: z.object({
    clientDataJSON: z.string(),
    authenticatorData: z.string(),
    signature: z.string(),
  }),
});
type Challenge = { expires: number; challenge: string; invite: string | null };
async function remember(
  storage: DurableObjectStorage,
  key: string,
  value: Challenge | z.infer<typeof sessionSchema>,
) {
  await storage.put({ [key]: value, ["expiry:" + value.expires + ":" + key]: key });
}
async function forgetExpired(storage: DurableObjectStorage) {
  const entries = await storage.list<string>({
    prefix: "expiry:",
    end: "expiry:" + Date.now() + ":",
    limit: 32,
  });
  if (entries.size > 0) await storage.delete([...entries.keys(), ...entries.values()]);
}
type Config = { ORIGIN: string; DEVICES: string; AGENT_NAME?: string };
export const slots = z.record(z.string(), z.object({ email: z.email(), expires: z.number() }));
const sessionKey = async (req: Request) => {
  const value = req.headers
    .get("Cookie")
    ?.match(/(?:^|;\s*)__Host-poppy=([a-f0-9]{48})(?:;|$)/)?.[1];
  return value ? "session:" + (await digest(value)) : null;
};
const deny = () => new Response("Odmowa dostępu", { status: 403 });
function sessionCookie(value: string, age: number) {
  return cookie + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + age;
}
function authorized(
  key: z.infer<typeof keyOwner>,
  devices: z.infer<typeof slots>,
  allowed: string[],
) {
  return allowed.includes(key.email) && devices[key.invite]?.email === key.email;
}
export function sessions(
  storage: {
    get(
      name: string,
    ): Promise<z.infer<typeof sessionSchema> | z.infer<typeof keyOwner> | undefined>;
  },
  devices: z.infer<typeof slots>,
  allowed: string[],
) {
  return async (req: Request) => {
    const id = await sessionKey(req);
    if (!id) return null;
    const session = sessionSchema.safeParse(await storage.get(id));
    if (!session.success || session.data.expires <= Date.now()) return null;
    const key = keyOwner.safeParse(await storage.get(session.data.key));
    if (!key.success || !authorized(key.data, devices, allowed)) return null;
    return key.data.email;
  };
}
export function auth(storage: DurableObjectStorage, env: Config, allowed: string[]) {
  const devices = slots.parse(JSON.parse(env.DEVICES || "{}"));
  const rpID = new URL(env.ORIGIN).hostname;
  const options = {
    expectedOrigin: env.ORIGIN,
    expectedRPID: rpID,
    requireUserVerification: true,
  };
  return {
    user: sessions(storage, devices, allowed),
    async handle(req: Request) {
      if (req.method !== "POST" || req.headers.get("Origin") !== env.ORIGIN) return deny();
      const path = new URL(req.url).pathname;
      if (path === "/logout") {
        const id = await sessionKey(req);
        if (id) await storage.delete(id);
        return new Response(null, {
          status: 303,
          headers: {
            Location: "/",
            "Set-Cookie": sessionCookie("", 0),
          },
        });
      }
      if (req.headers.get("content-type") !== "application/json") return deny();
      const data = z.record(z.string(), z.unknown()).parse(await req.json());
      if (path === "/auth/start") {
        await forgetExpired(storage);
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
              rpName: (env.AGENT_NAME ?? "adiunkt") + " · Iramako",
              userName: slot.email,
              userID: await sha256(slot.email),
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
        await remember(storage, "nonce:" + id, {
          challenge: publicKey.challenge,
          invite,
          expires: Date.now() + 180_000,
        });
        return Response.json({ id, publicKey }, { headers: { "Cache-Control": "no-store" } });
      }
      if (path !== "/auth/finish") return deny();
      const nonce =
        "nonce:" +
        z
          .string()
          .regex(/^[a-f0-9]{48}$/)
          .parse(data.id);
      const state = await storage.get<Challenge>(nonce);
      if (!state || !(await storage.delete(nonce)) || state.expires <= Date.now()) return deny();
      const response = credentialBase.parse(data.response);
      if (response.rawId !== response.id) return deny();
      const keyId = "passkey:" + response.id;
      const check = { ...options, expectedChallenge: state.challenge };
      if (state.invite) {
        const { invite } = state;
        const slot = devices[invite];
        if (!slot || slot.expires <= Date.now() || !allowed.includes(slot.email)) return deny();
        const result = await verifyRegistrationResponse({
          ...check,
          response: registration.parse(data.response),
        });
        if (!result.verified || result.registrationInfo.credential.id !== response.id)
          return deny();
        const { credential } = result.registrationInfo;
        await storage.transaction(async (tx) => {
          if ((await tx.get("used:" + invite)) || (await tx.get(keyId))) throw new Error("Used");
          await tx.put("used:" + invite, true);
          await tx.put(keyId, { credential, invite, email: slot.email });
        });
      } else {
        const key = await storage.get<Key>(keyId);
        if (!key || !authorized(key, devices, allowed)) return deny();
        const result = await verifyAuthenticationResponse({
          ...check,
          response: assertion.parse(data.response),
          credential: key.credential,
        });
        if (!result.verified) return deny();
        const counter = result.authenticationInfo.newCounter;
        await storage.transaction(async (tx) => {
          const current = await tx.get<Key>(keyId);
          if (
            !current ||
            ((counter || current.credential.counter) && counter <= current.credential.counter)
          )
            throw new Error("Replay");
          current.credential.counter = counter;
          await tx.put(keyId, current);
        });
      }
      const token = random();
      await remember(storage, "session:" + (await digest(token)), {
        key: keyId,
        expires: Date.now() + lifetime * 1000,
      });
      return new Response(null, {
        status: 204,
        headers: { "Set-Cookie": sessionCookie(token, lifetime), "Cache-Control": "no-store" },
      });
    },
  };
}

export function loginPage(enroll: boolean, agent = "adiunkt") {
  const name = agent.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const nonce = random();
  return new Response(
    `<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} · Iramako</title>
<style>body{background:#fff;color:#242821;font:16px/1.5 system-ui;margin:0 auto;padding:26px 20px;max-width:520px}h1{font:inherit;font-weight:650;margin:12vh 0 0}p{color:#52574f;margin:8px 0 24px}button{background:#234635;color:white;border:0;border-radius:32px;padding:12px 24px;font:inherit;cursor:pointer}button:disabled{opacity:.7}</style>
<main><strong>${name}</strong><h1>${enroll ? "Dodaj klucz dostępu" : "Zaloguj się"}</h1><p>Ta przeglądarka zapamięta logowanie na 14 dni.</p>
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
 }catch(error){
 document.querySelector('[role=status]').textContent=error.name==='NotAllowedError'?'Nie potwierdzono logowania. Spróbuj ponownie.':enroll?'Nie udało się dodać klucza. Otwórz ponownie zaproszenie lub poproś o nowe.':'Nie udało się zalogować. Wybierz klucz dostępu do tej strony.'
 button.disabled=false
 }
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
