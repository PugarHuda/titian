"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

// English is the default and the dictionary key: a string with no translation shows as is.
// Client components call useT(); server-rendered text tagged data-i18n is swapped after load,
// so static pages stay static.
type Lang = "en" | "id" | "pt";
const DICT: Record<Exclude<Lang, "en">, Record<string, string>> = {
  id: {
    // cash out to a QR (Fystack + Gaian)
    "The passkey is the only key: keep it in a synced passkey manager (iCloud Keychain, Google Password Manager), or the account is lost with the device.": "Passkey adalah satu-satunya kunci: simpan di pengelola passkey yang tersinkron (iCloud Keychain, Google Password Manager), kalau tidak akunnya hilang bersama perangkat.",
    "Waiting for the payment from your phone wallet…": "Menunggu pembayaran dari wallet di HP…",
    "No payment arrived within 4 minutes: quote again": "Tidak ada pembayaran dalam 4 menit: minta quote lagi",
    "Pay from the same account in a phone wallet (SEP-7 QR)": "Bayar dari akun yang sama di wallet HP (QR SEP-7)",
    "SEP-7 payment QR code": "QR pembayaran SEP-7",
    "Open in a Stellar wallet": "Buka di wallet Stellar",
    "pays the quote above; the anchor finds the memo on the ledger": "membayar quote di atas; anchor menemukan memonya di ledger",
    "No fresh Reflector XLM price: try again in a minute": "Harga XLM dari Reflector belum segar: coba lagi semenit lagi",
    "The DEX asks {x} XLM, over 3% above Reflector's price ({o} XLM): not paying": "DEX meminta {x} XLM, lebih dari 3% di atas harga Reflector ({o} XLM): tidak dibayar",
    "The USDC is back in your account.": "USDC sudah kembali ke akunmu.",
    "List it for sale": "Jual sekarang",
    "Gaian KYC": "KYC Gaian",
    "the anchor is Gaian's customer, per market": "anchor adalah nasabah Gaian, per pasar",
    "The DEX has no XLM to USDC path right now": "DEX belum punya jalur XLM ke USDC saat ini",
    "Paying about {x} XLM (at most {m}) for {n} USDC…": "Membayar sekitar {x} XLM (paling banyak {m}) untuk {n} USDC…",
    "signer is this anchor's SIGNING_KEY (stellar.toml)": "penanda tangan adalah SIGNING_KEY anchor ini (stellar.toml)",
    "ed25519 signature covers the payload": "tanda tangan ed25519 mencakup isi payload",
    "seller vault": "vault seller",
    "signed": "ditandatangani",
    "ledger now": "ledger sekarang",
    "anchor's own USDC": "USDC milik anchor",
    "held for sellers, apart": "dititipkan seller, terpisah",
    "Checking…": "Memeriksa…",
    "Check the reserves myself (signature + ledger)": "Periksa cadangan sendiri (tanda tangan + ledger)",
    "held for sellers": "titipan seller",
    "Recycle": "Daur ulang",
    "Use a passkey instead of a wallet": "Pakai passkey, tanpa wallet",
    "Passkey wallet {a}: the same passkey always opens this account": "Wallet passkey {a}: passkey yang sama selalu membuka akun ini",
    "A Fystack MPC wallet of your own, run by the anchor: its key is split between signers and never sits in one place. Anything you take out can only go back to the account you signed in with, and waits for the approval group.": "Wallet MPC Fystack milikmu sendiri, dijalankan anchor: kuncinya dibagi antar penandatangan dan tidak pernah ada di satu tempat. Apa pun yang kamu tarik hanya bisa kembali ke akun yang kamu pakai masuk, dan menunggu grup persetujuan.",
    "Connecting…": "Menghubungkan…",
    "Creating the MPC wallet…": "Membuat wallet MPC…",
    "Fystack index lag": "selisih indeks Fystack",
    "Keep USDC between sales in an MPC vault": "Simpan USDC di antara penjualan dalam vault MPC",
    "Move into the vault": "Masukkan ke vault",
    "No QR code seen in 30 seconds": "Tidak ada kode QR terlihat dalam 30 detik",
    "Open my vault": "Buka vault-ku",
    "Paid with": "Dibayar dengan",
    "Pay with XLM: the DEX converts, the treasury receives USDC": "Bayar dengan XLM: DEX mengonversi, treasury menerima USDC",
    "Point the camera at the QR code…": "Arahkan kamera ke kode QR…",
    "Proof of reserves": "Bukti cadangan",
    "Refunded": "Dikembalikan",
    "Requesting…": "Meminta…",
    "Scan with the camera": "Pindai dengan kamera",
    "Sending…": "Mengirim…",
    "Spend it at a shop: pay a PIX or VietQR code": "Belanjakan di toko: bayar kode PIX atau VietQR",
    "Take out to my account": "Tarik ke akunku",
    "This browser cannot read QR codes: paste the code text instead": "Browser ini tidak bisa membaca kode QR: tempel teks kodenya saja",
    "Vault": "Vault",
    "Withdrawal of {n} USDC to your own account: {s}": "Penarikan {n} USDC ke akunmu sendiri: {s}",
    "Your cash-outs": "Pencairanmu",
    "deposit": "deposit",
    "hot float": "float panas",
    "on the ledger": "di ledger",
    "payment": "pembayaran",
    "policy check": "cek kebijakan",
    "refund": "pengembalian",
    "refunded": "dikembalikan",
    "signed by the anchor": "ditandatangani anchor",
    "treasury": "treasury",
    "Pay a QR": "Bayar QR", "Fystack treasury + Gaian": "Treasury Fystack + Gaian", "Pay any QR code with your USDC": "Bayar QR apa pun dengan USDC-mu",
    cashoutLede: "Tempel kode PIX atau VietQR. Gaian membaca dan menghitung harganya; kamu mengirim USDC ke treasury anchor, wallet MPC Fystack yang kuncinya tidak pernah ada di satu tempat. Anchor lalu membayar QR itu lewat Gaian, dan treasury mengisi ulang anchor hanya sejauh kebijakan tertulisnya mengizinkan: isi ulang kecil ke akun anchor sendiri lolos otomatis, sisanya menunggu grup persetujuan.",
    "Pay a QR code with USDC": "Bayar kode QR dengan USDC", Country: "Negara", "Pay from my wallet": "Bayar dari wallet-ku",
    "QR code text (empty: {s})": "Teks kode QR (kosong: {s})", "Amount in {c} (empty: the sample amount)": "Jumlah dalam {c} (kosong: jumlah contoh)",
    "Funding a test wallet with 20 USDC…": "Mengisi wallet uji dengan 20 USDC…", "Signing in with SEP-10…": "Masuk dengan SEP-10…",
    "Gaian is reading the QR code and pricing it…": "Gaian membaca kode QR dan menghitung harganya…", "Sending {n} USDC to the Fystack treasury…": "Mengirim {n} USDC ke treasury Fystack…",
    "The anchor is paying the QR through Gaian…": "Anchor membayar QR lewat Gaian…", "Quote (Gaian)": "Penawaran (Gaian)", "Into the treasury (Fystack MPC)": "Masuk treasury (Fystack MPC)",
    "Paid out (Gaian)": "Dibayarkan (Gaian)", "Treasury refill (Fystack policy)": "Isi ulang treasury (kebijakan Fystack)", "approved by policy": "disetujui kebijakan",
    "The anchor's treasury": "Treasury anchor", "Loading the Fystack treasury…": "Memuat treasury Fystack…", "held for refills awaiting approval": "ditahan untuk isi ulang yang menunggu persetujuan",
    Policy: "Kebijakan", "Last movements": "Pergerakan terakhir", "Gaian reference rates (per USDC)": "Kurs acuan Gaian (per USDC)", "valid QR": "QR valid",
    "Into the treasury (Fystack)": "Masuk treasury (Fystack)", "Cash out to a QR (Fystack + Gaian)": "Cairkan ke QR (Fystack + Gaian)",
    // judge mode
    "Run the whole tour": "Jalankan seluruh tur", "Run it again": "Jalankan lagi", "Running on testnet…": "Berjalan di testnet…",
    Dispute: "Sengketa", Juror: "Juri", "Cash out (SEP-6)": "Cairkan (SEP-6)", "Pay a PIX QR (Gaian)": "Bayar QR PIX (Gaian)",
    "Cheat: Pay 1 cent less than the order": "Curang: bayar 1 sen kurang dari order", "Cheat: Pay someone else, claim it anyway": "Curang: bayar orang lain, tetap klaim",
    "Cheat: Reuse a proof made for another order": "Curang: pakai ulang bukti order lain", "Cheat: Replay a transfer from yesterday": "Curang: putar ulang transfer kemarin",
    "Cheat: Edit one byte of a signed record": "Curang: ubah satu byte catatan bertanda tangan",
    "Check a reputation attestation": "Cek atestasi reputasi", "Fetch and check": "Ambil dan cek", "Check pasted attestation": "Cek atestasi yang ditempel",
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
    // landing card, /buy, /withdraw, /sell
    "Open the app": "Buka aplikasi",
    "Pick a seller; their USDC is locked for you for one hour.": "Pilih penjual; USDC-nya dikunci untukmu selama satu jam.",
    "Send the amount from your bank or PayPal to the details shown.": "Kirim jumlahnya dari bank atau PayPal ke rekening yang ditampilkan.",
    "A zkTLS proof of the transfer goes to the contract, which releases the USDC.": "Bukti zkTLS transfernya masuk ke kontrak, lalu kontrak melepas USDC-nya.",
    "Testnet. A test wallet is made for you in one click, with 0 XLM needed.": "Testnet. Wallet uji dibuat untukmu dalam satu klik, tanpa perlu XLM.",
    "Pay a seller, prove it, get USDC": "Bayar penjual, buktikan, dapat USDC",
    "Withdraw USDC (SEP-24)": "Tarik USDC (SEP-24)", "Withdraw USDC": "Tarik USDC",
    "Cash out to your bank, from any wallet": "Cairkan ke rekening bankmu, dari wallet apa pun", "Cash out to your bank": "Cairkan ke rekening bankmu",
    withdrawLede: "Wallet Stellar yang mendukung SEP-24 membuka halaman ini saat kamu menarik USDC lewat titian-six.vercel.app. USDC-mu menjadi penawaran pencairan di escrow; pembeli lokal membayar ke rekeningmu, membuktikannya, lalu mengambil USDC itu. Tidak ada yang memegang USDC-mu di tengah jalan.",
    "Try a withdrawal without a wallet": "Coba penarikan tanpa wallet",
    "This page plays the wallet: it makes a funded testnet account, buys 20 test USDC on the DEX, signs in with SEP-10 and starts a SEP-24 withdrawal of 10 USDC, then opens the same page a wallet would open.": "Halaman ini berperan sebagai wallet: membuat akun testnet berisi dana, membeli 20 USDC uji di DEX, masuk dengan SEP-10, lalu memulai penarikan SEP-24 sebesar 10 USDC dan membuka halaman yang biasa dibuka wallet.",
    "Sellers and cash-outs": "Penjual dan pencairan", "Lock USDC, get paid in your bank": "Kunci USDC, terima bayaran di rekeningmu",
    sellLede: "Pembeli membayar langsung ke rekeningmu. Kontrak baru melepas USDC-mu setelah memverifikasi bukti bahwa rekeningmu menerima uangnya, atau setelah kamu sendiri yang melepasnya.",
    "Check it yourself": "Cek sendiri", "Verify a payment proof": "Verifikasi bukti pembayaran",
    verifyLede: "Tempel klaim Reclaim dan browser-mu menjalankan pengecekan yang sama dengan kontrak sebelum melepas USDC: menyusun ulang hash klaim, memulihkan attestor dari tanda tangannya, lalu membandingkan keduanya dengan rail yang terdaftar on-chain. Tidak ada yang dikirim ke server Titian.",
    "Open to everyone": "Terbuka untuk semua", "Orders in dispute": "Pesanan dalam sengketa",
    disputesLede: "Panel memberi suara untuk setiap pesanan yang dibekukan: USDC hanya bisa dikirim ke pembeli atau kembali ke penjual, tidak ke tempat lain. Penjual tetap bisa melepasnya, dan bukti yang valid tetap menyelesaikannya.",
    "My wallet cannot sign here: give me a SEP-7 link": "Wallet-ku tidak bisa tanda tangan di sini: beri link SEP-7",
    "My wallet only sends USDC to the anchor": "Wallet-ku hanya bisa mengirim USDC ke anchor",
    "Your wallet sends the USDC to Titian's anchor account, which lists it as a cash-out offer to your account. The anchor holds it until it is listed, a few seconds; if no buyer pays you within two days it goes back to your wallet.": "Wallet-mu mengirim USDC ke akun anchor Titian, yang lalu mendaftarkannya sebagai penawaran pencairan ke rekeningmu. Anchor memegangnya hanya beberapa detik sampai terdaftar; kalau dalam dua hari tidak ada pembeli yang membayarmu, USDC kembali ke wallet-mu.",
    Currency: "Mata uang", "Your account that buyers pay": "Rekeningmu yang dibayar pembeli", "Get payment instructions": "Dapatkan instruksi pembayaran",
    "Sign in my wallet (SEP-7)": "Tanda tangani di wallet-ku (SEP-7)", "Copy the link": "Salin link",
    "No seller has USDC listed right now. List some on the Sell page.": "Belum ada penjual yang mendaftarkan USDC. Daftarkan di halaman Jual.",
    "No peer seller can fill this amount right now. Licensed anchors on Stellar sell USDC too:": "Belum ada penjual P2P yang bisa memenuhi jumlah ini. Anchor berlisensi di Stellar juga menjual USDC:",
    "Stellar Anchor Directory": "Direktori Anchor Stellar",
    "Judge mode: all of it in a minute": "Mode juri: semuanya dalam satu menit",
    "Sell to buyers": "Jual ke pembeli", "Cash out to my bank": "Cairkan ke rekeningku", "Connect your wallet": "Hubungkan wallet-mu",
  },
  pt: {
    // cash out to a QR (Fystack + Gaian)
    "The passkey is the only key: keep it in a synced passkey manager (iCloud Keychain, Google Password Manager), or the account is lost with the device.": "A passkey é a única chave: guarde-a num gerenciador sincronizado (iCloud Keychain, Gerenciador de Senhas do Google), ou a conta se perde com o aparelho.",
    "Waiting for the payment from your phone wallet…": "Aguardando o pagamento da carteira no celular…",
    "No payment arrived within 4 minutes: quote again": "Nenhum pagamento em 4 minutos: cote de novo",
    "Pay from the same account in a phone wallet (SEP-7 QR)": "Pagar com a mesma conta numa carteira de celular (QR SEP-7)",
    "SEP-7 payment QR code": "QR de pagamento SEP-7",
    "Open in a Stellar wallet": "Abrir numa carteira Stellar",
    "pays the quote above; the anchor finds the memo on the ledger": "paga a cotação acima; o anchor encontra o memo no ledger",
    "No fresh Reflector XLM price: try again in a minute": "Sem preço recente de XLM na Reflector: tente de novo em um minuto",
    "The DEX asks {x} XLM, over 3% above Reflector's price ({o} XLM): not paying": "A DEX pede {x} XLM, mais de 3% acima do preço da Reflector ({o} XLM): pagamento recusado",
    "The USDC is back in your account.": "O USDC voltou para a sua conta.",
    "List it for sale": "Colocar à venda",
    "Gaian KYC": "KYC na Gaian",
    "the anchor is Gaian's customer, per market": "o anchor é o cliente da Gaian, por mercado",
    "The DEX has no XLM to USDC path right now": "A DEX não tem caminho de XLM para USDC agora",
    "Paying about {x} XLM (at most {m}) for {n} USDC…": "Pagando cerca de {x} XLM (no máximo {m}) por {n} USDC…",
    "signer is this anchor's SIGNING_KEY (stellar.toml)": "o signatário é a SIGNING_KEY desta âncora (stellar.toml)",
    "ed25519 signature covers the payload": "a assinatura ed25519 cobre o payload",
    "seller vault": "cofre do vendedor",
    "signed": "assinado",
    "ledger now": "ledger agora",
    "anchor's own USDC": "USDC da própria âncora",
    "held for sellers, apart": "guardado para vendedores, à parte",
    "Checking…": "Verificando…",
    "Check the reserves myself (signature + ledger)": "Verificar as reservas eu mesmo (assinatura + ledger)",
    "held for sellers": "guardado para vendedores",
    "Recycle": "Reciclar",
    "Use a passkey instead of a wallet": "Usar uma passkey em vez de carteira",
    "Passkey wallet {a}: the same passkey always opens this account": "Carteira passkey {a}: a mesma passkey sempre abre esta conta",
    "A Fystack MPC wallet of your own, run by the anchor: its key is split between signers and never sits in one place. Anything you take out can only go back to the account you signed in with, and waits for the approval group.": "Uma carteira MPC Fystack só sua, operada pela âncora: a chave é dividida entre signatários e nunca fica num só lugar. O que você retirar só pode voltar para a conta com que entrou, e espera o grupo de aprovação.",
    "Connecting…": "Conectando…",
    "Creating the MPC wallet…": "Criando a carteira MPC…",
    "Funding a test wallet with 20 USDC…": "Abastecendo uma carteira de teste com 20 USDC…",
    "Fystack index lag": "atraso do índice Fystack",
    "Gaian is reading the QR code and pricing it…": "A Gaian está lendo e cotando o QR…",
    "Keep USDC between sales in an MPC vault": "Guarde USDC entre vendas num cofre MPC",
    "Loading the Fystack treasury…": "Carregando a tesouraria Fystack…",
    "Move into the vault": "Mover para o cofre",
    "No QR code seen in 30 seconds": "Nenhum QR visto em 30 segundos",
    "Open my vault": "Abrir meu cofre",
    "Paid with": "Pago com",
    "Pay with XLM: the DEX converts, the treasury receives USDC": "Pagar com XLM: a DEX converte, a tesouraria recebe USDC",
    "Point the camera at the QR code…": "Aponte a câmera para o QR…",
    "Proof of reserves": "Prova de reservas",
    "Refunded": "Reembolsado",
    "Requesting…": "Solicitando…",
    "Scan with the camera": "Ler com a câmera",
    "Sending {n} USDC to the Fystack treasury…": "Enviando {n} USDC para a tesouraria Fystack…",
    "Sending…": "Enviando…",
    "Signing in with SEP-10…": "Entrando com SEP-10…",
    "Spend it at a shop: pay a PIX or VietQR code": "Gaste numa loja: pague um PIX ou VietQR",
    "Take out to my account": "Retirar para minha conta",
    "The anchor is paying the QR through Gaian…": "A âncora está pagando o QR pela Gaian…",
    "This browser cannot read QR codes: paste the code text instead": "Este navegador não lê QR: cole o texto do código",
    "Vault": "Cofre",
    "Withdrawal of {n} USDC to your own account: {s}": "Retirada de {n} USDC para sua conta: {s}",
    "Your cash-outs": "Seus saques",
    "deposit": "depósito",
    "held for refills awaiting approval": "retidos para reposições aguardando aprovação",
    "hot float": "float quente",
    "on the ledger": "no ledger",
    "payment": "pagamento",
    "policy check": "checagem da política",
    "refund": "reembolso",
    "refunded": "reembolsado",
    "signed by the anchor": "assinado pela âncora",
    "treasury": "tesouraria",
    "valid QR": "QR válido",
    "Pay a QR": "Pagar um QR", "Fystack treasury + Gaian": "Tesouraria Fystack + Gaian", "Pay any QR code with your USDC": "Pague qualquer QR com seu USDC",
    cashoutLede: "Cole um código PIX ou VietQR. A Gaian lê e cota; você envia o USDC para a tesouraria da âncora, uma carteira MPC da Fystack cuja chave nunca fica num só lugar. A âncora paga o QR pela Gaian, e a tesouraria repõe a âncora só até onde a política escrita permite: reposições pequenas para a própria conta da âncora passam sozinhas, o resto espera o grupo de aprovação.",
    "Pay a QR code with USDC": "Pagar um QR com USDC", Country: "País", "Pay from my wallet": "Pagar da minha carteira",
    "QR code text (empty: {s})": "Texto do QR (vazio: {s})", "Amount in {c} (empty: the sample amount)": "Valor em {c} (vazio: o valor de exemplo)",
    "Quote (Gaian)": "Cotação (Gaian)", "Into the treasury (Fystack MPC)": "Na tesouraria (Fystack MPC)", "Paid out (Gaian)": "Pago (Gaian)",
    "Treasury refill (Fystack policy)": "Reposição da tesouraria (política Fystack)", "approved by policy": "aprovada pela política", "The anchor's treasury": "A tesouraria da âncora",
    Policy: "Política", "Last movements": "Últimos movimentos", "Gaian reference rates (per USDC)": "Taxas de referência Gaian (por USDC)",
    // judge mode
    "Run the whole tour": "Rodar o tour completo", "Run it again": "Rodar de novo", "Running on testnet…": "Rodando na testnet…",
    Dispute: "Disputa", Juror: "Jurado", "Cash out (SEP-6)": "Sacar (SEP-6)", "Pay a PIX QR (Gaian)": "Pagar um QR PIX (Gaian)",
    "Cheat: Pay 1 cent less than the order": "Fraude: pagar 1 centavo a menos", "Cheat: Pay someone else, claim it anyway": "Fraude: pagar outra pessoa e reivindicar mesmo assim",
    "Cheat: Reuse a proof made for another order": "Fraude: reusar a prova de outro pedido", "Cheat: Replay a transfer from yesterday": "Fraude: repetir uma transferência de ontem",
    "Cheat: Edit one byte of a signed record": "Fraude: editar um byte de um registro assinado",
    "Check a reputation attestation": "Verificar um atestado de reputação", "Fetch and check": "Buscar e verificar", "Check pasted attestation": "Verificar o atestado colado",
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
    "Open the app": "Abrir o app",
    "Pick a seller; their USDC is locked for you for one hour.": "Escolha um vendedor; o USDC dele fica travado para você por uma hora.",
    "Send the amount from your bank or PayPal to the details shown.": "Envie o valor do seu banco ou PayPal para os dados mostrados.",
    "A zkTLS proof of the transfer goes to the contract, which releases the USDC.": "Uma prova zkTLS da transferência vai para o contrato, que libera o USDC.",
    "Testnet. A test wallet is made for you in one click, with 0 XLM needed.": "Testnet. Uma carteira de teste é criada com um clique, sem precisar de XLM.",
    "Pay a seller, prove it, get USDC": "Pague um vendedor, prove, receba USDC",
    "Withdraw USDC (SEP-24)": "Sacar USDC (SEP-24)", "Withdraw USDC": "Sacar USDC",
    "Cash out to your bank, from any wallet": "Saque para sua conta, de qualquer carteira", "Cash out to your bank": "Saque para sua conta",
    withdrawLede: "Uma carteira Stellar com SEP-24 abre esta página quando você saca USDC por titian-six.vercel.app. Seu USDC vira uma oferta de saque no escrow; um comprador local paga na sua conta, prova e leva o USDC. Ninguém guarda seu USDC no meio do caminho.",
    "Try a withdrawal without a wallet": "Teste um saque sem carteira",
    "This page plays the wallet: it makes a funded testnet account, buys 20 test USDC on the DEX, signs in with SEP-10 and starts a SEP-24 withdrawal of 10 USDC, then opens the same page a wallet would open.": "Esta página faz o papel da carteira: cria uma conta de testnet com fundos, compra 20 USDC de teste na DEX, entra com SEP-10, inicia um saque SEP-24 de 10 USDC e abre a mesma página que uma carteira abriria.",
    "Sellers and cash-outs": "Vendedores e saques", "Lock USDC, get paid in your bank": "Trave USDC, receba na sua conta",
    sellLede: "Compradores pagam direto na sua conta. O contrato só libera seu USDC depois de verificar uma prova de que sua conta recebeu o dinheiro, ou depois que você mesmo libera.",
    "Check it yourself": "Confira você mesmo", "Verify a payment proof": "Verificar uma prova de pagamento",
    verifyLede: "Cole uma claim da Reclaim e seu navegador roda as mesmas checagens que o contrato faz antes de liberar USDC: refaz o hash da claim, recupera o atestador pela assinatura e compara os dois com o rail registrado on-chain. Nada é enviado ao servidor da Titian.",
    "Open to everyone": "Aberto a todos", "Orders in dispute": "Pedidos em disputa",
    disputesLede: "Um painel vota em cada pedido congelado: o USDC só pode ir para o comprador ou voltar ao vendedor, para nenhum outro lugar. O vendedor ainda pode liberar, e uma prova válida ainda liquida o pedido.",
    "My wallet cannot sign here: give me a SEP-7 link": "Minha carteira não assina aqui: quero um link SEP-7",
    "My wallet only sends USDC to the anchor": "Minha carteira só envia USDC para a âncora",
    "Your wallet sends the USDC to Titian's anchor account, which lists it as a cash-out offer to your account. The anchor holds it until it is listed, a few seconds; if no buyer pays you within two days it goes back to your wallet.": "Sua carteira envia o USDC para a conta da âncora da Titian, que o lista como oferta de saque para sua conta. A âncora o guarda só alguns segundos até listar; se ninguém pagar você em dois dias, ele volta para sua carteira.",
    Currency: "Moeda", "Your account that buyers pay": "Sua conta que os compradores pagam", "Get payment instructions": "Receber instruções de pagamento",
    "Sign in my wallet (SEP-7)": "Assinar na minha carteira (SEP-7)", "Copy the link": "Copiar o link",
    "No seller has USDC listed right now. List some on the Sell page.": "Nenhum vendedor tem USDC listado agora. Liste na página Vender.",
    "No peer seller can fill this amount right now. Licensed anchors on Stellar sell USDC too:": "Nenhum vendedor P2P cobre esse valor agora. Âncoras licenciadas na Stellar também vendem USDC:",
    "Stellar Anchor Directory": "Diretório de Âncoras Stellar",
    "Judge mode: all of it in a minute": "Modo jurado: tudo em um minuto",
    "Sell to buyers": "Vender para compradores", "Cash out to my bank": "Sacar para minha conta", "Connect your wallet": "Conecte sua carteira",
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
      const key = el.dataset.i18n || el.dataset.en; // a named key for long text, else the English text itself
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
