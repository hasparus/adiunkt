import type { Directory } from "../src/migration/broker.ts";

export { Directory } from "../src/migration/broker.ts";

const handler = {
  async fetch(req, env) {
    const registry = env.Directory.getByName("inboxes");
    const path = new URL(req.url).pathname;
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
