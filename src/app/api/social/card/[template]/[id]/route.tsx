import { ImageResponse } from "next/og";
import { loadSocialCardModel } from "@/lib/social/card-data";
import { SocialCardView } from "@/lib/social/card-view";
import { isIsoDate } from "@/lib/social/dates";
import { socialApiToken, socialRequestAuthorized, socialPreviewCookieAuthorized } from "@/lib/social/auth";
import { socialCardCache } from "@/lib/social/lru";
import { fetchCardImageDataUri, sparklineDataUri } from "@/lib/social/media";
import { isMediaEnabled } from "@/lib/media-flag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const renderState = globalThis as unknown as { socialCardRenderChain?: Promise<unknown> };

/** Render one card at a time so concurrent requests cannot stack image buffers on the 512 MB server. */
function renderCardOnce<T>(work: () => Promise<T>): Promise<T> {
  const previous = renderState.socialCardRenderChain ?? Promise.resolve();
  const run = previous.then(work, work);
  renderState.socialCardRenderChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ template: string; id: string }> },
) {
  if (!socialApiToken()) return new Response("Not found", { status: 404 });
  if (!socialRequestAuthorized(request) && !socialPreviewCookieAuthorized(request)) {
    return new Response("Forbidden", { status: 403 });
  }
  const { template, id } = await context.params;
  const date = new URL(request.url).searchParams.get("date");
  if (date && !isIsoDate(date)) {
    return new Response("Invalid date", { status: 400 });
  }
  const cacheKey = `${template}:${id}:${date ?? ""}`;
  const cached = socialCardCache().get(cacheKey);
  if (cached) {
    return new Response(Buffer.from(cached), {
      headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" },
    });
  }

  const model = await loadSocialCardModel(template, decodeURIComponent(id), date);
  if (!model) return new Response("Not found", { status: 404 });

  const bytes = await renderCardOnce(async () => {
    let photo: string | null = null;
    let logo: string | null = null;
    let spark: string | null = null;
    if (model.kind === "player") {
      const first = model.spark[0] ?? 0;
      const last = model.spark[model.spark.length - 1] ?? 0;
      const tone = last < first ? "#ff6b7a" : "#3dd68c";
      if (isMediaEnabled()) {
        [photo, logo] = await Promise.all([
          fetchCardImageDataUri(model.photoUrl, 220),
          fetchCardImageDataUri(model.clubLogoUrl, 64),
        ]);
      }
      spark = sparklineDataUri(model.spark, tone);
    }
    const image = new ImageResponse(
      <SocialCardView model={model} photo={photo} logo={logo} spark={spark} />,
      { width: 1200, height: 675 },
    );
    const rendered = new Uint8Array(await image.arrayBuffer());
    socialCardCache().set(cacheKey, rendered);
    return rendered;
  });
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": "image/png", "cache-control": "private, max-age=3600" },
  });
}
