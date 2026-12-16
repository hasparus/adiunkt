interface Screens {
  CF_ACCOUNT: string;
  RENDER_TOKEN: string;
  SHOTS: R2Bucket;
}
export async function picture(
  env: Screens,
  sha: string,
  route: string,
  resolve: () => Promise<string | null>,
) {
  if (
    !/^\/[\w/-]*$/.test(route) ||
    route.startsWith("//") ||
    !/^[a-f0-9]{40}$/.test(sha)
  )
    throw Error("Invalid capture");
  const key = "mobile/" + sha + route + ".jpg";
  const headers = {
    "Content-Type": "image/jpeg",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };
  const saved = await env.SHOTS.get(key);
  if (saved) return new Response(saved.body, { headers });
  const origin = await resolve();
  if (!origin || !/^https:\/\/[a-z0-9-]+\.vercel\.app\/?$/.test(origin))
    throw Error("No matching deployment");
  const result = await fetch(
    "https://api.cloudflare.com/client/v4/accounts/" +
      env.CF_ACCOUNT +
      "/browser-rendering/screenshot",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RENDER_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url: new URL(route, origin).href,
        viewport: {
          width: 390,
          height: 844,
          isMobile: true,
          deviceScaleFactor: 1,
        },
        screenshotOptions: { type: "jpeg", quality: 85 },
        gotoOptions: { waitUntil: "networkidle2", timeout: 20000 },
      }),
      signal: AbortSignal.timeout(30000),
    },
  );
  if (
    !result.ok ||
    !result.headers.get("Content-Type")?.startsWith("image/jpeg")
  )
    throw Error("Capture failed");
  const bytes = await result.arrayBuffer();
  await env.SHOTS.put(key, bytes);
  return new Response(bytes, { headers });
}
