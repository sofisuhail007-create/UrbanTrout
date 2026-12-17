import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { notifyLiveChatMessage } from "@/lib/telegram";
import { checkRateLimit } from "@/lib/rateLimit";
import { requireAdminAuth } from "@/lib/adminAuth";
import { isValidLiveChatThreadId, signLiveChatToken, verifyLiveChatToken } from "@/lib/liveChatAuth";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(request: Request) {
  // Rate limit: max 25 messages per minute per IP
  const { limited } = checkRateLimit(request, 25, 60 * 1000);
  if (limited) {
    return NextResponse.json(
      { success: false, error: "Too many messages. Please wait a moment." },
      { status: 429 }
    );
  }

  try {
    const body = await request.json();
    const { threadId: rawThreadId, senderName, email, phone, locality, text, recaptchaToken } = body;
    const threadToken = body.threadToken || request.headers.get("x-chat-token");

    if (!isValidLiveChatThreadId(rawThreadId) || !text || !String(text).trim()) {
      return NextResponse.json(
        { success: false, error: "Missing or invalid threadId or message text." },
        { status: 400 }
      );
    }
    const threadId = rawThreadId.trim();

    // Check existing thread ownership BEFORE modifying thread or notifying Telegram (fail closed on lookup error)
    const isAdmin = (await requireAdminAuth(request)) === null;
    const { data: existingThread, error: threadLookupErr } = await supabase
      .from("live_chat_threads")
      .select("telegram_message_id")
      .eq("id", threadId)
      .maybeSingle();

    if (threadLookupErr) {
      console.error("[live-chat/send] Thread ownership lookup failed:", threadLookupErr.message);
      return NextResponse.json(
        { success: false, error: "Chat session temporarily unavailable. Please retry." },
        { status: 503 }
      );
    }

    if (existingThread && !isAdmin && !verifyLiveChatToken(threadId, threadToken)) {
      return NextResponse.json(
        { success: false, error: "Unauthorized: Invalid or missing chat session token." },
        { status: 401 }
      );
    }

    // Fail-closed reCAPTCHA v3 verification when secret is configured
    if (process.env.RECAPTCHA_SECRET_KEY) {
      if (!recaptchaToken) {
        return NextResponse.json(
          { success: false, error: "Security verification required. Please refresh and try again." },
          { status: 403 }
        );
      }
      try {
        const verifyRes = await fetch("https://www.google.com/recaptcha/api/siteverify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            secret: process.env.RECAPTCHA_SECRET_KEY,
            response: String(recaptchaToken),
          }).toString(),
        });
        const verifyData = await verifyRes.json();
        if (!verifyData.success || (typeof verifyData.score === "number" && verifyData.score < 0.2)) {
          return NextResponse.json(
            { success: false, error: "Security check failed. Please try again." },
            { status: 403 }
          );
        }
      } catch (rcErr) {
        console.error("reCAPTCHA verification error:", rcErr);
        return NextResponse.json(
          { success: false, error: "Security check could not be verified. Please retry." },
          { status: 502 }
        );
      }
    }

    const cleanText = String(text).trim().slice(0, 2000);
    const rawDigits = phone ? String(phone).replace(/\D/g, "") : "";
    const cleanPhone = rawDigits.length >= 10 ? rawDigits.slice(-10) : undefined;
    const cleanEmail = email && typeof email === "string" ? email.trim().toLowerCase().slice(0, 100) : undefined;
    const name = String(senderName || "Website Visitor").trim().slice(0, 80) || "Website Visitor";
    const cleanLocality = String(locality || "Srinagar").trim().slice(0, 80) || "Srinagar";

    // Strict Phone Validation if phone is submitted
    if (cleanPhone) {
      const isFakeSequence = ["1234567890", "0123456789", "9876543210", "0987654321", "9898989898", "9191919191", "9090909090", "9999900000"].includes(cleanPhone);
      const isRepeated = /^(\d)\1{9}$/.test(cleanPhone);
      const uniqueDigits = new Set(cleanPhone.split("")).size;
      const isValidMobile = /^[6-9]\d{9}$/.test(cleanPhone);

      if (!isValidMobile || isRepeated || isFakeSequence || uniqueDigits < 4) {
        return NextResponse.json(
          { success: false, error: "Please provide a genuine 10-digit mobile number." },
          { status: 400 }
        );
      }
    }

    // Strict Email Validation if email is submitted
    if (cleanEmail) {
      const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10}$/;
      if (!emailRegex.test(cleanEmail)) {
        return NextResponse.json(
          { success: false, error: "Please provide a valid email address." },
          { status: 400 }
        );
      }
    }

    const nowIso = new Date().toISOString();
    const messageId = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    // 1. Ensure thread exists and check for existing telegram_message_id
    let existingTelegramMsgId: number | undefined = existingThread?.telegram_message_id
      ? Number(existingThread.telegram_message_id)
      : undefined;
    try {
      await supabase.from("live_chat_threads").upsert({
        id: threadId,
        customer_name: name,
        customer_phone: cleanPhone || null,
        customer_locality: cleanLocality,
        status: "active",
        last_message: cleanText,
        last_message_at: nowIso,
        updated_at: nowIso,
      }, { onConflict: "id" });
    } catch (threadErr) {
      console.warn("Could not upsert live_chat_threads:", threadErr);
    }

    // 2. Insert message into live_chat_messages
    try {
      await supabase.from("live_chat_messages").insert({
        id: messageId,
        thread_id: threadId,
        sender: "customer",
        sender_name: name,
        text: cleanText,
        created_at: nowIso,
      });
    } catch (msgErr) {
      console.warn("Could not insert into live_chat_messages:", msgErr);
    }

    // 3. Send Telegram Notification (Chained to existing thread if follow-up)
    let telegramMsgId: number | undefined;
    try {
      const tgRes = await notifyLiveChatMessage({
        threadId,
        senderName: name,
        phone: cleanPhone,
        email: cleanEmail,
        locality,
        text: cleanText,
        parentTelegramMsgId: existingTelegramMsgId,
      });

      if (tgRes?.ok && tgRes.result?.message_id) {
        telegramMsgId = tgRes.result.message_id;
        // If this was the first message in thread, store its message_id
        if (!existingTelegramMsgId) {
          try {
            await supabase.from("live_chat_threads").update({
              telegram_message_id: telegramMsgId,
              telegram_chat_id: String(tgRes.result.chat?.id || ""),
            }).eq("id", threadId);
          } catch (_) {}
        }
      }
    } catch (tgErr) {
      console.warn("Failed to notify Telegram:", tgErr);
    }

    const issuedToken = signLiveChatToken(threadId);

    return NextResponse.json({
      success: true,
      messageId,
      telegramNotified: !!telegramMsgId,
      ...(issuedToken ? { threadToken: issuedToken } : {}),
    });

  } catch (error: any) {
    console.error("Live Chat Send error:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to send message." },
      { status: 500 }
    );
  }
}
