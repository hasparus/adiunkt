import { Directory } from "../src/github-service.ts";
import { enrollment } from "../src/inboxes.ts";

const handler = {
  async fetch(req, env) {
    const registry = env.Directory.getByName("inboxes");
    try {
      if (req.method === "POST")
        return Response.json(await registry.save(enrollment.parse(await req.json())));
      await registry.issueToken(new URL(req.url).pathname.slice(1));
      return new Response(null);
    } catch {
      return new Response(null, { status: 409 });
    }
  },
} satisfies ExportedHandler<{ Directory: DurableObjectNamespace<Directory> }>;

export { Directory, handler as default };
