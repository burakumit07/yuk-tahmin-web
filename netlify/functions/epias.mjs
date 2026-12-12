export default async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Yalnızca POST desteklenir." }), { status: 405 });
  }

  try {
    const { username, password, endDate, inputHours } = await req.json();
    if (!username || !password) {
      return new Response(JSON.stringify({ error: "Kullanıcı adı ve şifre zorunludur." }), { status: 400 });
    }

    const reqInput = [24, 48, 72, 168, 720].includes(Number(inputHours)) ? Number(inputHours) : 168;
    const neededHours = reqInput + 24;
    const daysBack = Math.ceil(neededHours / 24) + 2;

    const tgtRes = await fetch("https://giris.epias.com.tr/cas/v1/tickets", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/plain",
      },
      body: new URLSearchParams({ username, password }),
    });

    if (!tgtRes.ok) {
      return new Response(
        JSON.stringify({ error: "EPİAŞ girişi başarısız. Kullanıcı adı veya şifrenizi kontrol edin." }),
        { status: 401 }
      );
    }

    const tgtLocation = tgtRes.headers.get("location");
    const tgt = tgtLocation ? tgtLocation.split("/").pop() : (await tgtRes.text()).trim();

    const endObj = endDate ? new Date(`${endDate}T23:00:00+03:00`) : new Date();
    const startObj = new Date(endObj.getTime() - daysBack * 24 * 3600 * 1000);

    const toIsoTR = (d) => {
      const tr = new Date(d.getTime() + 3 * 3600 * 1000);
      return tr.toISOString().slice(0, 19) + "+03:00";
    };

    const consRes = await fetch(
      "https://seffaflik.epias.com.tr/electricity-service/v1/consumption/data/realtime-consumption",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          TGT: tgt,
        },
        body: JSON.stringify({
          startDate: toIsoTR(startObj),
          endDate: toIsoTR(endObj),
        }),
      }
    );

    if (!consRes.ok) {
      const errTxt = await consRes.text();
      return new Response(
        JSON.stringify({ error: `EPİAŞ tüketim verisi alınamadı (${consRes.status}): ${errTxt.slice(0, 140)}` }),
        { status: 502 }
      );
    }

    const payload = await consRes.json();
    const items = payload.items || payload.body?.items || [];
    items.sort((a, b) => new Date(a.date) - new Date(b.date));

    const sliced = items.slice(-neededHours);
    if (sliced.length < reqInput) {
      return new Response(
        JSON.stringify({ error: `Yetersiz saatlik veri döndü (${sliced.length} saat, gereken: ${reqInput}).` }),
        { status: 422 }
      );
    }

    const values = sliced.map((x) => Number(x.consumption ?? x.value ?? NaN));
    const lastDate = sliced[sliced.length - 1]?.date || null;

    return new Response(JSON.stringify({ values, lastDate, count: values.length }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: "Sunucu hatası: " + err.message }), { status: 500 });
  }
};