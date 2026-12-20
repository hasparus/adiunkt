import { Directory as Registry } from "../src/migration/broker.ts";

export class Directory extends Registry {
  async stage(senders: string) {
    this.ctx.storage.sql.exec(
      "INSERT INTO cutover (id, senders) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET senders = excluded.senders WHERE ready = 0",
      senders,
    );
  }
  async state() {
    return this.ctx.storage.sql
      .exec("SELECT ready, senders IS NULL AS cleared FROM cutover")
      .toArray();
  }
}

const handler = {
  async fetch(req, env) {
    const registry = env.Directory.getByName("inboxes");
    const path = new URL(req.url).pathname;
    if (path === "/stage") {
      await registry.stage(await req.text());
      return new Response(null);
    }
    if (path === "/state") return Response.json(await registry.state());
    if (path === "/run") {
      try {
        await registry.migrate();
      } catch {
        return new Response(null, { status: 409 });
      }
    }
    if (path === "/pause") {
      const current = await registry.lookup("muminek");
      if (!current) throw new Error("Missing inbox");
      const { installation: _installation, legacy: _legacy, ...row } = current;
      await registry.save({ ...row, active: false }, false);
    }
    return Response.json({
      inboxes: await registry.list(),
      legacy: (await registry.lookup())?.name,
    });
  },
} satisfies ExportedHandler<{ Directory: DurableObjectNamespace<Directory> }>;

export { handler as default };
