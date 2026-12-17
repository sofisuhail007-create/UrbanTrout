import { NextRequest, NextResponse } from "next/server";
import { resolvePaySlugRedirect } from "@/lib/payRedirect";
import { checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { limited } = checkRateLimit(request, 30, 60 * 1000);
  if (limited) {
    return NextResponse.json({ error: "Too many redirect requests" }, { status: 429 });
  }
  const { slug } = await params;
  return resolvePaySlugRedirect(request.url, slug);
}
