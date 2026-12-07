// يعطي روابط موقّعة مؤقتة لرفع الكتب إلى Cloudflare R2 وتنزيلها.
// الرفع والحذف للمدير فقط، والتنزيل لأي مستخدم مسجّل.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const ACCOUNT = "4007051eb7d6abe4294e5bbed37bdbf1";
const BUCKET = "rahiq-books";
const ORIGINS = ["https://shakeraldulaimi9-coder.github.io"];
const KEY_RE = /^books\/[0-9a-f-]{36}\.(pdf|docx|doc)$/;
const BASE = `https://${ACCOUNT}.r2.cloudflarestorage.com/${BUCKET}/`;

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

function cors(origin: string) {
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get("origin") ?? "");
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...h, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const keyId = Deno.env.get("R2_ACCESS_KEY_ID"), secret = Deno.env.get("R2_SECRET_ACCESS_KEY");
  if (!keyId || !secret) return json({ error: "r2_not_configured" }, 500);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: "unauthorized" }, 401);
  const { data: prof } = await admin.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  const isAdmin = !!prof?.is_admin;

  const body = await req.json().catch(() => ({}));
  const aws = new AwsClient({ accessKeyId: keyId, secretAccessKey: secret, service: "s3", region: "auto" });

  if (body.action === "put") {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    if (!KEY_RE.test(String(body.key))) return json({ error: "bad_key" }, 400);
    const u = new URL(BASE + body.key);
    u.searchParams.set("X-Amz-Expires", "3600");
    const signed = await aws.sign(new Request(u, { method: "PUT" }), { aws: { signQuery: true } });
    return json({ url: signed.url });
  }

  if (body.action === "get") {
    if (!KEY_RE.test(String(body.key))) return json({ error: "bad_key" }, 400);
    const u = new URL(BASE + body.key);
    u.searchParams.set("X-Amz-Expires", "900");
    if (typeof body.filename === "string" && body.filename) {
      const name = body.filename.slice(0, 200);
      u.searchParams.set("response-content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    }
    const signed = await aws.sign(new Request(u, { method: "GET" }), { aws: { signQuery: true } });
    return json({ url: signed.url });
  }

  if (body.action === "delete") {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    const keys = Array.isArray(body.keys) ? body.keys.filter((k: unknown) => KEY_RE.test(String(k))) : [];
    for (const k of keys) await aws.fetch(BASE + k, { method: "DELETE" });
    return json({ deleted: keys.length });
  }

  return json({ error: "bad_action" }, 400);
});
