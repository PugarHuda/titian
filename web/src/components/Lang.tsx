"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// ponytail: swaps the text of elements tagged data-i18n after render, so static pages stay
// static. Covers navigation and the landing page's lead copy; a full route-based locale
// setup (next-intl) is the upgrade if more pages need translating.
const DICT: Record<string, Record<string, string>> = {
  id: {
    sell: "Jual atau cairkan", wallets: "Pakai dari wallet", disputes: "Sengketa", receipts: "Bukti", stats: "Angka", buy: "Beli USDC",
    kicker: "USDC peer-to-peer di Stellar", h1: "Transfer bank masuk, USDC keluar",
    lede: "Penjual mengunci USDC di escrow Soroban. Kamu membayar salah satu dari mereka lewat aplikasi bank yang sudah kamu pakai, membuktikan transfernya, dan kontrak melepas USDC-mu. Tanpa akun exchange, tanpa perlu anchor di negaramu.",
    how: "Lihat cara settle-nya",
  },
  pt: {
    sell: "Vender ou sacar", wallets: "Usar de uma carteira", disputes: "Disputas", receipts: "Recibos", stats: "Números", buy: "Comprar USDC",
    kicker: "USDC peer-to-peer na Stellar", h1: "Entra Pix, sai USDC",
    lede: "Vendedores travam USDC num escrow Soroban. Você paga um deles pelo app do seu banco, prova a transferência e o contrato libera seu USDC. Sem conta em exchange e sem precisar de âncora no seu país.",
    how: "Veja como liquida",
  },
};
const LANGS = [["en", "EN"], ["id", "ID"], ["pt", "PT"]] as const;

export function LangSwitch() {
  const [lang, setLang] = useState("en");
  const path = usePathname();
  useEffect(() => setLang(localStorage.getItem("lang") ?? "en"), []);
  useEffect(() => {
    document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
    document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
      el.dataset.en ??= el.textContent ?? "";
      el.textContent = DICT[lang]?.[el.dataset.i18n!] ?? el.dataset.en;
    });
  }, [lang, path]);
  return (
    <div className="lang" role="group" aria-label="Language">
      {LANGS.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={lang === k} onClick={() => { localStorage.setItem("lang", k); setLang(k); }}>{label}</button>
      ))}
    </div>
  );
}
