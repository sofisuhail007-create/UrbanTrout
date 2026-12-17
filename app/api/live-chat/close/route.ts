import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdminAuth } from "@/lib/adminAuth";
import { checkRateLimit } from "@/lib/rateLimit";
import { isValidLiveChatThreadId, verifyLiveChatToken } from "@/lib/liveChatAuth";
import { escapeHtml, sendTelegramMessage } from "@/lib/telegram";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(request: Request) {
  const { limited } = checkRateLimit(request, 15, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many close requests. Please wait a moment." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const rawThreadId = body.threadId;
    const closedBy = body.closedBy;
    const threadToken = body.threadToken || request.headers.get("x-chat-token");

    if (!isValidLiveChatThreadId(rawThreadId)) {
      return NextResponse.json({ success: false, error: "Missing or invalid threadId" }, { status: 400 });
    }
    const threadId = rawThreadId.trim();

    const isAdmin = (await requireAdminAuth(request)) === null;
    if (!isAdmin && !verifyLiveChatToken(threadId, threadToken)) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid or missing chat session token" },
        { status: 401 }
      );
    }

    const nowIso = new Date().toISOString();
    const isStaffClosing = isAdmin && closedBy === "staff";

    // 1. Mark thread closed in Supabase
    try {
      await supabase.from("live_chat_threads").update({
        status: "closed",
        updated_at: nowIso,
      }).eq("id", threadId);
    } catch (_) {}

    // 2. Insert closing system message into chat
    try {
      await supabase.from("live_chat_messages").insert({
        id: `msg_${Date.now()}_close`,
        thread_id: threadId,
        sender: isStaffClosing ? "staff" : "system",
        sender_name: isStaffClosing ? "Urban Trout Support" : "Session Closed",
        text: "This chat conversation has been ended. Thank you for connecting with Urban Trout! 🐟",
        created_at: nowIso,
      });
    } catch (_) {}

    // 3. Notify Telegram if closed by customer
    if (!isStaffClosing) {
      try {
        const { data: thread } = await supabase
          .from("live_chat_threads")
          .select("customer_name, telegram_message_id")
          .eq("id", threadId)
          .maybeSingle();

        await sendTelegramMessage(
          `🔴 <b>CHAT SESSION ENDED BY VISITOR</b>\n━━━━━━━━━━━━━━━━━━━━\n<b>Visitor:</b> ${escapeHtml(String(thread?.customer_name || "Customer"))}\n<code>#chat_${escapeHtml(threadId)}</code>\n<i>Conversation marked as closed.</i>`,
          "HTML",
          undefined,
          undefined,
          thread?.telegram_message_id ? Number(thread.telegram_message_id) : undefined
        );
      } catch (_) {}
    }

    return NextResponse.json({ success: true, status: "closed" });

  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message }, { status: 500 });
  }
}
