import handler, { Poppy as Agent } from "../src/worker.ts";

type Env = Parameters<typeof handler.email>[1];

export class Poppy extends Agent {
  constructor(ctx: DurableObjectState, env: Env) {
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
        GITHUB: {
          issueToken: async () => ({ token: "fake-token", refreshAt: Date.now() + 60_000 }),
        },
        DevServer: { getByName: () => ({ confirm: async () => true }) },
      }),
    );
  }
}

export default {
  ...handler,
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
