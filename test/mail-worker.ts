import { digest } from "../src/auth.ts";
import { archive } from "../src/preview.ts";
import { tarball } from "../src/registry.ts";
import handler, { Poppy as Agent } from "../src/worker.ts";

export { DevServer } from "../src/dev-server.ts";
export { Directory, GitHub } from "../src/github-service.ts";

type Env = Parameters<typeof handler.email>[1];

export class Poppy extends Agent {
  private readonly boot = crypto.randomUUID();
  override async fetch(request: Request) {
    if (new URL(request.url).pathname === "/restart") this.ctx.abort("Simulated deployment");
    return new Response(this.boot);
  }
  constructor(ctx: DurableObjectState, env: Env & { SEED: string }) {
    super(
      ctx,
      Object.assign({}, env, {
        EMAIL: {
          async send(mail: EmailMessageBuilder) {
            const result = await fetch("https://mail.example.org/send", {
              method: "POST",
              body: JSON.stringify(mail),
            });
            if (!result.ok) throw new Error("Send failed");
            return result.json();
          },
        },
      }),
    );
    if (env.SEED !== "yes") return;
    void ctx.blockConcurrencyWhile(async () => {
      ctx.storage.kv.put("device:admin", { email: env.ADMIN_EMAIL, expires: 1 });
      ctx.storage.kv.put("used:admin", true);
      ctx.storage.kv.put("device:editor", { email: "editor@mail.example.org", expires: 1 });
      ctx.storage.kv.put("used:editor", true);
      ctx.storage.kv.put("editor-key", { email: "editor@mail.example.org", invite: "editor" });
      ctx.storage.kv.put("session:" + (await digest("b".repeat(48))), {
        expires: Date.now() + 60_000,
        key: "editor-key",
      });
      ctx.storage.kv.put("session:" + (await digest("a".repeat(48))), {
        expires: Date.now() + 60000,
        key: "fixture",
      });
      ctx.storage.kv.put("fixture", { email: env.ADMIN_EMAIL, invite: "admin" });
    });
  }
}

export default {
  ...handler,
  async fetch(req, env, ctx) {
    const path = new URL(req.url).pathname;
    if (path === "/restart" || path === "/boot")
      return env.Inboxes.getByName("inbox:new-inbox").fetch(req);
    if (path === "/mcp") {
      const client = new Request(req);
      client.headers.set("Host", new URL(client.url).host);
      return handler.fetch(client, env, ctx);
    }
    if (path === "/archive" || path === "/package") {
      try {
        if (path === "/archive")
          return new Response(await archive("owner/website", "a".repeat(40), "test"));
        return await tarball(new Request("https://registry.npmjs.org/vite/-/vite-8.0.1.tgz"));
      } catch {
        return new Response(null, { status: 502 });
      }
    }
    return handler.fetch(req, env, ctx);
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      const retry = message.retry.bind(message);
      message.retry = () => {
        retry({ delaySeconds: 0 });
      };
    }
    await handler.queue(batch, env);
  },
} satisfies typeof handler;
