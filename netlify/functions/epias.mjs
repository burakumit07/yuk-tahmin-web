export default async (req) => {
  const jsonHeaders = { "Content-Type": "application/json; charset=utf-8" };

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Yalnızca POST isteği kabul edilir." }),
      { status: 405, headers: jsonHeaders }
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: "Geçersiz istek gövdesi." }),
      { status: 400, headers: jsonHeaders }
    );
  }

  const username = (body.username || "").trim();
  const password = body.password || "";
  const endDate = (body.endDate || "").trim();

  if (!username || !password) {
    return new Response(
      JSON.stringify({ error: "EPİAŞ kullanıcı adı ve şifre zorunludur." }),
      { status: 400, headers: jsonHeaders }
    );
  }

  // 1. EPİAŞ CAS üzerinden geçici TGT bileti alma (şifre loglanmaz)
  let tgt = "";
  try {
    const casParams = new URLSearchParams();
    casParams.append("username", username);
    casParams.append("password", password);

    const casResp = await fetch("https://giris.epias.com.tr/cas/v1/tickets", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/plain",
      },
      body: casParams.toString(),
    });

    if (!casResp.ok) {
      return new Response(
        JSON.stringify({
          error:
            "EPİAŞ kullanıcı adı veya şifresi hatalı (ya da hesabın web servis erişimi aktif değil).",
        }),
        { status: 401, headers: jsonHeaders }
      );
    }

    const rawText = (await casResp.text()).trim();
    if (rawText.includes("TGT-")) {
      tgt = rawText;
    } else {
      const loc = casResp.headers.get("location") || "";
      if (loc.includes("TGT-")) {
        tgt = loc.split("/").pop().trim();
      }
    }

    if (!tgt) {
      return new Response(
        JSON.stringify({ error: "EPİAŞ'tan geçerli oturum bileti (TGT) alınamadı." }),
        { status: 502, headers: jsonHeaders }
      );
    }
  } catch {
    return new Response(
      JSON.stringify({ error: "EPİAŞ kimlik doğrulama sunucusuna ulaşılamadı." }),
      { status: 502, headers: jsonHeaders }
    );
  }

  // 2. Son 10 günü çekip en güncel 168 saati ayıklama (UTC+3 Türkiye saati)
  let endMs;
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    endMs = Date.parse(`${endDate}T23:00:00+03:00`);
  } else {
    endMs = Date.now();
  }
  const startMs = endMs - 10 * 24 * 60 * 60 * 1000;

  const toTRIso = (ms, hourStr) => {
    const d = new Date(ms + 3 * 3600 * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}T${hourStr}:00:00+03:00`;
  };

  try {
    const dataResp = await fetch(
      "https://seffaflik.epias.com.tr/electricity-service/v1/consumption/data/realtime-consumption",
      {
        method: "POST",
        headers: {
          TGT: tgt,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          startDate: toTRIso(startMs, "00"),
          endDate: toTRIso(endMs, "23"),
        }),
      }
    );

    tgt = ""; // Bellekten temizle

    if (!dataResp.ok) {
      return new Response(
        JSON.stringify({
          error: `EPİAŞ veri servisi hata döndürdü (HTTP ${dataResp.status}).`,
        }),
        { status: 502, headers: jsonHeaders }
      );
    }

    const payload = await dataResp.json();
    const items = payload.items || payload.body?.items || [];

    const valid = items
      .filter((x) => x && x.date && x.consumption !== null && x.consumption !== undefined)
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

    if (valid.length < 168) {
      return new Response(
        JSON.stringify({
          error: `Yeterli saatlik veri dönmedi (Gelen: ${valid.length}, Gerekli: 168 saat).`,
        }),
        { status: 400, headers: jsonHeaders }
      );
    }

    const last168 = valid.slice(-168);
    return new Response(
      JSON.stringify({
        values: last168.map((x) => Number(x.consumption)),
        lastDate: last168[last168.length - 1].date,
      }),
      { status: 200, headers: jsonHeaders }
    );
  } catch {
    tgt = "";
    return new Response(
      JSON.stringify({ error: "EPİAŞ Şeffaflık Platformu veri servisine bağlanılamadı." }),
      { status: 502, headers: jsonHeaders }
    );
  }
};