const vercel = /^https:\/\/[a-z0-9-]+\.vercel\.app\/?$/;
const fly = /^https:\/\/[a-z0-9-]+\.fly\.dev\/?$/;
export function deploymentOrigin(url: string, creator?: string) {
  if (creator === "vercel[bot]") return vercel.test(url);
  if (creator === "github-actions[bot]" || creator === "fly[bot]") return fly.test(url);
  return creator === undefined && (vercel.test(url) || fly.test(url));
}
export function trustedDeployment(login: string | undefined) {
  return login === "vercel[bot]" || login === "github-actions[bot]" || login === "fly[bot]";
}
