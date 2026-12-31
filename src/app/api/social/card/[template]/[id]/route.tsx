import { ImageResponse } from "next/og";
import { loadSocialCardModel } from "@/lib/social/card-data";
import { SocialCardView } from "@/lib/social/card-view";
import { isIsoDate } from "@/lib/social/dates";
import { socialCardCache } from "@/lib/social/lru";
import { fetchCardImageDataUri, sparklineDataUri } from "@/lib/social/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IMMUTABLE = "public, max-age=31536000, immutable";

export async function GET(
  request: Request,
  context: { params: Promise<{ template: string; id: string }> },
) {
  const { template, id } = await context.params;
  const date = new URL(request.url).searchParams.get("date");
  if (date && !isIsoDate(date)) {
    return new Response("Invalid date", { status: 400 });
  }
  const cacheKey = `${template}:${id}:${date ?? ""}`;
  const cached = socialCardCache().get(cacheKey);
  if (cached) {
    return new Response(Buffer.from(cached), {
      headers: { "content-type": "image/png", "cache-control": IMMUTABLE },
    });
  }

  const model = await loadSocialCardModel(template, decodeURIComponent(id), date);
  if (!model) return new Response("Not found", { status: 404 });

  let photo: string | null = null;
  let logo: string | null = null;
  let spark: string | null = null;
  if (model.kind === "player") {
    const tone = model.changePct < 0 ? "#ff6b7a" : "#3dd68c";
    [photo, logo] = await Promise.all([
      fetchCardImageDataUri(model.photoUrl, 220),
      fetchCardImageDataUri(model.clubLogoUrl, 64),
    ]);
    spark = sparklineDataUri(model.spark, tone);
  }

  const image = new ImageResponse(
    <SocialCardView model={model} photo={photo} logo={logo} spark={spark} />,
    { width: 1200, height: 675 },
  );
  const bytes = new Uint8Array(await image.arrayBuffer());
  socialCardCache().set(cacheKey, bytes);
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": "image/png", "cache-control": IMMUTABLE },
  });
}
