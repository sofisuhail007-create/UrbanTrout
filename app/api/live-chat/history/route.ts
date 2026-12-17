import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdminAuth } from "@/lib/adminAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { isValidLiveChatThreadId, verifyLiveChatToken } from "@/lib/liveChatAuth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

const noCacheHeaders = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
  "Pragma": "no-cache",
  "Expires": "0",
};

export async function GET(request: Request) {
  const { limited } = checkRateLimit(request, 45, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many chat history requests. Please slow down.", messages: [] },
      { status: 429, headers: noCacheHeaders }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const threadId = (searchParams.get("threadId") || "").trim();
    const token = searchParams.get("token") || request.headers.get("x-chat-token");

    if (!isValidLiveChatThreadId(threadId)) {
      return NextResponse.json(
        { success: false, error: "Missing or invalid threadId", messages: [] },
        { status: 400, headers: noCacheHeaders }
      );
    }

    const isAdmin = (await requireAdminAuth(request)) === null;
    if (!isAdmin && !verifyLiveChatToken(threadId, token)) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid or missing chat session token", messages: [] },
        { status: 401, headers: noCacheHeaders }
      );
    }

    const { data: messages, error } = await supabase
      .from("live_chat_messages")
      .select("*")
      .eq("thread_id", threadId)
      .order("created_at", { ascending: true });

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message, messages: [] },
        { headers: noCacheHeaders }
      );
    }

    return NextResponse.json(
      {
        success: true,
        messages: messages || [],
      },
      { headers: noCacheHeaders }
    );

  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message, messages: [] },
      { status: 500, headers: noCacheHeaders }
    );
  }
}
