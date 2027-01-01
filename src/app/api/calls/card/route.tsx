import { ImageResponse } from "next/og";
import { BestCallCardView } from "@/lib/best-call-card";
import { readYesterdayBestCall } from "@/lib/yesterday-best-call";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const renderState = globalThis as unknown as { bestCallRenderChain?: Promise<unknown> };

function renderCardOnce<T>(work: () => Promise<T>): Promise<T> {
  const previous = renderState.bestCallRenderChain ?? Promise.resolve();
  const run = previous.then(work, work);
  renderState.bestCallRenderChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function GET() {
  const reveal = await readYesterdayBestCall();
  const bytes = await renderCardOnce(async () => {
    const image = new ImageResponse(<BestCallCardView reveal={reveal} />, {
      width: 1200,
      height: 675,
    });
    return new Uint8Array(await image.arrayBuffer());
  });
  return new Response(Buffer.from(bytes), {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=300",
    },
  });
}
