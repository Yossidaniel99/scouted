import { botAvatarSvg } from "@/lib/bot-avatar";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ seed: string }> },
) {
  const { seed } = await context.params;
  const svg = botAvatarSvg(decodeURIComponent(seed).slice(0, 64));
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=86400",
    },
  });
}
