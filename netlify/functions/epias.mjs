export default async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Sadece POST desteklenir." }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const { username, password, endDate } = await req.json();
    if (!username || !password) {
      return new Response(
        JSON.stringify({ error: "EPİAŞ kullanıcı adı ve şifre zorunludur." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    // 1. Geçici TGT al
    const tgtResp = await fetch("https://giris.epias.com.tr/cas/v1/tickets", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/plain",
      },
      body: new URLSearchParams({ username, password }).toString(),
    });

    if (!tgtResp.ok) {
      return new Response(
        JSON.stringify({ error: "EPİAŞ giriş başarısız. Kullanıcı adı veya şifreyi kontrol edin." }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    let tgt = (await tgtResp.text()).trim();
    if (tgt.startsWith("TGT-") === false) {
      const loc = tgtResp.headers.get("location") || "";
      const parts = loc.split("/");
      tgt = parts[parts.length - 1] || tgt;
    }

    // 2. Canlı doğrulama (192 saat) + güvenlik payı için son 10 günü çek
    const nowTR = new Date(Date.now() + 3 * 3600 * 1000);
    const endDay = endDate ? new Date(`${endDate}T23:00:00+03:00`) : nowTR;
    const startDay = new Date(endDay.getTime() - 10 * 24 * 3600 * 1000);

    const fmtIso = (d, endOfDay) => {
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(d.getUTCDate()).padStart(2, "0");
      return `${yyyy}-${mm}-${dd}T${endOfDay ? "23:00:00" : "00:00:00"}+03:00`;
    };

    const dataResp = await fetch(
      "https://seffaflik.epias.com.tr/electricity-service/v1/consumption/data/realtime-consumption",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          TGT: tgt,
        },
        body: JSON.stringify({
          startDate: fmtIso(startDay, false),
          endDate: fmtIso(endDay, true),
        }),
      }
    );

    if (!dataResp.ok) {
      return new Response(
        JSON.stringify({ error: `EPİAŞ veri servisi hata döndürdü (HTTP ${dataResp.status}).` }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }

    const payload = await dataResp.json();
    const items = Array.isArray(payload) ? payload : payload.items || [];
    const valid = items
      .filter((it) => it && it.consumption !== null && it.consumption !== undefined)
      .sort((a, b) => new Date(a.date) - new Date(b.date));

    // EPİAŞ'ta henüz tam toplanmamış son saat (önceki saate göre >%25 ani düşüş) varsa ele
    while (valid.length > 168) {
      const lastVal = Number(valid[valid.length - 1].consumption);
      const prevVal = Number(valid[valid.length - 2].consumption);
      if (prevVal > 0 && lastVal < prevVal * 0.75) {
        valid.pop();
      } else {
        break;
      }
    }

    if (valid.length < 168) {
      return new Response(
        JSON.stringify({ error: `Yeterli saatlik veri alınamadı (Gelen: ${valid.length} saat).` }),
        { status: 422, headers: { "Content-Type": "application/json" } }
      );
    }

    // Canlı backtest için mümkünse 192 saat, değilse 168 saat döndür
    const sliceCount = valid.length >= 192 ? 192 : 168;
    const selected = valid.slice(-sliceCount);
    const values = selected.map((it) => Number(it.consumption));
    const lastDate = selected[selected.length - 1].date;

    return new Response(JSON.stringify({ values, lastDate, count: values.length }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: "Sunucu hatası: " + err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};