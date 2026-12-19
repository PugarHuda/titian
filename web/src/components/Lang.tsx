"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

// English is the default and the dictionary key: a string with no translation shows as is.
// Client components call useT(); server-rendered text tagged data-i18n is swapped after load,
// so static pages stay static.
type Lang = "en" | "id" | "pt";
const DICT: Record<Exclude<Lang, "en">, Record<string, string>> = {
  id: {
    // navigation and landing
    "Sell or cash out": "Jual atau cairkan", "Use from a wallet": "Pakai dari wallet", Disputes: "Sengketa", Receipts: "Bukti",
    Numbers: "Angka", "Buy USDC": "Beli USDC", "Peer-to-peer USDC on Stellar": "USDC peer-to-peer di Stellar",
    "Bank transfer in, USDC out": "Transfer bank masuk, USDC keluar", "See how it settles": "Lihat cara settle-nya",
    lede: "Penjual mengunci USDC di escrow Soroban. Kamu membayar salah satu dari mereka lewat aplikasi bank yang sudah kamu pakai, membuktikan transfernya, dan kontrak melepas USDC-mu. Tanpa akun exchange, tanpa perlu anchor di negaramu.",
    // buy flow
    Reserve: "Pesan", Pay: "Bayar", Prove: "Buktikan", Receive: "Terima",
    "USDC to my wallet": "USDC ke wallet-ku", "Send to someone's bank": "Kirim ke rekening orang lain",
    "Pay in {c}": "Bayar dalam {c}", "Loading sellers…": "Memuat penjual…", "Loading sellers from the contract…": "Memuat penjual dari kontrak…",
    "Sign in so the USDC can only go to an account you control.": "Masuk dulu supaya USDC hanya bisa dikirim ke akun milikmu.",
    "Connect a wallet": "Hubungkan wallet", "Test wallet": "Wallet uji", "Creating…": "Membuat…",
    "Reserve {n} USDC": "Pesan {n} USDC", "Reserve {n} USDC to send": "Pesan {n} USDC untuk dikirim", "Reserving on-chain…": "Memesan di on-chain…",
    "They receive": "Mereka menerima", "Send exactly": "Kirim tepat", With: "Dengan", Order: "Pesanan", Then: "Lalu",
    "Send {a} {c} and prove it": "Kirim {a} {c} dan buktikan", "Verifying the proof on Stellar…": "Memverifikasi bukti di Stellar…",
    "I've paid: prove it with Reclaim": "Sudah bayar: buktikan dengan Reclaim", "Waiting for your Reclaim proof…": "Menunggu bukti Reclaim-mu…",
    "I paid but the proof fails: open a dispute": "Sudah bayar tapi bukti gagal: buka sengketa", "Freezing the order…": "Membekukan pesanan…",
    "Add note": "Tambah catatan", "Recording…": "Mencatat…", "Released to your wallet": "Sudah masuk ke wallet-mu",
    "Track it": "Lacak", "See the settlement on Stellar Expert": "Lihat settlement di Stellar Expert",
    "Show the signed transfer record": "Tampilkan bukti transfer bertanda tangan", "Buy more": "Beli lagi",
    "Best seller": "Penjual terbaik", "Reflector oracle, time-weighted": "Oracle Reflector, rata-rata waktu",
  },
  pt: {
    "Sell or cash out": "Vender ou sacar", "Use from a wallet": "Usar de uma carteira", Disputes: "Disputas", Receipts: "Recibos",
    Numbers: "Números", "Buy USDC": "Comprar USDC", "Peer-to-peer USDC on Stellar": "USDC peer-to-peer na Stellar",
    "Bank transfer in, USDC out": "Entra Pix, sai USDC", "See how it settles": "Veja como liquida",
    lede: "Vendedores travam USDC num escrow Soroban. Você paga um deles pelo app do seu banco, prova a transferência e o contrato libera seu USDC. Sem conta em exchange e sem precisar de âncora no seu país.",
    Reserve: "Reservar", Pay: "Pagar", Prove: "Provar", Receive: "Receber",
    "USDC to my wallet": "USDC na minha carteira", "Send to someone's bank": "Enviar para a conta de alguém",
    "Pay in {c}": "Pagar em {c}", "Loading sellers…": "Carregando vendedores…", "Loading sellers from the contract…": "Carregando vendedores do contrato…",
    "Sign in so the USDC can only go to an account you control.": "Entre para que o USDC só possa ir para uma conta sua.",
    "Connect a wallet": "Conectar carteira", "Test wallet": "Carteira de teste", "Creating…": "Criando…",
    "Reserve {n} USDC": "Reservar {n} USDC", "Reserve {n} USDC to send": "Reservar {n} USDC para enviar", "Reserving on-chain…": "Reservando on-chain…",
    "They receive": "Eles recebem", "Send exactly": "Envie exatamente", With: "Com", Order: "Pedido", Then: "Depois",
    "Send {a} {c} and prove it": "Envie {a} {c} e prove", "Verifying the proof on Stellar…": "Verificando a prova na Stellar…",
    "I've paid: prove it with Reclaim": "Já paguei: provar com Reclaim", "Waiting for your Reclaim proof…": "Aguardando sua prova Reclaim…",
    "I paid but the proof fails: open a dispute": "Paguei mas a prova falha: abrir disputa", "Freezing the order…": "Congelando o pedido…",
    "Add note": "Adicionar nota", "Recording…": "Registrando…", "Released to your wallet": "Liberado na sua carteira",
    "Track it": "Acompanhar", "See the settlement on Stellar Expert": "Ver a liquidação no Stellar Expert",
    "Show the signed transfer record": "Mostrar o registro assinado", "Buy more": "Comprar mais",
    "Best seller": "Melhor vendedor", "Reflector oracle, time-weighted": "Oráculo Reflector, ponderado no tempo",
  },
};

const subs = new Set<() => void>();
const read = (): Lang => {
  const v = typeof localStorage === "undefined" ? null : localStorage.getItem("lang");
  return v === "id" || v === "pt" ? v : "en";
};
function setLang(l: Lang) {
  localStorage.setItem("lang", l);
  subs.forEach((f) => f());
}
const useLang = () =>
  useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), read, () => "en" as Lang);

/** t("Pay in {c}", { c: "BRL" }): the translation for the chosen language, or the English. */
export function useT() {
  const lang = useLang();
  return (en: string, vars?: Record<string, string | number>) => {
    const s = lang === "en" ? en : DICT[lang][en] ?? en;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? "")) : s;
  };
}

const LANGS = [["en", "EN"], ["id", "ID"], ["pt", "PT"]] as const;

export function LangSwitch() {
  const lang = useLang();
  const path = usePathname();
  useEffect(() => {
    document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
    document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
      el.dataset.en ??= el.textContent ?? "";
      const key = el.dataset.i18n === "lede" ? "lede" : el.dataset.en;
      el.textContent = lang === "en" ? el.dataset.en : DICT[lang][key] ?? el.dataset.en;
    });
  }, [lang, path]);
  return (
    <div className="lang" role="group" aria-label="Language">
      {LANGS.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={lang === k} onClick={() => setLang(k)}>{label}</button>
      ))}
    </div>
  );
}
