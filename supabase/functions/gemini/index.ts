// ربط المكتبة بـ Gemini: حفظ المفتاح (للمدير فقط، ولا يعود إلى المتصفح أبدًا)،
// وقراءة صفحة من كتاب PDF قراءة دقيقة تحفظ ضبط النص العربي.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ORIGINS = ["https://shakeraldulaimi9-coder.github.io"];
const API = "https://generativelanguage.googleapis.com/v1beta";
const DEFAULT_MODEL = "gemini-flash-latest";
const FALLBACKS = ["gemini-flash-latest", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-pro-latest", "gemini-flash-lite-latest"];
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
2. انقل الكلمات كما هي دون تصحيح لغوي أو إعادة صياغة، ولا تضف شيئًا من عندك، ولا تحذف شيئًا من النص.
3. انقل التشكيل (الحركات والشدة والتنوين) حيث يظهر مطبوعًا فقط.
4. الآيات القرآنية: اكتبها بين القوسين ﴿ ﴾ برسمها الصحيح الكامل كما في المصحف، مع التشكيل إن كانت مشكولة في الصفحة. إن ظهر رقم الحاشية بعدها فأبقه.
5. الأحاديث والأقوال المنقولة: أبقها بين علامات التنصيص أو الأقواس كما في الصفحة.
6. العناوين: ضع كل عنوان في سطر مستقل يبدأ بـ "# ".
7. اجمع أسطر الفقرة الواحدة في سطر واحد، وافصل بين الفقرات بسطر فارغ. أزل الكشيدة (ـــ) من داخل الكلمات.
8. الحواشي (الهوامش أسفل الصفحة): ضعها في آخر النص بعد سطر فيه "ـــــــــــ" فقط، كل حاشية في سطر يبدأ برقمها بين قوسين مثل (1).
9. أرقام الحواشي داخل المتن: اكتبها بين قوسين بعد الكلمة مباشرة مثل (1).
10. احذف ما ليس من النص: رقم الصفحة، ورأس الصفحة المكرر في أعلاها (عنوان المبحث المتكرر)، والزخارف والإطارات والشعارات، وأي رموز أو حروف شاردة لا معنى لها.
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
    // النسخ لا يحتاج تفكيرًا طويلًا: نطلب أقل تفكير ليكون أسرع، فإن رفض النموذج الإعداد أعدنا بدونه
    const mk = (fast: boolean) => JSON.stringify({
      systemInstruction: { parts: [{ text: PROMPT }] },
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data } }, { text: ctx || "انسخ نص هذه الصفحة." }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 16384, ...(fast ? { thinkingConfig: { thinkingLevel: "low" } } : {}) },
    });
    // نجرّب النموذج المختار، فإن رُفض (غير متاح لهذا المفتاح أو انتهت حصته) ننتقل إلى نماذج أخرى
    const tries = [model, ...FALLBACKS.filter((m) => m !== model)];
    let last: any = null, q429: any = null;
    for (const m of tries) {
      const call = (fast: boolean) => fetch(`${API}/models/${encodeURIComponent(m)}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": s.gemini_key }, body: mk(fast),
      });
      let r = await call(true);
      let j = await r.json().catch(() => ({}));
      if (r.status === 400 && /think/i.test(j?.error?.message ?? "")) { r = await call(false); j = await r.json().catch(() => ({})); }
      if (!r.ok) {
        // مدة الانتظار التي يطلبها Google عند انتهاء الحصة (RetryInfo)
        const ri = (j?.error?.details ?? []).find((d: any) => String(d["@type"] ?? "").includes("RetryInfo"));
        const wait = ri?.retryDelay ? Math.ceil(parseFloat(String(ri.retryDelay))) : 0;
        const qv = (j?.error?.details ?? []).flatMap((d: any) => d.violations ?? []).map((v: any) => v.quotaId ?? v.quotaMetric ?? "").filter(Boolean).join(",");
        last = { status: r.status, message: j?.error?.message ?? "", model: m, wait: Math.max(last?.wait ?? 0, wait), quota: qv };
        if (r.status === 429) q429 = { ...last, wait: Math.max(q429?.wait ?? 0, wait) };
        console.error("gemini", m, r.status, qv, wait, String(last.message).slice(0, 200));
        if ([400, 401, 403].includes(r.status) && !/model|not found|not supported/i.test(last.message)) break;
        continue;
      }
      const cand = j.candidates?.[0];
      const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
      if (!text) { last = { status: 502, message: cand?.finishReason ?? j.promptFeedback?.blockReason ?? "empty", model: m }; console.error("gemini empty", m, last.message); continue; }
      return json({ text, model: m, usage: j.usageMetadata ?? null });
    }
    if (q429) {
      const daily = /PerDay|per_day|Daily/i.test(q429.quota ?? "");
      return json({ error: "quota", daily, retryAfter: q429.wait || 60, message: daily ? "انتهت حصة Gemini اليومية لهذا المفتاح" : `انتهت حصة Gemini المؤقتة؛ إعادة المحاولة بعد ${q429.wait || 60} ثانية` }, 429);
    }
    return json({ error: "gemini_error", status: last?.status, message: `${last?.model}: ${last?.message}` }, 502);
  }

  return json({ error: "bad_action" }, 400);
});
