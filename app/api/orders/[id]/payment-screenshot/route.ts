import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import {
  getOrderForCustomer,
  setOrderUpiScreenshot,
  SCREENSHOT_BUCKET,
} from "@/lib/db/orders";
import { supabaseAdmin } from "@/lib/supabase/server";
import { bustCaches } from "@/lib/revalidate";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "customer") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { id } = await params;
  // Ownership check — getOrderForCustomer scopes by customer_id.
  const order = await getOrderForCustomer(id, session.customerId);
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
  }
  if (!ALLOWED.includes(file.type)) {
    return NextResponse.json(
      { error: "Upload an image (JPG, PNG, WEBP, or HEIC)." },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "Image too large — keep it under 5 MB." }, { status: 400 });
  }
  // An empty (0-byte) file is almost always an iPhone photo still in iCloud
  // that wasn't downloaded locally — it would store a blank screenshot the
  // admin can't view. Reject it so the customer re-picks a real image.
  if (file.size === 0) {
    return NextResponse.json(
      {
        error:
          "That image came through empty. If it's an iPhone photo, open it in Photos first (so it downloads), then upload again.",
      },
      { status: 400 },
    );
  }

  const sb = supabaseAdmin();
  // Ensure the private bucket exists (idempotent — a duplicate just errors,
  // which we ignore). Lets the feature work without manual bucket setup.
  await sb.storage
    .createBucket(SCREENSHOT_BUCKET, {
      public: false,
      fileSizeLimit: MAX_BYTES,
      allowedMimeTypes: ALLOWED,
    })
    .catch(() => {});

  // Stable path per order → re-uploading overwrites the previous screenshot.
  const path = `${session.customerId}/${id}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  const { error: upErr } = await sb.storage.from(SCREENSHOT_BUCKET).upload(path, bytes, {
    contentType: file.type,
    upsert: true,
  });
  if (upErr) {
    return NextResponse.json({ error: upErr.message }, { status: 500 });
  }

  await setOrderUpiScreenshot(id, path);
  bustCaches();
  return NextResponse.json({ ok: true });
}
