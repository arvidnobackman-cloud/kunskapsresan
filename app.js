// Kunskapsresan – lärapp med 4 ämnen × 100 nivåer.
// Lektioner och quiz skrivs av Claude (capability "sample") utifrån kursplanen i kurser.js.
// Framsteg sparas i db (per person) om det finns, annars i webbläsaren.

(() => {
  "use strict";

  const KURSER = window.KURSER;
  const AMNEN = ["kvant", "kemi", "astro", "matte"];
  const GODKANT = 4; // rätt av 5 för att klara en nivå

  const NIVAGRUPPER = [
    { fran: 1, till: 10, namn: "Nybörjare", publik: "en nyfiken nybörjare runt 10–12 år utan förkunskaper. Använd enkla ord, vardagsexempel och inga formler utom de allra enklaste" },
    { fran: 11, till: 30, namn: "Grundläggande", publik: "en elev på högstadienivå. Förklara tydligt, med konkreta exempel och enkla formler" },
    { fran: 31, till: 55, namn: "Fördjupning", publik: "en elev på gymnasienivå. Använd formler och räkneexempel när det passar" },
    { fran: 56, till: 80, namn: "Avancerad", publik: "en universitetsstudent. Var matematiskt korrekt, använd härledningar och fackbegrepp" },
    { fran: 81, till: 100, namn: "Expert", publik: "en blivande forskare. Var precis och djup, nämn viktiga resultat, metoder och öppna frågor" }
  ];
  const gruppFor = (n) => NIVAGRUPPER.find((g) => n >= g.fran && n <= g.till);

  // ---------- Tillstånd ----------
  let framsteg = tomtFramsteg(); // { amne: { klara: [nivånummer...] } }
  let vy = { namn: "hem" };      // hem | amne | niva
  let sample = null;             // Claude, om tillgänglig
  let db = null, anvId = null;
  let lektionsCache = {};        // nyckel "amne-n" -> lektion (bara i minnet + localStorage)

  function tomtFramsteg() {
    const f = {};
    for (const a of AMNEN) f[a] = { klara: [] };
    return f;
  }

  // ---------- Lagring ----------
  const LS_NYCKEL = "kunskapsresan-framsteg-v1";
  const LS_LEKTION = "kunskapsresan-lektion-v1-";
  function lasLokalt() {
    try {
      const r = localStorage.getItem(LS_NYCKEL);
      if (r) slaIhop(JSON.parse(r));
    } catch (_) { /* ingen lagring */ }
  }
  function slaIhop(data) {
    if (!data || typeof data !== "object") return;
    for (const a of AMNEN) {
      const lista = data[a] && Array.isArray(data[a].klara) ? data[a].klara : [];
      const s = new Set(framsteg[a].klara);
      for (const n of lista) if (Number.isInteger(n) && n >= 1 && n <= 100) s.add(n);
      framsteg[a].klara = [...s].sort((x, y) => x - y);
    }
  }
  let sparaTimer = null;
  function spara() {
    try { localStorage.setItem(LS_NYCKEL, JSON.stringify(framsteg)); } catch (_) {}
    if (db && anvId) {
      clearTimeout(sparaTimer);
      sparaTimer = setTimeout(() => {
        db.doc("data/users/" + anvId + "/framsteg/mitt").set(JSON.parse(JSON.stringify(framsteg)))
          .catch(() => {});
      }, 400);
    }
  }
  function hamtaLektionLokalt(nyckel) {
    if (lektionsCache[nyckel]) return lektionsCache[nyckel];
    try {
      const r = localStorage.getItem(LS_LEKTION + nyckel);
      if (r) return (lektionsCache[nyckel] = JSON.parse(r));
    } catch (_) {}
    return null;
  }
  function sparaLektionLokalt(nyckel, lektion) {
    lektionsCache[nyckel] = lektion;
    try { localStorage.setItem(LS_LEKTION + nyckel, JSON.stringify(lektion)); } catch (_) {}
  }

  // ---------- Hjälpfunktioner ----------
  function el(tagg, attr, ...barn) {
    const e = document.createElement(tagg);
    if (attr) for (const [k, v] of Object.entries(attr)) {
      if (k === "class") e.className = v;
      else if (k === "style") e.setAttribute("style", v);
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, "");
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const b of barn.flat(Infinity)) {
      if (b == null || b === false) continue;
      e.append(b instanceof Node ? b : document.createTextNode(String(b)));
    }
    return e;
  }
  const app = document.getElementById("app");
  const rensa = (noder) => noder.flat(Infinity).filter((x) => x != null && x !== false);
  function visa(...noder) { app.replaceChildren(...rensa(noder)); window.scrollTo(0, 0); }
  function antalKlara(a) { return framsteg[a].klara.length; }
  function hogstaUpplast(a) {
    // nästa nivå efter den högsta klarade
    const k = framsteg[a].klara;
    return Math.min(100, (k.length ? Math.max(...k) : 0) + 1);
  }
  function arKlar(a, n) { return framsteg[a].klara.includes(n); }
  function rangFor(a) {
    const n = antalKlara(a);
    if (n === 0) return "Ej påbörjad";
    if (n >= 100) return "Mästare 🏆";
    return gruppFor(Math.max(1, hogstaUpplast(a) - 1)).namn;
  }
  function notis(text) {
    const n = el("div", { class: "notis", role: "status" }, text);
    document.body.append(n);
    setTimeout(() => n.remove(), 2600);
  }
  function blanda(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function stycken(text) {
    return String(text || "").split(/\n{2,}/).map((s) => s.trim()).filter(Boolean).map((s) => el("p", null, s));
  }
  function gaTill(ny) {
    vy = ny;
    rita();
    try { window.claude?.hot?.snapshot?.(() => ({ vy: { namn: vy.namn, amne: vy.amne, n: vy.n } })); } catch (_) {}
  }

  // ---------- Vyer ----------
  function rita() {
    if (vy.namn === "amne") return ritaAmne(vy.amne);
    if (vy.namn === "niva") return ritaNiva(vy.amne, vy.n, vy.prov);
    return ritaHem();
  }

  function ritaHem() {
    const totalt = AMNEN.reduce((s, a) => s + antalKlara(a), 0);
    const kort = AMNEN.map((a) => {
      const k = KURSER[a];
      const klara = antalKlara(a);
      return el("button", { class: "amneskort", onclick: () => gaTill({ namn: "amne", amne: a }) },
        el("div", { class: "ikon", style: `background:${k.farg}22;color:${k.farg}` }, k.ikon),
        el("div", { class: "namn" }, k.namn),
        el("div", { class: "rang" }, `Nivå ${hogstaUpplast(a)} · ${rangFor(a)}`),
        el("div", { class: "mätare", "aria-label": `${klara} av 100 nivåer klara` },
          el("div", { style: `width:${klara}%;background:${k.farg}` })),
        el("div", { class: "liten" }, `${klara} / 100 klara`)
      );
    });
    visa(
      el("h1", null, "Kunskapsresan"),
      el("p", { class: "ingress" },
        "Gå från nivå 1 till nivå 100 – från nybörjare till expert – i kvantfysik, kemi, astronomi och matematik. " +
        "Varje nivå har en lektion och ett quiz. Klara " + GODKANT + " av 5 frågor för att låsa upp nästa nivå."),
      el("div", { class: "total" },
        el("div", null, el("div", { class: "siffra" }, `${totalt} / 400`), el("div", { class: "etikett" }, "nivåer klara totalt")),
        el("div", { style: "flex:1;min-width:160px" },
          el("div", { class: "mätare" }, el("div", { style: `width:${totalt / 4}%;background:linear-gradient(90deg,#ff7a59,#2fbf71,#b07cff,#4f8cff)` })))
      ),
      el("div", { class: "kort-grid" }, kort),
      sample === null ? el("p", { class: "liten", style: "margin-top:18px" },
        "Tips: lektioner och quiz skrivs av Claude. Om Claude inte är tillgänglig här visas bara en kort sammanfattning för varje nivå.") : null
    );
  }

  function ritaAmne(a) {
    const k = KURSER[a];
    const upp = hogstaUpplast(a);
    const sektioner = NIVAGRUPPER.map((g) => {
      const rutor = [];
      for (let n = g.fran; n <= g.till; n++) {
        const klar = arKlar(a, n), last = n > upp && !klar, aktuell = n === upp && !klar;
        rutor.push(el("button", {
          class: "ruta" + (klar ? " klar" : "") + (last ? " last" : "") + (aktuell ? " aktuell" : ""),
          style: aktuell ? `border-color:${k.farg}` : null,
          "aria-label": `Nivå ${n}: ${k.nivaer[n - 1][0]}${klar ? ", klar" : last ? ", låst" : ""}`,
          onclick: () => gaTill({ namn: "niva", amne: a, n, prov: last })
        }, el("span", { class: "nr" }, `Nivå ${n}`), el("span", { class: "titel" }, k.nivaer[n - 1][0])));
      }
      return el("section", { class: "niva-sektion" },
        el("h3", null, `${g.namn} · nivå ${g.fran}–${g.till}`),
        el("div", { class: "karta" }, rutor));
    });
    visa(
      el("div", { class: "topp" },
        el("button", { class: "tillbaka", onclick: () => gaTill({ namn: "hem" }) }, "← Alla ämnen")),
      el("h1", null, `${k.ikon} ${k.namn}`),
      el("p", { class: "ingress" }, `${antalKlara(a)} av 100 nivåer klara · ${rangFor(a)}. ` +
        "Låsta nivåer kan du hoppa till med ett hoppaprov om du redan kan det mesta."),
      el("div", { class: "knapprad" },
        el("button", { class: "primar", style: `background:${k.farg}`, onclick: () => gaTill({ namn: "niva", amne: a, n: upp, prov: false }) },
          antalKlara(a) >= 100 ? "Repetera nivå 100" : `Fortsätt på nivå ${upp} →`)),
      sektioner
    );
  }

  // --- Nivåvy: lektion + quiz + följdfrågor ---
  function ritaNiva(a, n, prov) {
    const k = KURSER[a];
    const [titel, kärna] = k.nivaer[n - 1];
    const grupp = gruppFor(n);
    const innehall = el("div");
    const huvud = [
      el("div", { class: "topp" },
        el("button", { class: "tillbaka", onclick: () => gaTill({ namn: "amne", amne: a }) }, `← ${k.namn}`),
        el("span", { class: "etikett-niva" }, `Nivå ${n} av 100 · ${grupp.namn}`),
        arKlar(a, n) ? el("span", { class: "etikett-niva", style: "color:var(--good)" }, "✓ Klar") : null),
      el("h1", null, titel),
      prov ? el("div", { class: "faktaruta", style: `border-color:${k.farg}` },
        el("strong", null, "Hoppaprov"),
        `Den här nivån är låst. Klara quizet (${GODKANT} av 5 rätt) så räknas alla nivåer upp till ${n} som klara. ` +
        "Du kan också läsa lektionen först.") : null,
      innehall
    ];
    visa(...huvud);

    if (sample === null) {
      innehall.append(el("div", { class: "panel lektion" },
        el("h2", null, "Kärnidé"),
        el("p", null, kärna),
        el("p", { class: "liten" }, "Claude är inte tillgänglig i den här vyn, så hela lektionen och quizet kan inte skapas. " +
          "Öppna appen inloggad på claude.ai för fullständiga lektioner."),
        el("div", { class: "knapprad" },
          el("button", { class: "primar", onclick: () => { markeraKlar(a, n); } }, "Markera som läst"),
          nastaKnapp(a, n))
      ));
      return;
    }

    const nyckel = a + "-" + n;
    const sparad = hamtaLektionLokalt(nyckel);
    if (sparad) return visaLektion(innehall, a, n, sparad, prov);
    hamtaLektion(a, n, innehall, prov);
  }

  function nastaKnapp(a, n) {
    if (n >= 100) return null;
    return el("button", { onclick: () => gaTill({ namn: "niva", amne: a, n: n + 1, prov: n + 1 > hogstaUpplast(a) && !arKlar(a, n + 1) }) }, `Nivå ${n + 1} →`);
  }

  function markeraKlar(a, n, uppTill) {
    const s = new Set(framsteg[a].klara);
    const fore = s.size;
    if (uppTill) for (let i = 1; i <= n; i++) s.add(i); else s.add(n);
    framsteg[a].klara = [...s].sort((x, y) => x - y);
    spara();
    if (s.size > fore) notis(n >= 100 ? `🏆 Du har klarat alla 100 nivåer i ${KURSER[a].namn}!` : `Nivå ${n} klar! Nivå ${n + 1} är upplåst.`);
  }

  function promptForLektion(a, n, baraQuiz) {
    const k = KURSER[a];
    const [titel, kärna] = k.nivaer[n - 1];
    const grupp = gruppFor(n);
    const tidigare = k.nivaer.slice(Math.max(0, n - 4), n - 1).map((x) => x[0]).join(", ") || "(inga – detta är första nivån)";
    return [
      `Du är en engagerande och mycket kunnig lärare. Skriv på svenska.`,
      `Ämne: ${k.namn}. Kursen har 100 nivåer från nybörjare (1) till expert (100). Detta är nivå ${n}: "${titel}".`,
      `Kärnidé för nivån: ${kärna}`,
      `Eleven har nyss gått igenom: ${tidigare}.`,
      `Målgrupp: ${grupp.publik}.`,
      `Skriv matematik och formler med vanliga Unicode-tecken (t.ex. x², √, π, ∫, ħ, ψ, →, ≤), aldrig LaTeX eller Markdown.`,
      baraQuiz
        ? `Skapa ett NYTT quiz med 5 flervalsfrågor om nivån (andra frågor än vanligt, variera svårighet och frågetyp). Svara ENBART med JSON: {"quiz":[{"fraga":"...","alternativ":["...","...","...","..."],"ratt":0,"forklaring":"..."}]}`
        : `Svara ENBART med JSON i exakt detta format:
{
 "intro": "2–3 meningar som väcker nyfikenhet",
 "avsnitt": [{"rubrik": "...", "text": "förklarande text, gärna flera stycken separerade med tom rad"}],
 "exempel": "ett konkret exempel eller räkneexempel steg för steg",
 "kulFakta": "en överraskande, sann detalj",
 "sammanfattning": ["3–5 korta punkter med det viktigaste"],
 "quiz": [{"fraga": "...", "alternativ": ["...","...","...","..."], "ratt": 0, "forklaring": "varför rätt svar är rätt"}]
}
Krav: 3–4 avsnitt. Exakt 5 quizfrågor med 4 alternativ var; "ratt" är index 0–3 för rätt alternativ. Frågorna ska testa förståelse av just denna lektion, inte bara utantillkunskap. Var faktamässigt korrekt.`
    ].join("\n");
  }

  function giltigtQuiz(q) {
    return Array.isArray(q) && q.length >= 3 && q.every((f) =>
      f && typeof f.fraga === "string" && Array.isArray(f.alternativ) && f.alternativ.length >= 2 &&
      Number.isInteger(f.ratt) && f.ratt >= 0 && f.ratt < f.alternativ.length);
  }

  async function fragaClaudeJson(prompt, n) {
    const opts = { modelTier: n > 80 ? "complex" : "default", cache: false };
    let svar = await sample.json(prompt, opts);
    if (typeof svar === "string") { try { svar = JSON.parse(svar); } catch (_) {} }
    return svar;
  }

  function laddarRuta(text) {
    return el("div", { class: "laddar" }, el("div", { class: "snurr" }), el("span", null, text));
  }

  function felRuta(e, igen) {
    let text = "Något gick fel när lektionen skulle skapas.";
    if (e && e.code === "rate_limited") text = "Claude har fått för många frågor just nu. Vänta en stund och försök igen.";
    if (e && e.code === "not_granted") text = "Appen fick inte tillåtelse att använda Claude.";
    return el("div", { class: "panel" }, el("p", { class: "fel-text" }, text),
      el("div", { class: "knapprad" }, el("button", { class: "primar", onclick: igen }, "Försök igen")));
  }

  async function hamtaLektion(a, n, innehall, prov) {
    innehall.replaceChildren(laddarRuta("Claude skriver din lektion… (det kan ta en halv minut)"));
    try {
      const l = await fragaClaudeJson(promptForLektion(a, n, false), n);
      if (!l || !giltigtQuiz(l.quiz) || !Array.isArray(l.avsnitt)) throw new Error("ogiltigt svar");
      if (!(vy.namn === "niva" && vy.amne === a && vy.n === n)) { sparaLektionLokalt(a + "-" + n, l); return; }
      sparaLektionLokalt(a + "-" + n, l);
      visaLektion(innehall, a, n, l, prov);
    } catch (e) {
      if (e && e.code === "not_granted") { sample = null; return rita(); }
      if (vy.namn === "niva" && vy.amne === a && vy.n === n)
        innehall.replaceChildren(felRuta(e, () => hamtaLektion(a, n, innehall, prov)));
    }
  }

  function visaLektion(innehall, a, n, l, prov) {
    const k = KURSER[a];
    const lektion = el("article", { class: "panel lektion" },
      l.intro ? el("p", { style: "font-size:1.08rem" }, String(l.intro)) : null,
      (l.avsnitt || []).map((s) => [el("h2", null, String(s.rubrik || "")), stycken(s.text)]),
      l.exempel ? el("div", { class: "faktaruta", style: `border-color:${k.farg}` }, el("strong", null, "Exempel"), stycken(l.exempel)) : null,
      l.kulFakta ? el("div", { class: "faktaruta", style: "border-color:#f5c542" }, el("strong", null, "💡 Visste du?"), String(l.kulFakta)) : null,
      Array.isArray(l.sammanfattning) && l.sammanfattning.length
        ? [el("h2", null, "Sammanfattning"), el("ul", null, l.sammanfattning.map((p) => el("li", null, String(p))))] : null
    );
    const quizYta = el("div");
    const chattYta = el("div");
    const startQuiz = el("button", { class: "primar", style: `background:${k.farg}`, onclick: () => {
      startQuiz.remove(); korQuiz(quizYta, a, n, l.quiz, prov);
      quizYta.scrollIntoView({ behavior: "smooth", block: "start" });
    } }, prov ? "Gör hoppaprovet →" : "Starta quizet →");
    innehall.replaceChildren(...rensa([
      prov ? null : lektion,
      el("div", { class: "knapprad" }, startQuiz,
        prov ? el("button", { onclick: (e) => { e.currentTarget.remove(); innehall.prepend(lektion); } }, "Läs lektionen först") : null,
        el("button", { onclick: () => { delete lektionsCache[a + "-" + n]; try { localStorage.removeItem(LS_LEKTION + a + "-" + n); } catch (_) {} hamtaLektion(a, n, innehall, prov); } }, "Ny förklaring")),
      quizYta,
      chattYta
    ]));
    ritaChatt(chattYta, a, n, l);
  }

  function korQuiz(yta, a, n, fragor, prov) {
    const k = KURSER[a];
    const lista = fragor.slice(0, 5).map((f) => {
      const alt = blanda(f.alternativ.map((t, i) => ({ t: String(t), ratt: i === f.ratt })));
      return { fraga: String(f.fraga), alt, forklaring: String(f.forklaring || ""), vald: null };
    });
    const panel = el("section", { class: "panel" }, el("h2", null, prov ? "Hoppaprov" : "Quiz"));
    const knappar = [];
    lista.forEach((f, i) => {
      const altKnappar = f.alt.map((alt, j) => el("button", {
        onclick: () => {
          if (panel.dataset.rattad) return;
          f.vald = j;
          altKnappar.forEach((b, x) => b.classList.toggle("vald", x === j));
          rattaKnapp.disabled = lista.some((q) => q.vald === null);
        }
      }, String.fromCharCode(65 + j) + ". " + alt.t));
      const forkl = el("div", { class: "forklaring", hidden: true });
      knappar.push({ altKnappar, forkl });
      panel.append(el("div", { class: "fraga" },
        el("div", { class: "ftext" }, `${i + 1}. ${f.fraga}`),
        el("div", { class: "alternativ" }, altKnappar), forkl));
    });
    const resultat = el("div", { class: "resultat", "aria-live": "polite" });
    const efter = el("div", { class: "knapprad" });
    const rattaKnapp = el("button", { class: "primar", style: `background:${k.farg}`, disabled: true, onclick: () => {
      panel.dataset.rattad = "1";
      rattaKnapp.remove();
      let ratt = 0;
      lista.forEach((f, i) => {
        const { altKnappar, forkl } = knappar[i];
        f.alt.forEach((alt, j) => {
          altKnappar[j].disabled = true;
          if (alt.ratt) altKnappar[j].classList.add("ratt");
          else if (j === f.vald) altKnappar[j].classList.add("fel");
        });
        if (f.alt[f.vald]?.ratt) ratt++;
        forkl.hidden = false;
        forkl.textContent = (f.alt[f.vald]?.ratt ? "✓ Rätt! " : "✗ Fel. ") + f.forklaring;
      });
      const krav = Math.min(GODKANT, lista.length);
      if (ratt >= krav) {
        resultat.textContent = `🎉 ${ratt} av ${lista.length} rätt – godkänt!`;
        resultat.style.color = "var(--good)";
        markeraKlar(a, n, prov);
        efter.append(nastaKnapp(a, n) || el("button", { onclick: () => gaTill({ namn: "amne", amne: a }) }, "Tillbaka till kartan"));
      } else {
        resultat.textContent = `${ratt} av ${lista.length} rätt. Du behöver ${krav} för att gå vidare – läs igenom förklaringarna och försök igen!`;
        resultat.style.color = "var(--bad)";
      }
      efter.prepend(el("button", { onclick: () => nyttQuiz(yta, a, n, prov) }, "Nya frågor"));
    } }, "Rätta");
    panel.append(el("div", { class: "knapprad" }, rattaKnapp), resultat, efter);
    yta.replaceChildren(panel);
  }

  async function nyttQuiz(yta, a, n, prov) {
    yta.replaceChildren(el("div", { class: "panel" }, laddarRuta("Claude hittar på nya frågor…")));
    try {
      const svar = await fragaClaudeJson(promptForLektion(a, n, true), n);
      if (!svar || !giltigtQuiz(svar.quiz)) throw new Error("ogiltigt");
      korQuiz(yta, a, n, svar.quiz, prov);
    } catch (e) {
      yta.replaceChildren(felRuta(e, () => nyttQuiz(yta, a, n, prov)));
    }
  }

  function ritaChatt(yta, a, n, l) {
    const k = KURSER[a];
    const [titel] = k.nivaer[n - 1];
    const historik = [];
    const logg = el("div", { class: "chatt" });
    const inmatning = el("input", { id: "fraga-claude", type: "text", placeholder: "T.ex. ”Kan du förklara det enklare?”", "aria-label": "Din fråga" });
    const skicka = el("button", { class: "primar", type: "submit" }, "Fråga");
    let pagar = null;
    const form = el("form", { class: "chattform", onsubmit: async (e) => {
      e.preventDefault();
      const fraga = inmatning.value.trim();
      if (!fraga || pagar) return;
      inmatning.value = "";
      logg.append(el("div", { class: "bubbla jag" }, fraga));
      const svarBubbla = el("div", { class: "bubbla claude" }, "Tänker…");
      logg.append(svarBubbla);
      const sammanhang = `Du är en tålmodig lärare i ${k.namn}. Eleven läser nivå ${n} av 100 ("${titel}", nivågrupp ${gruppFor(n).namn}; målgrupp: ${gruppFor(n).publik}). ` +
        `Lektionen handlade om: ${(l.sammanfattning || []).join(" ")} Svara på svenska, kort och tydligt (högst ca 150 ord), utan Markdown och utan LaTeX – använd Unicode för formler.`;
      const meddelanden = [];
      historik.forEach((h, i) => meddelanden.push({ role: h.roll, content: i === 0 ? sammanhang + "\n\nFråga: " + h.text : h.text }));
      meddelanden.push({ role: "user", content: historik.length ? fraga : sammanhang + "\n\nFråga: " + fraga });
      skicka.disabled = true;
      pagar = new AbortController();
      try {
        const r = await sample(meddelanden, { cache: false, signal: pagar.signal, onText: ({ text }) => { svarBubbla.textContent = text; } });
        svarBubbla.textContent = r.text;
        historik.push({ roll: "user", text: fraga }, { roll: "assistant", text: r.text });
      } catch (err) {
        svarBubbla.textContent = err && err.code === "rate_limited" ? "För många frågor just nu – vänta en stund." : "Kunde inte få svar just nu.";
        svarBubbla.classList.add("fel-text");
      } finally {
        skicka.disabled = false; pagar = null;
      }
    } }, inmatning, skicka);
    yta.replaceChildren(el("section", { class: "panel" },
      el("h2", null, "Fråga Claude om nivån"),
      el("p", { class: "liten" }, "Förstod du inte något? Ställ en följdfråga."),
      logg, form));
  }

  // ---------- Stjärnhimmel ----------
  function stjarnhimmel() {
    const c = document.getElementById("stjarnor");
    const ctx = c.getContext("2d");
    let stjarnor = [];
    function storlek() {
      c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
      c.style.width = innerWidth + "px"; c.style.height = innerHeight + "px";
      stjarnor = Array.from({ length: 160 }, () => ({ x: Math.random() * c.width, y: Math.random() * c.height,
        r: Math.random() * 1.3 * devicePixelRatio + .3, f: Math.random() * Math.PI * 2 }));
    }
    const stilla = matchMedia("(prefers-reduced-motion: reduce)").matches;
    function rita(t) {
      ctx.clearRect(0, 0, c.width, c.height);
      for (const s of stjarnor) {
        ctx.globalAlpha = .35 + .35 * Math.sin(s.f + t / 1400);
        ctx.fillStyle = "#cfd8ff";
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
      }
      if (!stilla) requestAnimationFrame(rita);
    }
    addEventListener("resize", storlek);
    storlek(); requestAnimationFrame(rita);
  }

  // ---------- Start ----------
  function start(sparat) {
    lasLokalt();
    if (sparat && sparat.vy && ["hem", "amne", "niva"].includes(sparat.vy.namn) &&
        (sparat.vy.namn === "hem" || AMNEN.includes(sparat.vy.amne))) {
      vy = { namn: sparat.vy.namn, amne: sparat.vy.amne, n: sparat.vy.n };
    }
    rita();
    stjarnhimmel();
    kopplaClaude();
  }

  async function kopplaClaude() {
    if (!window.claude || typeof window.claude.use !== "function") return;
    try {
      const s = await window.claude.use("sample");
      if (s) { sample = s; if (vy.namn !== "niva") rita(); else rita(); }
    } catch (_) {}
    try {
      const [d, u] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
      if (d && u) {
        const id = await u.id();
        if (id) {
          db = d; anvId = id;
          const snap = await db.doc("data/users/" + id + "/framsteg/mitt").get();
          if (snap.exists) {
            const fore = JSON.stringify(framsteg);
            slaIhop(snap.data());
            if (JSON.stringify(framsteg) !== fore) { spara(); if (vy.namn !== "niva") rita(); }
          } else if (AMNEN.some((a) => antalKlara(a) > 0)) {
            spara(); // flytta upp lokala framsteg
          }
        }
      }
    } catch (_) {}
  }

  const hot = window.claude?.hot;
  if (hot && typeof hot.ready === "function") hot.ready(start); else start(hot?.data ?? {});
})();
