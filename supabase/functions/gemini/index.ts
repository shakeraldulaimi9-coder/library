// ربط المكتبة بـ Gemini: حفظ المفتاح (للمدير فقط، ولا يعود إلى المتصفح أبدًا)،
// وقراءة صفحة من كتاب PDF قراءة دقيقة تحفظ ضبط النص العربي.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ORIGINS = ["https://shakeraldulaimi9-coder.github.io"];
const API = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODEL = "gemini-2.5-flash";
const MAX_B64 = 18 * 1024 * 1024; // حد Gemini للملفات المضمّنة نحو 20 ميغابايت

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

async function getSettings(): Promise<Record<string, string>> {
  const { data } = await admin.from("app_settings").select("key,value").in("key", ["gemini_key", "gemini_model", "gemini_readers"]);
  const out: Record<string, string> = {};
  for (const r of data ?? []) out[r.key] = r.value;
  return out;
}
async function setSetting(key: string, value: string) {
  await admin.from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() });
}

async function listModels(key: string) {
  const r = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
  return (j.models ?? [])
    .filter((m: any) => (m.supportedGenerationMethods ?? []).includes("generateContent") && /gemini/i.test(m.name))
    .map((m: any) => ({ id: String(m.name).replace(/^models\//, ""), name: m.displayName ?? m.name }));
}

const PROMPT = `أنت خبير في قراءة الكتب العربية المطبوعة والمخطوطة، وفي علوم الشريعة واللغة العربية، وفي رسم المصحف.
المطلوب: انسخ نص هذه الصفحة الواحدة من كتاب عربي نسخًا حرفيًا دقيقًا كما يظهر مطبوعًا على الصفحة.

القواعد:
1. اعتمد على مظهر الصفحة نفسها. طبقة النص المخفية داخل ملف PDF قد تكون تالفة (حروف مبدّلة، مسافات مكان حروف)، فلا تعتمد عليها.
2. انقل الكلمات كما هي دون تصحيح لغوي أو إعادة صياغة، ولا تضف شيئًا من عندك، ولا تحذف شيئًا.
3. انقل التشكيل (الحركات والشدة والتنوين) حيث يظهر مطبوعًا فقط.
4. الآيات القرآنية: اكتبها بين القوسين ﴿ ﴾ برسمها الصحيح الكامل كما في المصحف، مع التشكيل إن كانت مشكولة في الصفحة. إن ظهر رقم الحاشية بعدها فأبقه.
5. الأحاديث والأقوال المنقولة: أبقها بين علامات التنصيص أو الأقواس كما في الصفحة.
6. العناوين: ضع كل عنوان في سطر مستقل يبدأ بـ "# ".
7. اجمع أسطر الفقرة الواحدة في سطر واحد، وافصل بين الفقرات بسطر فارغ. أزل الكشيدة (ـــ) من داخل الكلمات.
8. الحواشي (الهوامش أسفل الصفحة): ضعها في آخر النص بعد سطر فيه "ـــــــــــ" فقط، كل حاشية في سطر يبدأ برقمها بين قوسين مثل (1).
9. أرقام الحواشي داخل المتن: اكتبها بين قوسين بعد الكلمة مباشرة مثل (1).
10. لا تكتب رقم الصفحة ولا رأس الصفحة المكرر في أعلاها (عنوان المبحث المتكرر) إلا إن كان جزءًا من المتن.
11. الرموز مثل ﷺ و﵁ و﵀: اكتبها برموزها العربية أو بعبارتها (صلى الله عليه وسلم، رضي الله عنه، رحمه الله) كما يقتضي السياق.
12. إن كانت الصفحة فارغة أو صورة بلا نص فاكتب: [صفحة بلا نص]
أخرج النص فقط، بلا أي مقدمة أو تعليق أو تنسيق Markdown غير ما ذُكر.`;

Deno.serve(async (req) => {
  const h = cors(req.headers.get("origin") ?? "");
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), { status, headers: { ...h, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: "unauthorized" }, 401);
  const { data: prof } = await admin.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  const isAdmin = !!prof?.is_admin;

  const body = await req.json().catch(() => ({}));
  const s = await getSettings();
  const model = s.gemini_model || DEFAULT_MODEL;
  const readers = s.gemini_readers === "1";

  if (body.action === "status") {
    return json({
      configured: !!s.gemini_key,
      model,
      readers,
      canRead: !!s.gemini_key && (isAdmin || readers),
      masked: isAdmin && s.gemini_key ? s.gemini_key.slice(0, 4) + "…" + s.gemini_key.slice(-4) : undefined,
    });
  }

  if (body.action === "save") {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    if (typeof body.key === "string" && body.key.trim()) {
      const key = body.key.trim();
      try { await listModels(key); } catch (e) { return json({ error: "bad_key", message: String((e as Error).message) }, 400); }
      await setSetting("gemini_key", key);
    }
    if (body.remove === true) await admin.from("app_settings").delete().eq("key", "gemini_key");
    if (typeof body.model === "string" && /^[\w.\-]{3,80}$/.test(body.model)) await setSetting("gemini_model", body.model);
    if (typeof body.readers === "boolean") await setSetting("gemini_readers", body.readers ? "1" : "0");
    return json({ ok: true });
  }

  if (body.action === "models") {
    if (!isAdmin) return json({ error: "forbidden" }, 403);
    if (!s.gemini_key) return json({ error: "not_configured" }, 400);
    try { return json({ models: await listModels(s.gemini_key), model }); }
    catch (e) { return json({ error: "gemini_error", message: String((e as Error).message) }, 502); }
  }

  if (body.action === "read") {
    if (!s.gemini_key) return json({ error: "not_configured" }, 400);
    if (!isAdmin && !readers) return json({ error: "forbidden" }, 403);
    const data = String(body.data ?? "");
    const mime = body.mime === "image/jpeg" || body.mime === "image/png" ? body.mime : "application/pdf";
    if (!data || data.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) return json({ error: "bad_data" }, 400);
    const hint = typeof body.hint === "string" ? body.hint.slice(0, 12000) : "";
    const ctx = [
      typeof body.title === "string" && body.title ? `عنوان الكتاب: ${body.title.slice(0, 200)}` : "",
      hint ? `للمساعدة فقط، هذا نص استُخرج آليًا من الصفحة نفسها وقد يحتوي أخطاء في الحروف أو المسافات أو ترتيب الأسطر، والمرجع هو الصفحة نفسها:\n<<<\n${hint}\n>>>` : "",
    ].filter(Boolean).join("\n\n");
    const r = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": s.gemini_key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PROMPT }] },
        contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data } }, { text: ctx || "انسخ نص هذه الصفحة." }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 16384 },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: "gemini_error", status: r.status, message: j?.error?.message ?? "" }, 502);
    const cand = j.candidates?.[0];
    const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
    if (!text) return json({ error: "empty", reason: cand?.finishReason ?? j.promptFeedback?.blockReason ?? "" }, 502);
    return json({ text, model, usage: j.usageMetadata ?? null });
  }

  return json({ error: "bad_action" }, 400);
});
