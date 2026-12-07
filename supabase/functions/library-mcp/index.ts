// خادم MCP لمكتبة الرحيق المختوم: يتيح لـ Claude البحث في نصوص الكتب وقراءتها.
// يُنشر كـ Supabase Edge Function (بدون تحقق JWT) ويُحمى بمفتاح سري MCP_ACCESS_KEY.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const ACCESS_KEY = Deno.env.get("MCP_ACCESS_KEY") ?? "";

const INSTRUCTIONS = `هذا خادم "مكتبة الرحيق المختوم". عند السؤال عن كتاب أو موضوع موجود في المكتبة:
- أجب فقط من نصوص الكتب التي تعيدها أدوات هذا الخادم، ولا تُضِف معلومات من خارجها.
- ابدأ بـ search_library بكلمات مفتاحية من السؤال (جرّب صيغًا وكلمات بديلة إن لم تظهر نتائج)، ثم اقرأ ما حول المقطع بـ read_book عند الحاجة.
- اذكر لكل معلومة اسم الكتاب ورقم الصفحة أو المقطع.
- إن لم تجد الجواب في المكتبة فقل صراحة إنه غير موجود فيها.`;

const TOOLS = [
  {
    name: "list_books",
    description: "يعرض كتب المكتبة (المعرّف، العنوان، المؤلف، التصنيف، السنة، عدد الصفحات، وهل نصّه مفهرس). يمكن التصفية بكلمة من العنوان أو المؤلف أو بالتصنيف.",
    inputSchema: { type: "object", properties: {
      query: { type: "string", description: "كلمة من العنوان أو المؤلف (اختياري)" },
      category: { type: "string", description: "التصنيف (اختياري)" },
    } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_library",
    description: "يبحث في النص الكامل لكتب المكتبة ويعيد أكثر المقاطع صلة مع اسم الكتاب ورقم الصفحة/المقطع. استخدمه أولًا للإجابة عن أي سؤال.",
    inputSchema: { type: "object", required: ["query"], properties: {
      query: { type: "string", description: "كلمات البحث بالعربية أو غيرها" },
      book_id: { type: "string", description: "لحصر البحث في كتاب واحد (اختياري)" },
      limit: { type: "integer", minimum: 1, maximum: 25, default: 8 },
    } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_book",
    description: "يقرأ نص كتاب متتابعًا بدءًا من مقطع معيّن (كل مقطع صفحة في كتب PDF). استخدمه لقراءة سياق مقطع وجدته أو لتلخيص فصل.",
    inputSchema: { type: "object", required: ["book_id"], properties: {
      book_id: { type: "string" },
      from: { type: "integer", minimum: 1, default: 1, description: "رقم أول مقطع" },
      count: { type: "integer", minimum: 1, maximum: 20, default: 5 },
    } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_book",
    description: "يعيد بيانات كتاب واحد: العنوان والمؤلف والتصنيف والنبذة وعدد المقاطع.",
    inputSchema: { type: "object", required: ["book_id"], properties: { book_id: { type: "string" } } },
    annotations: { readOnlyHint: true },
  },
];

const norm = (s: string) => s.normalize("NFC")
  .replace(/[ً-ٰٟـ]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .toLowerCase().replace(/\s+/g, " ").trim();
const UUID = /^[0-9a-f-]{36}$/i;
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n) + " …" : t);
const loc = (r: { page: number | null; chunk_no: number }) => (r.page ? `صفحة ${r.page}` : `مقطع ${r.chunk_no}`);

async function callTool(name: string, a: Record<string, unknown>): Promise<string> {
  if (name === "list_books") {
    let q = sb.from("books").select("id,title,author,category,year,pages,chunk_count,indexed").order("title");
    if (typeof a.category === "string" && a.category) q = q.eq("category", a.category);
    const { data, error } = await q;
    if (error) throw error;
    let rows = data ?? [];
    if (typeof a.query === "string" && a.query.trim()) {
      const k = norm(a.query);
      rows = rows.filter((b) => norm(`${b.title} ${b.author ?? ""}`).includes(k));
    }
    if (!rows.length) return "لا توجد كتب مطابقة في المكتبة.";
    return rows.map((b) => `- ${b.title}${b.author ? " — " + b.author : ""}${b.year ? " (" + b.year + ")" : ""}` +
      `${b.category ? " [" + b.category + "]" : ""} | المعرّف: ${b.id} | ${b.indexed ? b.chunk_count + " مقطع مفهرس" : "النص غير مفهرس"}`).join("\n");
  }
  if (name === "search_library") {
    const raw = String(a.query ?? "").trim();
    if (!raw) return "اكتب كلمات للبحث.";
    const bookId = typeof a.book_id === "string" && UUID.test(a.book_id) ? a.book_id : null;
    const n = Math.min(25, Math.max(1, Number(a.limit) || 8));
    const q = norm(raw);
    let { data, error } = await sb.rpc("search_chunks", { q, b: bookId, n });
    if (error) throw error;
    if (!data?.length) {
      const words = q.split(" ").filter((w) => w.length > 1);
      if (words.length > 1) ({ data, error } = await sb.rpc("search_chunks", { q: words.join(" or "), b: bookId, n }));
      if (error) throw error;
    }
    if (!data?.length) return `لم يُعثر على "${raw}" في نصوص المكتبة. جرّب كلمات أخرى، أو تأكد بـ list_books أن الكتاب مفهرس.`;
    return data.map((r: any, i: number) =>
      `[${i + 1}] «${r.title}»${r.author ? " — " + r.author : ""} | ${loc(r)} | book_id=${r.book_id} | chunk=${r.chunk_no}\n${clip(r.content, 1500)}`
    ).join("\n\n---\n\n");
  }
  if (name === "read_book") {
    const id = String(a.book_id ?? "");
    if (!UUID.test(id)) return "معرّف الكتاب غير صحيح.";
    const from = Math.max(1, Number(a.from) || 1), count = Math.min(20, Math.max(1, Number(a.count) || 5));
    const { data: book } = await sb.from("books").select("title,chunk_count").eq("id", id).maybeSingle();
    if (!book) return "الكتاب غير موجود.";
    const { data, error } = await sb.from("book_chunks").select("chunk_no,page,content").eq("book_id", id)
      .gte("chunk_no", from).lt("chunk_no", from + count).order("chunk_no");
    if (error) throw error;
    if (!data?.length) return `لا يوجد نص في «${book.title}» من المقطع ${from}. عدد مقاطعه ${book.chunk_count}.`;
    const last = data[data.length - 1].chunk_no;
    return `«${book.title}» — المقاطع ${from} إلى ${last} من ${book.chunk_count}\n\n` +
      data.map((r) => `== ${loc(r)} ==\n${r.content}`).join("\n\n") +
      (last < book.chunk_count ? `\n\n(للمتابعة: from=${last + 1})` : "\n\n(نهاية الكتاب)");
  }
  if (name === "get_book") {
    const id = String(a.book_id ?? "");
    if (!UUID.test(id)) return "معرّف الكتاب غير صحيح.";
    const { data: b } = await sb.from("books").select("*").eq("id", id).maybeSingle();
    if (!b) return "الكتاب غير موجود.";
    return [`العنوان: ${b.title}`, `المؤلف: ${b.author ?? "غير مذكور"}`, `التصنيف: ${b.category ?? "-"}`,
      `السنة: ${b.year ?? "-"}`, `الصيغة: ${b.kind}`, `الصفحات: ${b.pages ?? "-"}`,
      `المقاطع المفهرسة: ${b.chunk_count}`, `النبذة: ${b.notes ?? "-"}`].join("\n");
  }
  throw new Error("أداة غير معروفة: " + name);
}

async function handle(m: any) {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id ?? null, error: { code, message } });
  if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(-32600, "Invalid Request");
  if (m.id === undefined) return null; // notification
  switch (m.method) {
    case "initialize":
      return reply({
        protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "sources-library", title: "مكتبة الرحيق المختوم", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS });
    case "tools/call":
      try {
        const text = await callTool(m.params?.name, m.params?.arguments ?? {});
        return reply({ content: [{ type: "text", text }] });
      } catch (e) {
        return reply({ content: [{ type: "text", text: "خطأ: " + (e as Error).message }], isError: true });
      }
    default: return fail(-32601, "Method not found");
  }
}

function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const given = url.searchParams.get("key") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!ACCESS_KEY || !safeEq(given, ACCESS_KEY)) return new Response("Unauthorized", { status: 401 });
  if (req.method === "DELETE") return new Response(null, { status: 200 });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  let body: any;
  try { body = await req.json(); } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const list = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(list.map(handle))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? out : out[0]);
});
