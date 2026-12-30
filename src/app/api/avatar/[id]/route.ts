import { generatedAvatarSvg } from "@/lib/avatar-image";
import { readAvatar } from "@/lib/profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return new Response("Not found", { status: 404 });
  }
  const avatar = await readAvatar(userId);
  if (!avatar) return new Response("Not found", { status: 404 });

  if (avatar.kind === "upload" && avatar.bytes) {
    return new Response(new Uint8Array(avatar.bytes), {
      headers: {
        "content-type": "image/webp",
        "cache-control": "public, max-age: 300",
      },
    });
  }

  if (avatar.kind === "oauth" && avatar.oauthImageUrl) {
    try {
      const upstream = await fetch(avatar.oauthImageUrl, {
        redirect: "follow",
        headers: { accept: "image/*" },
      });
      if (upstream.ok) {
        const type = upstream.headers.get("content-type") ?? "image/jpeg";
        if (type.startsWith("image/")) {
          return new Response(upstream.body, {
            headers: {
              "content-type": type,
              "cache-control": "public, max-age: 3600",
            },
          });
        }
      }
    } catch {
      // Fall through to the generated avatar.
    }
  }

  return new Response(generatedAvatarSvg(avatar.displayName, avatar.seed), {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age: 3600",
    },
  });
}
