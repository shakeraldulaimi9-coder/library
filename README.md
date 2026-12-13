# مكتبة الرحيق المختوم

موقع لحفظ كتب المصادر (PDF وWord) يعمل على GitHub Pages، مع Supabase للحفظ وتسجيل الدخول، وخادم MCP يتيح لـ Claude قراءة الكتب والإجابة منها.

- `index.html` و`config.js`: الموقع.
- `supabase/schema.sql`: الجداول وقواعد الحماية (المستخدم المسجّل يقرأ وينزّل، والمدير وحده يضيف ويعدّل ويحذف).
- `supabase/functions/gemini`: ربط Gemini (حفظ المفتاح في الخادم، وقراءة صفحة الكتاب قراءة مضبوطة).
- `supabase/functions/library-mcp`: خادم MCP (أدوات: list_books, search_library, read_book, get_book).

## جعل حساب ما مديرًا
```sql
update public.profiles set is_admin = true where email = 'you@example.com';
```

## ربط المكتبة بـ Claude
أضف موصلًا مخصصًا (Custom connector) في Claude بالرابط:
`https://ekrhtzwrbugcdryfkltq.supabase.co/functions/v1/library-mcp?key=<MCP_ACCESS_KEY>`
