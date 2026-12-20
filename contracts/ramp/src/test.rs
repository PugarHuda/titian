extern crate std;
use std::format;
use std::string::String;

use crate::oracle::{Asset, PriceData};
use crate::*;
use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{contract, contractimpl, symbol_short, token::StellarAssetClient, vec};

// ---- mock Reflector forex feed, 14 decimals ----
// EUR: the recent records average 1.08 USD, but the very last one is a 5.00 outlier. Offers
// priced off 1.08 must pass, which proves the band uses the average, not the last tick.
// GBP: no history, so the band falls back to lastprice (1.25).
#[contract]
struct MockOracle;
#[contractimpl]
impl MockOracle {
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let ts = env.ledger().timestamp();
        match asset {
            Asset::Other(s) if s == symbol_short!("EUR") => Some(PriceData { price: 500_000_000_000_000, timestamp: ts }),
            Asset::Other(s) if s == symbol_short!("GBP") => Some(PriceData { price: 125_000_000_000_000, timestamp: ts }),
            // JPY: a feed that stopped at setup time, so it goes stale 3 days after it
            Asset::Other(s) if s == symbol_short!("JPY") => Some(PriceData { price: 1_000_000_000_000, timestamp: 1_800_000_000 - 3 * 86_400 + 60 }),
            _ => None,
        }
    }
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        match asset {
            Asset::Other(s) if s == symbol_short!("EUR") => {
                let mut v = Vec::new(&env);
                let now = env.ledger().timestamp();
                for k in 0..records.min(4) {
                    v.push_back(PriceData { price: 108_000_000_000_000, timestamp: now - 300 * k as u64 });
                }
                Some(v)
            }
            // CHF: 2.00 for the 10 minutes before the last minute, 1.00 for the last minute.
            // Time-weighted that is (60*1 + 600*2)/660 USD; a plain average would say 1.50.
            Asset::Other(s) if s == symbol_short!("CHF") => {
                let now = env.ledger().timestamp();
                Some(vec![
                    &env,
                    PriceData { price: 100_000_000_000_000, timestamp: now - 60 },
                    PriceData { price: 200_000_000_000_000, timestamp: now - 660 },
                ])
            }
            _ => None,
        }
    }
    pub fn decimals(_env: Env) -> u32 {
        14
    }
}

fn keccak(b: &[u8]) -> [u8; 32] {
    Keccak256::digest(b).into()
}

fn eth_addr(sk: &SigningKey) -> [u8; 20] {
    let pk = sk.verifying_key().to_encoded_point(false);
    let h = keccak(&pk.as_bytes()[1..]);
    let mut a = [0u8; 20];
    a.copy_from_slice(&h[12..]);
    a
}

const PROVIDER: &str = "http";
const PARAMS: &str = r#"{"method":"GET","url":"https://wise.com/gateway/v3/profiles/1/transfers/99"}"#;
const PHASH: &str = "0xabc123";
const OWNER: &str = "0xAbCdEf0000000000000000000000000000000001";

fn context(intent: u64, amount: &str, recipient: &str, currency: &str, pid: &str, ts: u64) -> String {
    // canonical JSON: sorted keys, no whitespace
    format!(
        r#"{{"contextAddress":"0x0","contextMessage":"{intent}","extractedParameters":{{"paymentId":"{pid}","targetAmount":"{amount}","targetCurrency":"{currency}","targetRecipientId":"{recipient}","timestamp":"{ts}"}},"providerHash":"{PHASH}"}}"#
    )
}

/// Signs exactly like a Reclaim attestor (ethers `signMessage` over createSignDataForClaim).
fn sign(env: &Env, sk: &SigningKey, ctx: &str, ts: u32) -> Proof {
    sign_by(env, &[sk], ctx, ts)
}

fn sign_by(env: &Env, sks: &[&SigningKey], ctx: &str, ts: u32) -> Proof {
    let id = keccak(format!("{PROVIDER}\n{PARAMS}\n{ctx}").as_bytes());
    let msg = format!("0x{}\n{}\n{}\n{}", hex(&id), OWNER.to_lowercase(), ts, 1);
    let digest = keccak(format!("\x19Ethereum Signed Message:\n{}{}", msg.len(), msg).as_bytes());
    let mut signatures = Vec::new(env);
    for sk in sks {
        let (sig, rec) = sk.sign_prehash_recoverable(&digest).unwrap();
        let mut s = [0u8; 65];
        s[..64].copy_from_slice(&sig.to_bytes());
        s[64] = 27 + rec.to_byte();
        signatures.push_back(BytesN::from_array(env, &s));
    }
    Proof {
        provider: Bytes::from_slice(env, PROVIDER.as_bytes()),
        parameters: Bytes::from_slice(env, PARAMS.as_bytes()),
        context: Bytes::from_slice(env, ctx.as_bytes()),
        owner: Bytes::from_slice(env, OWNER.as_bytes()),
        timestamp_s: ts,
        epoch: 1,
        signatures,
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

struct T {
    env: Env,
    ramp: RampClient<'static>,
    usdc: token::Client<'static>,
    admin: Address,
    seller: Address,
    buyer: Address,
    sk: SigningKey,
}

// ---- commit-reveal voting: jurors commit sealed votes, then reveal them together ----
std::thread_local! {
    static SEALED: core::cell::RefCell<std::vec::Vec<(Address, u64, bool, BytesN<32>)>> = core::cell::RefCell::new(std::vec::Vec::new());
}

/// A juror commits a sealed vote; `reveal` opens it later.
fn vote(t: &T, a: &Address, i: u64, to_buyer: bool) {
    let n = SEALED.with(|s| s.borrow().len()) as u8;
    let salt = BytesN::from_array(&t.env, &[n.wrapping_add(7); 32]);
    let c = t.ramp.vote_commitment(a, &i, &to_buyer, &salt);
    t.ramp.commit_vote(a, &i, &c);
    SEALED.with(|s| s.borrow_mut().push((a.clone(), i, to_buyer, salt)));
}

/// Opens the reveal phase (by waiting out the commit window if some juror never committed)
/// and reveals every sealed vote on this order, in commit order.
fn reveal(t: &T, i: u64) {
    let mine: std::vec::Vec<_> = SEALED.with(|s| s.borrow_mut().extract_if(.., |v| v.1 == i).collect());
    if (mine.len() as u32) < t.ramp.panel(&i).len() {
        t.env.ledger().set_timestamp(t.env.ledger().timestamp() + COMMIT_WINDOW);
    }
    for (a, _, b, salt) in mine {
        // a ruling reached by earlier reveals ends the round: later ones are refused, as on-chain
        let _ = t.ramp.try_reveal_vote(&a, &i, &b, &salt);
    }
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);
    let admin = Address::generate(&env);
    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    StellarAssetClient::new(&env, &sac.address()).mint(&seller, &(1_000 * USDC_UNIT));
    let oracle = env.register(MockOracle, ());
    let sk = SigningKey::from_slice(&[7u8; 32]).unwrap();
    let id = env.register(Ramp, (admin.clone(), sac.address(), oracle, 300u32, 3600u64));
    let ramp = RampClient::new(&env, &id);
    ramp.set_provider(&symbol_short!("wise"), &spec(&env, &[&sk], 1));
    let usdc = token::Client::new(&env, &sac.address());
    T { env, ramp, usdc, admin, seller, buyer, sk }
}

fn spec(env: &Env, attestors: &[&SigningKey], threshold: u32) -> ProviderSpec {
    let mut a = Vec::new(env);
    for sk in attestors {
        a.push_back(BytesN::from_array(env, &eth_addr(sk)));
    }
    ProviderSpec {
        provider_hash: Bytes::from_slice(env, PHASH.as_bytes()),
        attestors: a,
        amount_key: Bytes::from_slice(env, b"targetAmount"),
        recipient_key: Bytes::from_slice(env, b"targetRecipientId"),
        payment_id_key: Bytes::from_slice(env, b"paymentId"),
        currency_key: Bytes::from_slice(env, b"targetCurrency"),
        time_key: Bytes::from_slice(env, b"timestamp"),
        fiat_decimals: 2,
        threshold,
    }
}

fn payee_hash(env: &Env, payee: &str) -> BytesN<32> {
    BytesN::from_array(env, &keccak(payee.as_bytes()))
}

/// 25 bps protocol fee on `amount`.
fn net(amount: i128) -> i128 {
    amount - amount * 25 / 10_000
}

// fair EUR per USDC = 1/1.08 = 0.9259259; seller asks 0.93 (inside the 3% band)
const PRICE: i128 = 9_300_000;

fn offer(t: &T) -> u64 {
    offer_on(t, "wise")
}

fn open_terms() -> Terms {
    Terms { min_order: 0, max_order: 0, gate: None, premium_bps: None }
}

fn offer_on(t: &T, rail: &str) -> u64 {
    let sealed = Bytes::from_slice(&t.env, b"opaque-ciphertext");
    t.ramp.create_offer(&t.seller, &(100 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &Symbol::new(&t.env, rail), &payee_hash(&t.env, "seller-wise-42"), &sealed, &open_terms())
}

#[test]
fn happy_path_releases_usdc() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    assert_eq!(t.ramp.intent(&i).fiat_due, 930); // 10 USDC * 0.93 = 9.30 EUR
    let now = t.env.ledger().timestamp();
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "777", now * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, now as u32));
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));
    // fee_to = admin; 20% of the fee stays in the contract as the insurance pool
    let fee = 10 * USDC_UNIT - net(10 * USDC_UNIT);
    assert_eq!(t.usdc.balance(&t.admin), fee - fee / 5);
    assert_eq!(t.ramp.insurance(), fee / 5);
    let of = t.ramp.offer(&o);
    assert_eq!((of.available, of.locked), (90 * USDC_UNIT, 0));
    assert_eq!(t.ramp.reputation(&t.seller).fills, 1);
    assert_eq!(t.ramp.buyer_stats(&t.buyer).fills, 1);
    // the recipient id never sits on-chain in the clear
    assert_eq!(of.payee_hash, payee_hash(&t.env, "seller-wise-42"));
}

#[test]
fn sep24_status_tracks_intent() {
    let t = setup();
    let o = offer(&t);
    let r = BytesN::from_array(&t.env, &[1u8; 32]);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &Some(r.clone()), &None);
    assert_eq!(t.ramp.sep24_status(&t.buyer, &r).unwrap().state, RefState::Pending);
    let other = Address::generate(&t.env);
    let dup = t.ramp.try_signal_intent(&t.buyer, &other, &o, &USDC_UNIT, &Some(r.clone()), &None);
    assert_eq!(dup.unwrap_err().unwrap().get_code(), Error::RefAlreadyUsed as u32);
    let now = t.env.ledger().timestamp();
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &context(i, "9.30", "seller-wise-42", "EUR", "9", now * 1000), now as u32));
    assert_eq!(t.ramp.sep24_status(&t.buyer, &r).unwrap().state, RefState::Completed);
}

fn fulfill_err(t: &T, i: u64, ctx: &str) -> u32 {
    let now = t.env.ledger().timestamp() as u32;
    t.ramp.try_fulfill(&i, &sign(&t.env, &t.sk, ctx, now)).unwrap_err().unwrap().get_code()
}

#[test]
fn rejects_bad_claims() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let ms = t.env.ledger().timestamp() * 1000;
    assert_eq!(fulfill_err(&t, i, &context(i, "9.29", "seller-wise-42", "EUR", "1", ms)), Error::AmountTooLow as u32);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "someone-else", "EUR", "1", ms)), Error::WrongRecipient as u32);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "seller-wise-42", "GBP", "1", ms)), Error::WrongCurrency as u32);
    assert_eq!(fulfill_err(&t, i, &context(i + 1, "9.30", "seller-wise-42", "EUR", "1", ms)), Error::WrongIntent as u32);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "seller-wise-42", "EUR", "1", ms - 3_600_000)), Error::PaymentBeforeIntent as u32);
}

#[test]
fn nested_lookalike_fields_cannot_shadow_the_real_ones() {
    // the claimant adds an object to the context that sorts before the real fields and
    // carries a large amount, a fresh payment id and the real provider hash: an attestor
    // signs whatever context it is given, so only the parser stands between this and a drain
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let ms = t.env.ledger().timestamp() * 1000;
    let evil = format!(
        r#"{{"a":{{"contextMessage":"{i}","paymentId":"fresh","providerHash":"{PHASH}","targetAmount":"99999","targetCurrency":"EUR","targetRecipientId":"seller-wise-42","timestamp":"{ms}"}},"contextAddress":"0x0","contextMessage":"{i}","extractedParameters":{{"a":{{"targetAmount":"99999"}},"paymentId":"1","targetAmount":"0.01","targetCurrency":"EUR","targetRecipientId":"seller-wise-42","timestamp":"{ms}"}},"providerHash":"{PHASH}"}}"#
    );
    assert_eq!(fulfill_err(&t, i, &evil), Error::AmountTooLow as u32);
    // with the look-alikes only, nothing is found at all
    let only = format!(r#"{{"a":{{"contextMessage":"{i}","providerHash":"{PHASH}","targetAmount":"99999"}},"contextAddress":"0x0"}}"#);
    assert_eq!(fulfill_err(&t, i, &only), Error::MissingField as u32);
}

#[test]
fn rejects_tampered_or_foreign_signature() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let now = t.env.ledger().timestamp();
    let good = context(i, "9.30", "seller-wise-42", "EUR", "1", now * 1000);
    // attestor signed 0.93 EUR; buyer edits the amount upward after signing
    let mut p = sign(&t.env, &t.sk, &context(i, "0.93", "seller-wise-42", "EUR", "1", now * 1000), now as u32);
    p.context = Bytes::from_slice(&t.env, good.as_bytes());
    assert!(t.ramp.try_fulfill(&i, &p).is_err());
    // a key that is not a registered attestor
    let rogue = SigningKey::from_slice(&[9u8; 32]).unwrap();
    let e = t.ramp.try_fulfill(&i, &sign(&t.env, &rogue, &good, now as u32)).unwrap_err().unwrap().get_code();
    assert_eq!(e, Error::UnknownAttestor as u32);
}

#[test]
fn payment_cannot_be_reused() {
    let t = setup();
    let o = offer(&t);
    let now = t.env.ledger().timestamp();
    let i1 = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.fulfill(&i1, &sign(&t.env, &t.sk, &context(i1, "9.30", "seller-wise-42", "EUR", "555", now * 1000), now as u32));
    // the recipient's slot frees up once the first intent settles
    let i2 = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    assert_eq!(fulfill_err(&t, i2, &context(i2, "9.30", "seller-wise-42", "EUR", "555", now * 1000)), Error::PaymentAlreadyUsed as u32);
}

#[test]
fn one_open_intent_per_recipient() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::RecipientBusy as u32);
    assert_eq!(t.ramp.open_intent(&t.buyer, &t.buyer), Some(i));
    // a stranger's intent naming the same recipient does not block the recipient's own caller
    let stranger = Address::generate(&t.env);
    let victim = Address::generate(&t.env);
    t.ramp.signal_intent(&stranger, &victim, &o, &USDC_UNIT, &None, &None);
    t.ramp.signal_intent(&t.buyer, &victim, &o, &USDC_UNIT, &None, &None);
    t.ramp.cancel_intent(&i);
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
}

#[test]
fn sep24_refs_are_namespaced_by_caller() {
    let t = setup();
    let o = offer(&t);
    let r = BytesN::from_array(&t.env, &[7u8; 32]);
    let attacker = Address::generate(&t.env);
    t.ramp.signal_intent(&attacker, &attacker, &o, &USDC_UNIT, &Some(r.clone()), &None);
    // the anchor's own ref is unaffected by someone else using the same bytes first
    assert!(t.ramp.sep24_status(&t.buyer, &r).is_none());
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &Some(r.clone()), &None);
    assert_eq!(t.ramp.sep24_status(&t.buyer, &r).unwrap().state, RefState::Pending);
}

#[test]
fn price_band_enforced() {
    let t = setup();
    let h = payee_hash(&t.env, "x");
    let b = Bytes::new(&t.env);
    let w = symbol_short!("wise");
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("EUR"), &10_000_000, &w, &h, &b, &open_terms());
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::PriceOutOfBand as u32); // 1.00 vs fair 0.926 = 8% off
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("IDR"), &PRICE, &w, &h, &b, &open_terms());
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::NoOraclePrice as u32);
    // the average (1.08) is used, not the 5.00 last tick: fair = 0.9259 EUR per USDC
    assert_eq!(t.ramp.fair_price(&symbol_short!("EUR")), 9_259_259);
    // no history: falls back to lastprice, 1 / 1.25 = 0.8 GBP per USDC
    assert_eq!(t.ramp.fair_price(&symbol_short!("GBP")), 8_000_000);
}

#[test]
fn expiry_returns_liquidity() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(40 * USDC_UNIT), &None, &None);
    assert_eq!(t.ramp.try_withdraw(&o, &(80 * USDC_UNIT)).unwrap_err().unwrap().get_code(), Error::BadAmount as u32);
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 3601);
    let now = t.env.ledger().timestamp();
    assert_eq!(fulfill_err(&t, i, &context(i, "37.20", "seller-wise-42", "EUR", "1", now * 1000)), Error::IntentExpired as u32);
    t.ramp.cancel_intent(&i);
    t.ramp.withdraw(&o, &(100 * USDC_UNIT));
    // the bond comes back when the offer is closed
    assert_eq!(t.usdc.balance(&t.seller), 995 * USDC_UNIT);
    t.ramp.close_offer(&o);
    assert_eq!(t.usdc.balance(&t.seller), 1_000 * USDC_UNIT);
}

/// Checks one proof signed by Reclaim's live attestor 0x2448…9072, then that changing `from` to
/// `to` in its context breaks it. Proves our on-chain digest matches what attestors actually sign.
fn check_real_proof(json: &str, from: &str, to: &str) {
    let env = Env::default();
    let j: serde_json::Value = serde_json::from_str(json).unwrap();
    let s = |k: &str| Bytes::from_slice(&env, j[k].as_str().unwrap().as_bytes());
    let sig_hex = j["signature"].as_str().unwrap().trim_start_matches("0x");
    let mut sig = [0u8; 65];
    for i in 0..65 {
        sig[i] = u8::from_str_radix(&sig_hex[i * 2..i * 2 + 2], 16).unwrap();
    }
    let mut p = Proof {
        provider: s("provider"),
        parameters: s("parameters"),
        context: s("context"),
        owner: s("owner"),
        timestamp_s: j["timestampS"].as_u64().unwrap() as u32,
        epoch: j["epoch"].as_u64().unwrap() as u32,
            signatures: vec![&env, BytesN::from_array(&env, &sig)],
    };
    let mut att = [0u8; 20];
    for i in 0..20 {
        att[i] = u8::from_str_radix(&"244897572368eadf65bfbc5aec98d8e5443a9072"[i * 2..i * 2 + 2], 16).unwrap();
    }
    let a = Address::generate(&env);
    let id = env.register(Ramp, (a.clone(), a.clone(), a, 300u32, 3600u64));
    let att = vec![&env, BytesN::from_array(&env, &att)];
    env.as_contract(&id, || crate::verify_claim(&env, &p, &att, 1));
    // one changed byte in the context must break it
    p.context = Bytes::from_slice(&env, j["context"].as_str().unwrap().replace(from, to).as_bytes());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| env.as_contract(&id, || crate::verify_claim(&env, &p, &att, 1))));
    assert!(r.is_err());
}

#[test]
fn admin_cannot_swap_attestors_under_an_offer() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    // admin (or whoever steals its key) points the rail at their own attestor...
    let rogue = SigningKey::from_slice(&[9u8; 32]).unwrap();
    t.ramp.set_provider(&symbol_short!("wise"), &spec(&t.env, &[&rogue], 1));
    let now = t.env.ledger().timestamp();
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "1", now * 1000);
    // ...but the existing offer still trusts only the attestor it was created with
    let e = t.ramp.try_fulfill(&i, &sign(&t.env, &rogue, &ctx, now as u32)).unwrap_err().unwrap().get_code();
    assert_eq!(e, Error::UnknownAttestor as u32);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, now as u32));
}

#[test]
fn threshold_needs_distinct_attestors() {
    let t = setup();
    let a2 = SigningKey::from_slice(&[11u8; 32]).unwrap();
    t.ramp.set_provider(&symbol_short!("wise2"), &spec(&t.env, &[&t.sk, &a2], 2));
    let o = offer_on(&t, "wise2");
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let now = t.env.ledger().timestamp();
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "1", now * 1000);
    let one = t.ramp.try_fulfill(&i, &sign_by(&t.env, &[&t.sk], &ctx, now as u32));
    assert_eq!(one.unwrap_err().unwrap().get_code(), Error::UnknownAttestor as u32);
    let twice = t.ramp.try_fulfill(&i, &sign_by(&t.env, &[&t.sk, &t.sk], &ctx, now as u32));
    assert_eq!(twice.unwrap_err().unwrap().get_code(), Error::UnknownAttestor as u32);
    t.ramp.fulfill(&i, &sign_by(&t.env, &[&t.sk, &a2], &ctx, now as u32));
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));
}

#[test]
fn seller_can_release_by_hand() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.seller_release(&i);
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));
    assert_eq!(t.ramp.offer(&o).locked, 0);
}

#[test]
fn disputes_freeze_until_the_arbiter_decides() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let stranger = Address::generate(&t.env);
    assert_eq!(t.ramp.try_dispute(&stranger, &i).unwrap_err().unwrap().get_code(), Error::NotParty as u32);
    assert_eq!(t.ramp.try_commit_vote(&t.admin, &i, &BytesN::from_array(&t.env, &[0; 32])).unwrap_err().unwrap().get_code(), Error::NotDisputed as u32);
    t.ramp.dispute(&t.buyer, &i);
    // past expiry nobody can quietly cancel it
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 7200);
    assert_eq!(t.ramp.try_cancel_intent(&i).unwrap_err().unwrap().get_code(), Error::Disputed as u32);
    vote(&t, &t.admin, i, false);
    reveal(&t, i);
    let of = t.ramp.offer(&o);
    assert_eq!((of.available, of.locked), (100 * USDC_UNIT, 0));

    // an arbiter that never rules: after the window, anyone returns it to the seller
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    let exp = t.env.ledger().timestamp() + 3600;
    t.env.ledger().set_timestamp(exp + 7 * 86_400);
    assert!(t.ramp.try_cancel_intent(&i).is_err());
    t.env.ledger().set_timestamp(exp + 7 * 86_400 + 1);
    t.ramp.cancel_intent(&i);
    assert_eq!(t.ramp.offer(&o).available, 100 * USDC_UNIT);

    // a late but valid proof also settles a dispute
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let created = t.env.ledger().timestamp();
    t.ramp.dispute(&t.seller, &i);
    t.env.ledger().set_timestamp(created + 7200);
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "2", created * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, created as u32));
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));
}

#[test]
fn buyer_limits_grow_with_history() {
    let t = setup();
    let sealed = Bytes::from_slice(&t.env, b"x");
    let o = t.ramp.create_offer(&t.seller, &(500 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &payee_hash(&t.env, "seller-wise-42"), &sealed, &open_terms());
    assert_eq!(t.ramp.buyer_limit(&t.buyer), 100 * USDC_UNIT);
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &(101 * USDC_UNIT), &None, &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::OverLimit as u32);
    // a seller's manual release does not count: no farming limits with a sock-puppet buyer
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    t.ramp.seller_release(&i);
    assert_eq!(t.ramp.buyer_limit(&t.buyer), 100 * USDC_UNIT);
    // a proven purchase does
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    let created = t.env.ledger().timestamp();
    let ctx = context(i, "0.93", "seller-wise-42", "EUR", "7", created * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, created as u32));
    assert_eq!(t.ramp.buyer_limit(&t.buyer), 200 * USDC_UNIT);
    let r = t.ramp.try_set_policy(&101, &t.admin, &vec![&t.env, t.admin.clone()], &1, &500, &USDC_UNIT, &USDC_UNIT);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::FeeTooHigh as u32);
}

// ---- property checks for the byte parsers the contract trusts ----

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 33
    }
}

#[test]
fn parse_decimal_roundtrips() {
    let mut r = Lcg(1);
    for _ in 0..5_000 {
        let int = (r.next() % 10_000_000_000) as i128;
        let frac = (r.next() % 100) as i128;
        let mut s = format!("{int}");
        if r.next() % 2 == 0 && s.len() > 3 {
            // thousands separators
            let b = s.as_bytes();
            let mut o = String::new();
            for (k, c) in b.iter().enumerate() {
                if k > 0 && (b.len() - k) % 3 == 0 {
                    o.push(',');
                }
                o.push(*c as char);
            }
            s = o;
        }
        let s = format!("{s}.{frac:02}");
        assert_eq!(crate::proof::parse_decimal(s.as_bytes(), 2), Some(int * 100 + frac), "{s}");
        // extra digits are truncated, never rounded up
        assert_eq!(crate::proof::parse_decimal(format!("{s}9").as_bytes(), 2), Some(int * 100 + frac));
    }
    // arbitrary bytes never panic
    for _ in 0..5_000 {
        let n = (r.next() % 12) as usize;
        let b: std::vec::Vec<u8> = (0..n).map(|_| b"0123456789.,-e x"[(r.next() % 16) as usize]).collect();
        let _ = crate::proof::parse_decimal(&b, 2);
    }
}

#[test]
fn json_str_matches_serde_or_refuses() {
    let mut r = Lcg(7);
    let alphabet = b"ab\"\\:,{}x1 ";
    for _ in 0..3_000 {
        let mut m = serde_json::Map::new();
        for k in 0..(1 + r.next() % 4) {
            let n = (r.next() % 10) as usize;
            let v: String = (0..n).map(|_| alphabet[(r.next() % alphabet.len() as u64) as usize] as char).collect();
            m.insert(format!("k{k}"), serde_json::Value::String(v));
        }
        let json = serde_json::to_string(&m).unwrap();
        for (k, v) in &m {
            let v = v.as_str().unwrap();
            let got = crate::proof::json_str(json.as_bytes(), k.as_bytes());
            if v.contains('"') || v.contains('\\') {
                assert_eq!(got, None, "{json}");
            } else {
                assert_eq!(got, Some(v.as_bytes()), "{json}");
            }
        }
    }
}

// ---- bond, panel, evidence, order rules, remittance, TWAP ----

#[test]
fn panel_votes_and_slashes_the_bond() {
    let t = setup();
    let (a1, a2, a3) = (Address::generate(&t.env), Address::generate(&t.env), Address::generate(&t.env));
    t.ramp.set_policy(&25, &t.admin, &vec![&t.env, a1.clone(), a2.clone(), a3.clone()], &2, &500, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    let o = offer(&t);
    assert_eq!(t.ramp.offer(&o).bond, 5 * USDC_UNIT);
    assert_eq!(t.usdc.balance(&t.seller), 895 * USDC_UNIT);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    vote(&t, &a1, i, true);
    assert_eq!(t.ramp.try_commit_vote(&a1, &i, &BytesN::from_array(&t.env, &[0; 32])).unwrap_err().unwrap().get_code(), Error::AlreadyVoted as u32);
    assert_eq!(t.ramp.try_commit_vote(&t.admin, &i, &BytesN::from_array(&t.env, &[0; 32])).unwrap_err().unwrap().get_code(), Error::NotArbiter as u32);
    // sealed: a committed vote shows nowhere until reveals open
    assert_eq!(t.ramp.votes(&i).buyer.len(), 0);
    // one vote is not a ruling
    assert_eq!(t.usdc.balance(&t.buyer), 0);
    // a split panel waits; the second buyer vote decides
    vote(&t, &a3, i, false);
    vote(&t, &a2, i, true);
    reveal(&t, i);
    // the buyer gets the USDC plus 10% of it from the seller's bond
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT) + USDC_UNIT);
    let of = t.ramp.offer(&o);
    assert_eq!((of.available, of.locked, of.bond), (90 * USDC_UNIT, 0, 4 * USDC_UNIT));
    assert_eq!(t.ramp.reputation(&t.seller).lost, 1);
    // the seller takes back the rest, bond included
    t.ramp.close_offer(&o);
    assert_eq!(t.usdc.balance(&t.seller), 989 * USDC_UNIT);
}

#[test]
fn close_offer_waits_for_open_intents() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    assert_eq!(t.ramp.try_close_offer(&o).unwrap_err().unwrap().get_code(), Error::OfferBusy as u32);
    t.ramp.cancel_intent(&i);
    t.ramp.close_offer(&o);
    assert_eq!(t.usdc.balance(&t.seller), 1_000 * USDC_UNIT);
}

#[test]
fn parties_can_attach_evidence() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    t.ramp.add_evidence(&t.buyer, &i, &Bytes::from_slice(&t.env, b"bank ref 8841, sha256 of receipt: 9f2c..."));
    t.ramp.add_evidence(&t.seller, &i, &Bytes::from_slice(&t.env, b"nothing arrived as of 14:05"));
    let stranger = Address::generate(&t.env);
    let r = t.ramp.try_add_evidence(&stranger, &i, &Bytes::from_slice(&t.env, b"x"));
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::NotParty as u32);
    let long = Bytes::from_slice(&t.env, &[b'a'; 513]);
    assert_eq!(t.ramp.try_add_evidence(&t.buyer, &i, &long).unwrap_err().unwrap().get_code(), Error::FieldTooLarge as u32);
    let ev = t.ramp.evidence(&i);
    assert_eq!((ev.len(), ev.get(1).unwrap().by), (2, t.seller.clone()));
    // the seller cannot use up the buyer's slots
    for _ in 0..3 {
        t.ramp.add_evidence(&t.seller, &i, &Bytes::from_slice(&t.env, b"more"));
    }
    let r = t.ramp.try_add_evidence(&t.seller, &i, &Bytes::from_slice(&t.env, b"more"));
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::FieldTooLarge as u32);
    t.ramp.add_evidence(&t.buyer, &i, &Bytes::from_slice(&t.env, b"still heard"));
}

#[test]
fn offer_rules_size_and_gate() {
    let t = setup();
    let gate = Address::generate(&t.env);
    let terms = Terms { min_order: 5 * USDC_UNIT, max_order: 20 * USDC_UNIT, gate: Some(gate.clone()), premium_bps: None };
    let sealed = Bytes::from_slice(&t.env, b"x");
    let o = t.ramp.create_offer(&t.seller, &(100 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &payee_hash(&t.env, "p"), &sealed, &terms);
    for a in [USDC_UNIT, 21 * USDC_UNIT] {
        let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &a, &None, &None);
        assert_eq!(r.unwrap_err().unwrap().get_code(), Error::OrderSize as u32);
    }
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(5 * USDC_UNIT), &None, &None);
    // the gate had to co-sign
    assert!(t.env.auths().iter().any(|(a, _)| *a == gate));
    let bad = Terms { min_order: 10, max_order: 5, gate: None, premium_bps: None };
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &payee_hash(&t.env, "p"), &sealed, &bad);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::BadAmount as u32);
}

#[test]
fn a_proven_remittance_settles_even_when_the_oracle_goes_stale() {
    let t = setup();
    let o = offer(&t);
    let family = Address::generate(&t.env);
    let onward = Onward { currency: symbol_short!("JPY"), provider: symbol_short!("wise"), payee_hash: payee_hash(&t.env, "jp-acct"), payee_box: Bytes::from_slice(&t.env, b"sealed") };
    let i = t.ramp.signal_intent(&t.buyer, &family, &o, &(10 * USDC_UNIT), &None, &Some(onward));
    // the feed stops updating while the buyer pays: the paid order must not be stuck
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 120);
    let now = t.env.ledger().timestamp();
    assert_eq!(code(t.ramp.try_fair_price(&symbol_short!("JPY"))), Error::NoOraclePrice as u32);
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "r-stale", now * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, now as u32));
    // the cash-out offer exists with no starting quote; it floats, so it prices itself once the feed is back
    let cash = t.ramp.offer(&1);
    assert_eq!((cash.seller, cash.price_e7, cash.available), (family, 0, net(10 * USDC_UNIT)));
}

#[test]
fn remittance_becomes_a_cash_out_offer() {
    let t = setup();
    let o = offer(&t);
    let family = Address::generate(&t.env);
    let onward = Onward { currency: symbol_short!("GBP"), provider: symbol_short!("wise"), payee_hash: payee_hash(&t.env, "gb-acct"), payee_box: Bytes::from_slice(&t.env, b"sealed") };
    // a currency the oracle cannot price is refused up front
    let mut no_price = onward.clone();
    no_price.currency = symbol_short!("IDR");
    let r = t.ramp.try_signal_intent(&t.buyer, &family, &o, &(10 * USDC_UNIT), &None, &Some(no_price));
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::NoOraclePrice as u32);

    let i = t.ramp.signal_intent(&t.buyer, &family, &o, &(10 * USDC_UNIT), &None, &Some(onward));
    let created = t.env.ledger().timestamp();
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "r1", created * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, created as u32));
    // nothing landed in a wallet: it is an offer in the family's name at the oracle rate
    assert_eq!(t.usdc.balance(&family), 0);
    let cash = t.ramp.offer(&1);
    assert_eq!((cash.seller.clone(), cash.currency, cash.price_e7, cash.available, cash.bond), (family.clone(), symbol_short!("GBP"), 8_000_000, net(10 * USDC_UNIT), 0));
    // it floats at the oracle rate, and the sender can track it from their order
    assert_eq!((cash.premium_bps, t.ramp.onward_offer(&i)), (Some(0), Some(1)));
    assert_eq!(t.ramp.offer(&o).sold, 10 * USDC_UNIT);
    // nobody bought it in two days: anyone may refund it to the sender, no signature needed
    t.env.ledger().set_timestamp(created + 2 * 86_400 + 1);
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &1, &USDC_UNIT, &None, &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::Paused as u32);
    t.ramp.close_offer(&1);
    assert!(t.env.auths().is_empty());
    assert_eq!(t.usdc.balance(&family), net(10 * USDC_UNIT));
    assert!(t.ramp.offer(&1).closed);
}

#[test]
fn reference_price_is_time_weighted() {
    let t = setup();
    // (60*1.00 + 600*2.00) / 660 USD per CHF -> 0.5238095 CHF per USDC
    assert_eq!(t.ramp.fair_price(&symbol_short!("CHF")), 5_238_095);
}

#[test]
fn seller_stats_track_release_time() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 120);
    t.ramp.seller_release(&i);
    let r = t.ramp.reputation(&t.seller);
    assert_eq!((r.fills, r.secs, r.lost), (1, 120, 0));
}

#[test]
fn buyers_who_never_pay_cool_down() {
    let t = setup();
    let o = offer(&t);
    // cancelling your own order in time is free
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    t.ramp.cancel_intent(&i);
    assert_eq!(t.ramp.buyer_stats(&t.buyer).strikes, 0);
    // letting three expire is not
    for _ in 0..3 {
        let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
        t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 3_601);
        t.ramp.cancel_intent(&i);
    }
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::Cooldown as u32);
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 86_400);
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
}

#[test]
fn floating_price_follows_the_oracle() {
    let t = setup();
    let sealed = Bytes::from_slice(&t.env, b"s");
    let terms = |p: i32| Terms { min_order: 0, max_order: 0, gate: None, premium_bps: Some(p) };
    // a premium outside the 3% band is refused
    let r = t.ramp.try_create_offer(&t.seller, &(100 * USDC_UNIT), &symbol_short!("EUR"), &0, &symbol_short!("wise"), &payee_hash(&t.env, "p"), &sealed, &terms(400));
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::PriceOutOfBand as u32);
    let o = t.ramp.create_offer(&t.seller, &(100 * USDC_UNIT), &symbol_short!("EUR"), &0, &symbol_short!("wise"), &payee_hash(&t.env, "p"), &sealed, &terms(100));
    let fair = t.ramp.fair_price(&symbol_short!("EUR"));
    assert_eq!(t.ramp.offer_price(&o), fair * 10_100 / 10_000);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    assert_eq!(t.ramp.intent(&i).fiat_due, t.ramp.quote(&o, &(10 * USDC_UNIT)));
    t.ramp.set_price(&o, &PRICE);
    assert_eq!((t.ramp.offer_price(&o), t.ramp.offer(&o).premium_bps), (PRICE, None));
}

#[test]
fn paused_offers_take_no_orders() {
    let t = setup();
    let o = offer(&t);
    t.ramp.set_paused(&o, &true);
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::Paused as u32);
    t.ramp.set_paused(&o, &false);
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
}

#[test]
fn staked_jurors_are_drawn_for_disputes() {
    let t = setup();
    let sac = StellarAssetClient::new(&t.env, &t.usdc.address);
    let jurors: std::vec::Vec<Address> = (0..4).map(|_| Address::generate(&t.env)).collect();
    for j in &jurors {
        sac.mint(j, &(10 * USDC_UNIT));
    }
    assert_eq!(t.ramp.try_join_panel(&jurors[0], &(5 * USDC_UNIT)).unwrap_err().unwrap().get_code(), Error::StakeTooLow as u32);
    for j in &jurors {
        t.ramp.join_panel(j, &(10 * USDC_UNIT));
    }
    t.ramp.join_panel(&t.seller, &(10 * USDC_UNIT));
    t.ramp.set_policy(&25, &t.admin, &vec![&t.env, t.admin.clone()], &2, &500, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 3_601);
    // someone who joins right before the dispute is not drawn for it
    let late = Address::generate(&t.env);
    sac.mint(&late, &(10 * USDC_UNIT));
    t.ramp.join_panel(&late, &(10 * USDC_UNIT));
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    let panel = t.ramp.panel(&i);
    // three staked jurors, never the seller in the dispute, not the admin while the pool suffices
    assert_eq!(panel.len(), 3);
    assert!(!panel.contains(&t.seller) && !panel.contains(&t.admin) && !panel.contains(&late));
    assert_eq!(t.ramp.try_commit_vote(&t.admin, &i, &BytesN::from_array(&t.env, &[0; 32])).unwrap_err().unwrap().get_code(), Error::NotArbiter as u32);
    // a juror on an open case cannot take the stake and run
    let j0 = panel.get(0).unwrap();
    assert_eq!(t.ramp.try_leave_panel(&j0).unwrap_err().unwrap().get_code(), Error::JurorBusy as u32);
    // one juror votes against the ruling: 10% of their stake goes to the two who carried it
    let dissent = panel.get(2).unwrap();
    vote(&t, &dissent, i, false);
    vote(&t, &j0, i, true);
    vote(&t, &panel.get(1).unwrap(), i, true);
    reveal(&t, i);
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT) + USDC_UNIT);
    assert_eq!(t.ramp.juror(&dissent).unwrap().stake, 9 * USDC_UNIT);
    assert_eq!(t.ramp.juror(&panel.get(1).unwrap()).unwrap().stake, 10 * USDC_UNIT + USDC_UNIT / 2);
    let tot = t.ramp.totals();
    assert_eq!((tot.orders, tot.settled, tot.disputes, tot.volume), (1, 1, 1, 10 * USDC_UNIT));
    t.ramp.leave_panel(&j0);
    assert_eq!(t.usdc.balance(&j0), 10 * USDC_UNIT + USDC_UNIT / 2);
    assert!(!t.ramp.pool().contains(&j0));
    // the seller lost: no more panel seats for them once they leave
    t.ramp.leave_panel(&t.seller);
    sac.mint(&t.seller, &(10 * USDC_UNIT));
    assert_eq!(t.ramp.try_join_panel(&t.seller, &(10 * USDC_UNIT)).unwrap_err().unwrap().get_code(), Error::NotArbiter as u32);
    // the pool is capped, so a dispute's footprint (every pool juror) stays within limits
    while t.ramp.pool().len() < 30 {
        let j = Address::generate(&t.env);
        sac.mint(&j, &(10 * USDC_UNIT));
        t.ramp.join_panel(&j, &(10 * USDC_UNIT));
    }
    // a full pool is not closed: a higher stake replaces the lowest idle juror (the slashed
    // dissenter, 9 USDC), who is refunded
    let idle = |a: &Address| t.ramp.juror(a).unwrap().cases == 0;
    let low = t.ramp.pool().iter().filter(|a| idle(a)).min_by_key(|a| t.ramp.juror(a).unwrap().stake).unwrap();
    let floor = t.ramp.juror(&low).unwrap().stake;
    assert!(floor < 10 * USDC_UNIT);
    let extra = Address::generate(&t.env);
    sac.mint(&extra, &(10 * USDC_UNIT));
    let before = t.usdc.balance(&low);
    t.ramp.join_panel(&extra, &(10 * USDC_UNIT));
    assert_eq!(t.ramp.pool().len(), 30);
    assert!(t.ramp.pool().contains(&extra) && !t.ramp.pool().contains(&low));
    assert_eq!(t.usdc.balance(&low), before + floor);
    // the evictor's stake is locked for the warmup, so evicting cannot be repeated for free
    assert_eq!(t.ramp.try_leave_panel(&extra).unwrap_err().unwrap().get_code(), Error::JurorBusy as u32);
    // a seat now costs 10% more than the lowest stake (10 USDC): 10.5 is not enough
    let late2 = Address::generate(&t.env);
    sac.mint(&late2, &(11 * USDC_UNIT));
    assert_eq!(t.ramp.try_join_panel(&late2, &(10 * USDC_UNIT + USDC_UNIT / 2)).unwrap_err().unwrap().get_code(), Error::PoolFull as u32);
    t.ramp.join_panel(&late2, &(11 * USDC_UNIT));
    assert!(t.ramp.pool().contains(&late2));
}

#[test]
fn trusted_sellers_post_half_the_bond() {
    let t = setup();
    let o = offer(&t);
    assert_eq!(t.ramp.offer(&o).bond, 5 * USDC_UNIT);
    for _ in 0..10 {
        let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None, &None);
        t.ramp.seller_release(&i);
    }
    let o2 = offer(&t);
    assert_eq!(t.ramp.offer(&o2).bond, 5 * USDC_UNIT / 2);
}

/// Random sequences of every state-changing call. After each step the contract must hold
/// exactly what its offers and jurors account for: available + locked + bond over all offers,
/// plus every juror's stake.
#[test]
fn escrow_always_backs_every_offer() {
    let t = setup();
    StellarAssetClient::new(&t.env, &t.usdc.address).mint(&t.seller, &(100_000 * USDC_UNIT));
    let buyers: std::vec::Vec<Address> = (0..10).map(|_| Address::generate(&t.env)).collect();
    let jurors: std::vec::Vec<Address> = (0..5).map(|_| Address::generate(&t.env)).collect();
    for j in &jurors {
        StellarAssetClient::new(&t.env, &t.usdc.address).mint(j, &(1_000 * USDC_UNIT));
    }
    let sealed = Bytes::from_slice(&t.env, b"s");
    let mut rng = Lcg(2026);
    let mut open: std::vec::Vec<u64> = std::vec::Vec::new();
    let mut pid = 0u32;
    for _ in 0..600 {
        let pick = |rng: &mut Lcg, n: usize| (rng.next() % n.max(1) as u64) as usize;
        let offers = t.ramp.offer_count();
        match rng.next() % 13 {
            0 => {
                let a = (10 + rng.next() % 50) as i128 * USDC_UNIT;
                let _ = t.ramp.try_create_offer(&t.seller, &a, &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &payee_hash(&t.env, "seller-wise-42"), &sealed, &open_terms());
            }
            1 | 2 | 10 | 11 | 12 if offers > 0 => {
                let b = &buyers[pick(&mut rng, buyers.len())];
                let a = (1 + rng.next() % 20) as i128 * USDC_UNIT;
                let onward = (rng.next() % 4 == 0).then(|| Onward { currency: symbol_short!("GBP"), provider: symbol_short!("wise"), payee_hash: payee_hash(&t.env, "g"), payee_box: sealed.clone() });
                if let Ok(Ok(i)) = t.ramp.try_signal_intent(b, b, &(rng.next() % offers), &a, &None, &onward) {
                    open.push(i);
                }
            }
            3 if !open.is_empty() => {
                let i = open[pick(&mut rng, open.len())];
                if let Ok(Ok(it)) = t.ramp.try_intent(&i) {
                    let of = t.ramp.offer(&it.offer_id);
                    if of.currency == symbol_short!("EUR") {
                        pid += 1;
                        let due = format!("{}.{:02}", it.fiat_due / 100, it.fiat_due % 100);
                        let ctx = context(i, &due, "seller-wise-42", "EUR", &format!("p{pid}"), it.created * 1000);
                        let _ = t.ramp.try_fulfill(&i, &sign(&t.env, &t.sk, &ctx, it.created as u32));
                    }
                }
            }
            4 if !open.is_empty() => {
                let _ = t.ramp.try_seller_release(&open[pick(&mut rng, open.len())]);
            }
            5 if !open.is_empty() => {
                let i = open[pick(&mut rng, open.len())];
                if let Ok(Ok(it)) = t.ramp.try_intent(&i) {
                    let _ = t.ramp.try_dispute(&it.recipient, &i);
                }
            }
            6 if !open.is_empty() => {
                let to_buyer = rng.next() % 2 == 0;
                let i = open[pick(&mut rng, open.len())];
                let panel = t.ramp.panel(&i);
                if !panel.is_empty() {
                    let m = panel.get(pick(&mut rng, panel.len() as usize) as u32).unwrap();
                    // commit, or reveal if already committed (a wrong guess at the vote is refused)
                    let salt = BytesN::from_array(&t.env, &[if to_buyer { 1 } else { 2 }; 32]);
                    let cm = t.ramp.vote_commitment(&m, &i, &to_buyer, &salt);
                    if t.ramp.try_commit_vote(&m, &i, &cm).is_err() {
                        let _ = t.ramp.try_reveal_vote(&m, &i, &to_buyer, &salt);
                    }
                }
            }
            7 => {
                t.env.ledger().set_timestamp(t.env.ledger().timestamp() + rng.next() % 5_000);
                if !open.is_empty() {
                    let _ = t.ramp.try_cancel_intent(&open[pick(&mut rng, open.len())]);
                }
            }
            8 if offers > 0 => {
                let o = rng.next() % offers;
                let a = (1 + rng.next() % 30) as i128 * USDC_UNIT;
                let _ = t.ramp.try_withdraw(&o, &a);
            }
            9 if offers > 0 => {
                let _ = t.ramp.try_close_offer(&(rng.next() % offers));
                // jurors come and go too
                let j = &jurors[pick(&mut rng, jurors.len())];
                if t.ramp.juror(j).is_some() {
                    let _ = t.ramp.try_leave_panel(j);
                } else {
                    let _ = t.ramp.try_join_panel(j, &(10 * USDC_UNIT));
                }
            }
            _ => {}
        }
        open.retain(|i| t.ramp.try_intent(i).is_ok());
        let mut held = 0i128;
        for o in 0..t.ramp.offer_count() {
            let of = t.ramp.offer(&o);
            assert!(of.available >= 0 && of.locked >= 0 && of.bond >= 0);
            held += of.available + of.locked + of.bond;
        }
        for j in t.ramp.pool().iter() {
            held += t.ramp.juror(&j).unwrap().stake;
        }
        held += t.ramp.insurance();
        assert_eq!(t.usdc.balance(&t.ramp.address), held);
    }
    // the run must have exercised the paths, not just failed calls
    assert!(t.ramp.intent_count() > 50 && t.ramp.offer_count() > 10);
}

fn strkey(a: &Address) -> std::string::String {
    let s = a.to_string();
    let mut b = [0u8; 56];
    s.copy_into_slice(&mut b[..s.len() as usize]);
    std::str::from_utf8(&b[..s.len() as usize]).unwrap().into()
}

#[test]
fn proves_payments_for_trustless_work_escrows() {
    let t = setup();
    let escrow = Address::generate(&t.env);
    let id = format!("{}:{}", strkey(&escrow), strkey(&t.seller));
    t.ramp.register_escrow(&t.seller, &escrow, &symbol_short!("wise"), &payee_hash(&t.env, "seller-wise-42"), &symbol_short!("EUR"), &50_000);
    let e = t.ramp.try_register_escrow(&t.seller, &escrow, &symbol_short!("wise"), &payee_hash(&t.env, "x"), &symbol_short!("EUR"), &1).unwrap_err().unwrap().get_code();
    assert_eq!(e, Error::EscrowExists as u32);
    // terms someone else registers for the same escrow sit under their own name, apart
    let stranger = Address::generate(&t.env);
    t.ramp.register_escrow(&stranger, &escrow, &symbol_short!("wise"), &payee_hash(&t.env, "x"), &symbol_short!("EUR"), &1);
    let now = t.env.ledger().timestamp();
    let ctx = |msg: &str, amount: &str, pid: &str| context(0, amount, "seller-wise-42", "EUR", pid, now * 1000).replace(r#""contextMessage":"0""#, &format!(r#""contextMessage":"{msg}""#));
    let err = |c: &str| t.ramp.try_prove_escrow(&t.seller, &escrow, &sign(&t.env, &t.sk, c, now as u32)).unwrap_err().unwrap().get_code();
    assert_eq!(err(&ctx(&id, "499.99", "9")), Error::AmountTooLow as u32);
    // the bare escrow id, without the seller, does not match
    assert_eq!(err(&ctx(&strkey(&escrow), "500.00", "9")), Error::WrongIntent as u32);
    // a proof made for a Titian order, or another escrow, cannot release this one
    assert_eq!(err(&ctx("0", "500.00", "9")), Error::WrongIntent as u32);
    assert_eq!(err(&ctx(&strkey(&Address::generate(&t.env)), "500.00", "9")), Error::WrongIntent as u32);
    t.ramp.prove_escrow(&t.seller, &escrow, &sign(&t.env, &t.sk, &ctx(&id, "500.00", "9"), now as u32));
    assert_eq!(t.ramp.escrow(&t.seller, &escrow).unwrap().paid, Some(Bytes::from_slice(&t.env, b"9")));
    assert_eq!(err(&ctx(&id, "500.00", "10")), Error::EscrowPaid as u32);
    assert_eq!(t.ramp.escrow(&stranger, &escrow).unwrap().paid, None);
    // the stranger's look-alike terms cannot take the buyer's proof for the real seller
    let twin = Address::generate(&t.env);
    t.ramp.register_escrow(&twin, &escrow, &symbol_short!("wise"), &payee_hash(&t.env, "seller-wise-42"), &symbol_short!("EUR"), &50_000);
    let c = ctx(&id, "500.00", "11");
    assert_eq!(t.ramp.try_prove_escrow(&twin, &escrow, &sign(&t.env, &t.sk, &c, now as u32)).unwrap_err().unwrap().get_code(), Error::WrongIntent as u32);
    // the transfer is spent for Titian orders too
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "seller-wise-42", "EUR", "9", now * 1000)), Error::PaymentAlreadyUsed as u32);
}

/// From reclaim-js-sdk's test suite.
#[test]
fn verifies_real_reclaim_attestor_signature() {
    check_real_proof(include_str!("real_reclaim_proof.json"), "mushaheedsyed", "mushaheedsyeD");
}

/// Made by us on 2026-12-20 against the public attestor (a CoinGecko price, contextMessage "7"),
/// so the proof and its intent binding come from the live network, not a test key.
#[test]
fn verifies_a_fresh_proof_from_the_live_attestor() {
    check_real_proof(include_str!("real_attestor_2026.json"), "\"contextMessage\":\"7\"", "\"contextMessage\":\"8\"");
}

#[test]
fn verifies_a_real_paypal_sandbox_payment_proof() {
    // a 1.00 USD PayPal sandbox payment, proven through Reclaim's public attestor by
    // web/scripts/paypal.ts with the order id in the context (here a dummy, 999999)
    let json = include_str!("real_paypal_2026.json");
    check_real_proof(json, "\"amount\":\"1\"", "\"amount\":\"9\"");
    let j: serde_json::Value = serde_json::from_str(json).unwrap();
    let ctx = j["context"].as_str().unwrap().as_bytes();
    assert_eq!(crate::proof::json_str(ctx, b"contextMessage"), Some(&b"999999"[..]));
    assert_eq!(crate::proof::json_param(ctx, b"payee"), Some(&b"sb-3r5va54676617@business.example.com"[..]));
    assert_eq!(crate::proof::json_param(ctx, b"paymentId"), Some(&b"38P50749DH370642R"[..]));
    let at = crate::proof::json_param(ctx, b"paidAt").unwrap();
    assert_eq!(crate::proof::parse_iso8601(at), Some(1_797_747_914));
}



// ---- Trustless Work escrow stand-in: the fields and calls Titian uses ----
#[contract]
struct MockEscrow;
#[contractimpl]
impl MockEscrow {
    pub fn __constructor(env: Env, e: crate::tw::TwEscrow) {
        env.storage().instance().set(&0u32, &e);
    }
    pub fn get_escrow(env: Env) -> crate::tw::TwEscrow {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn resolve_dispute(env: Env, dispute_resolver: Address, trustless_work_address: Address, distributions: Map<Address, i128>) {
        dispute_resolver.require_auth();
        let _ = trustless_work_address;
        let mut e = Self::get_escrow(env.clone());
        assert!(e.flags.disputed && !e.flags.resolved && e.roles.dispute_resolver == dispute_resolver);
        e.flags.resolved = true;
        env.storage().instance().set(&0u32, &e);
        let usdc = token::Client::new(&env, &e.trustline.address);
        for (to, amount) in distributions.iter() {
            usdc.transfer(&env.current_contract_address(), &to, &amount);
        }
    }
}

fn tw_escrow(t: &T, engagement: &str, receiver: &Address, disputed: bool) -> Address {
    let s = |v: &str| soroban_sdk::String::from_str(&t.env, v);
    let other = Address::generate(&t.env);
    let roles = crate::tw::TwRoles { approver: other.clone(), dispute_resolver: t.ramp.address.clone(), platform: other.clone(), receiver: receiver.clone(), release_signer: other.clone(), service_provider: other };
    let e = crate::tw::TwEscrow {
        amount: 50 * USDC_UNIT,
        description: s("Pay 500.00 EUR to seller-wise-42 by bank transfer, then prove it on Titian"),
        engagement_id: s(engagement),
        flags: crate::tw::TwFlags { disputed, released: false, resolved: false },
        milestones: Vec::new(&t.env),
        platform_fee: 25,
        receiver_memo: 0,
        roles,
        title: s("Titian"),
        trustline: crate::tw::TwTrustline { address: t.usdc.address.clone() },
    };
    let a = t.env.register(MockEscrow, (e,));
    StellarAssetClient::new(&t.env, &t.usdc.address).mint(&a, &(50 * USDC_UNIT));
    a
}

#[test]
fn the_contract_resolves_escrow_disputes_by_rule() {
    let t = setup();
    t.ramp.set_tw_platform(&Address::generate(&t.env));
    let buyer = Address::generate(&t.env);
    let eid = format!("titian:{}", strkey(&t.seller));
    let code = |r: Result<Result<(), _>, Result<soroban_sdk::Error, _>>| r.unwrap_err().unwrap().get_code();
    let reg = |seller: &Address, e: &Address| t.ramp.register_escrow(seller, e, &symbol_short!("wise"), &payee_hash(&t.env, "seller-wise-42"), &symbol_short!("EUR"), &50_000);

    // unpaid: nothing moves before the refund time, then everything goes back to the seller
    let unpaid = tw_escrow(&t, &eid, &buyer, true);
    reg(&t.seller, &unpaid);
    assert_eq!(code(t.ramp.try_resolve_escrow(&t.seller, &unpaid)), Error::IntentNotExpired as u32);

    // paid: the buyer's proof sends it to the buyer at once
    let paid = tw_escrow(&t, &eid, &buyer, true);
    reg(&t.seller, &paid);
    let now = t.env.ledger().timestamp();
    let msg = format!("{}:{}", strkey(&paid), strkey(&t.seller));
    let c = context(0, "500.00", "seller-wise-42", "EUR", "21", now * 1000).replace(r#""contextMessage":"0""#, &format!(r#""contextMessage":"{msg}""#));
    t.ramp.prove_escrow(&t.seller, &paid, &sign(&t.env, &t.sk, &c, now as u32));
    t.ramp.resolve_escrow(&t.seller, &paid);
    assert_eq!(t.usdc.balance(&buyer), 50 * USDC_UNIT);
    // once resolved it cannot be resolved again
    assert_eq!(code(t.ramp.try_resolve_escrow(&t.seller, &paid)), Error::NotDisputed as u32);

    // a stranger's look-alike terms on the seller's escrow cannot collect the refund
    let stranger = Address::generate(&t.env);
    reg(&stranger, &unpaid);
    // an escrow that is not disputed is left alone
    let calm = tw_escrow(&t, &eid, &buyer, false);
    reg(&t.seller, &calm);
    t.env.ledger().set_timestamp(now + 86_400);
    assert_eq!(code(t.ramp.try_resolve_escrow(&stranger, &unpaid)), Error::NotParty as u32);
    assert_eq!(code(t.ramp.try_resolve_escrow(&t.seller, &calm)), Error::NotDisputed as u32);
    let before = t.usdc.balance(&t.seller);
    t.ramp.resolve_escrow(&t.seller, &unpaid);
    assert_eq!(t.usdc.balance(&t.seller), before + 50 * USDC_UNIT);
}

#[test]
fn optimistic_claims_settle_unless_the_seller_objects() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let code = |r: Result<Result<(), _>, Result<soroban_sdk::Error, _>>| r.unwrap_err().unwrap().get_code();
    // only on offers that opted in, with a window long enough to answer
    assert_eq!(code(t.ramp.try_claim_paid(&t.buyer, &i)), Error::NotOptimistic as u32);
    assert_eq!(code(t.ramp.try_set_optimistic(&o, &60)), Error::BadAmount as u32);
    t.ramp.set_optimistic(&o, &7_200);
    let stranger = Address::generate(&t.env);
    assert_eq!(code(t.ramp.try_claim_paid(&stranger, &i)), Error::NotParty as u32);
    t.ramp.claim_paid(&t.buyer, &i);
    assert_eq!(code(t.ramp.try_claim_paid(&t.buyer, &i)), Error::Claimed as u32);
    // after expiry nobody can cancel a claimed order away from the buyer
    let start = t.env.ledger().timestamp();
    t.env.ledger().set_timestamp(start + 3_601);
    assert_eq!(code(t.ramp.try_cancel_intent(&i)), Error::Claimed as u32);
    assert_eq!(code(t.ramp.try_finalize(&i)), Error::IntentNotExpired as u32);
    t.env.ledger().set_timestamp(start + 7_200);
    t.ramp.finalize(&i);
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));

    // a claim made a minute before expiry: the seller still has the whole window to object
    let late = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    let made = t.env.ledger().timestamp();
    t.env.ledger().set_timestamp(made + 3_540);
    t.ramp.claim_paid(&t.buyer, &late);
    t.env.ledger().set_timestamp(made + 7_000);
    t.ramp.dispute(&t.seller, &late);
    assert_eq!(code(t.ramp.try_finalize(&late)), Error::Disputed as u32);
    vote(&t, &t.admin, late, false);
    reveal(&t, late);

    // the seller objects in time: the panel decides, finalize cannot
    let i2 = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.claim_paid(&t.buyer, &i2);
    t.ramp.dispute(&t.seller, &i2);
    t.env.ledger().set_timestamp(start + 20_000);
    assert_eq!(code(t.ramp.try_finalize(&i2)), Error::Disputed as u32);
}

#[test]
fn insurance_tops_up_a_missing_bond_by_rule() {
    let t = setup();
    let (a1, a2, a3) = (Address::generate(&t.env), Address::generate(&t.env), Address::generate(&t.env));
    // no seller bond at all: the 10% owed to a wronged buyer has to come from somewhere
    t.ramp.set_policy(&25, &t.admin, &vec![&t.env, a1.clone(), a2.clone(), a3.clone()], &2, &0, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    let o = offer(&t);
    assert_eq!(t.ramp.offer(&o).bond, 0);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.seller_release(&i);
    let pool = t.ramp.insurance();
    assert!(pool > 0);
    let before = t.usdc.balance(&t.buyer);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    vote(&t, &a1, i, true);
    vote(&t, &a2, i, true);
    reveal(&t, i);
    // the pool pays by rule, up to the 10% owed and up to what this seller's sales paid in;
    // nobody decides it, and no admin can
    assert_eq!(t.usdc.balance(&t.buyer) - before, net(10 * USDC_UNIT) + pool);
    // what is left is this order's own share of the fee
    assert_eq!(t.ramp.insurance(), (10 * USDC_UNIT - net(10 * USDC_UNIT)) / 5);
}

fn code<T, E>(r: Result<T, Result<soroban_sdk::Error, E>>) -> u32 {
    match r { Err(Ok(e)) => e.get_code(), _ => panic!("expected a contract error") }
}

/// 100 USDC order with a three-arbiter first panel and three fresh arbiters for an appeal.
fn large_dispute(t: &T) -> (u64, u64, [Address; 6]) {
    let a: [Address; 6] = core::array::from_fn(|_| Address::generate(&t.env));
    t.ramp.set_policy(&25, &t.admin, &Vec::from_slice(&t.env, &a), &2, &500, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(100 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    (o, i, a)
}

#[test]
fn large_orders_can_appeal_to_a_fresh_panel() {
    let t = setup();
    let (o, i, a) = large_dispute(&t);
    assert_eq!(t.ramp.panel(&i), Vec::from_slice(&t.env, &a[..3]));
    vote(&t, &a[0], i, false);
    vote(&t, &a[1], i, false);
    reveal(&t, i);
    // a ruling on a large order waits: nothing moved, no more votes, no timeout refund
    assert_eq!(t.ramp.offer(&o).locked, 100 * USDC_UNIT);
    assert!(!t.ramp.ruling(&i).unwrap().to_buyer);
    assert_eq!(code(t.ramp.try_commit_vote(&a[2], &i, &BytesN::from_array(&t.env, &[0; 32]))), Error::Ruled as u32);
    assert_eq!(code(t.ramp.try_execute_ruling(&i)), Error::Ruled as u32);
    // only the losing side appeals, once, posting 5%
    assert_eq!(code(t.ramp.try_appeal(&t.seller, &i)), Error::NotParty as u32);
    StellarAssetClient::new(&t.env, &t.usdc.address).mint(&t.buyer, &(5 * USDC_UNIT));
    t.ramp.appeal(&t.buyer, &i);
    assert_eq!(t.usdc.balance(&t.buyer), 0);
    assert_eq!(code(t.ramp.try_appeal(&t.buyer, &i)), Error::AppealClosed as u32);
    // a new panel, as large, with nobody from the first one; the seller cannot dodge the
    // ruling by releasing by hand
    assert_eq!(t.ramp.panel(&i), Vec::from_slice(&t.env, &a[3..]));
    assert_eq!(code(t.ramp.try_seller_release(&i)), Error::Ruled as u32);
    assert_eq!(code(t.ramp.try_commit_vote(&a[0], &i, &BytesN::from_array(&t.env, &[0; 32]))), Error::NotArbiter as u32);
    vote(&t, &a[3], i, true);
    vote(&t, &a[4], i, true);
    reveal(&t, i);
    // overturned and final: the buyer gets the USDC, 10% from the bond, and the appeal bond back
    assert_eq!(t.usdc.balance(&t.buyer), net(100 * USDC_UNIT) + 5 * USDC_UNIT + 5 * USDC_UNIT);
    assert_eq!(t.ramp.offer(&o).bond, 0);
    assert!(t.ramp.ruling(&i).is_none());
}

#[test]
fn colluding_pairs_cannot_drain_the_insurance_pool() {
    let t = setup();
    let (a1, a2, a3) = (Address::generate(&t.env), Address::generate(&t.env), Address::generate(&t.env));
    t.ramp.set_policy(&25, &t.admin, &vec![&t.env, a1.clone(), a2.clone(), a3.clone()], &2, &0, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    // an honest seller's sales fill the pool
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.seller_release(&i);
    let pool = t.ramp.insurance();
    // a fresh seller with no sales loses a dispute to their own sock puppet: nothing from the pool
    let sock = Address::generate(&t.env);
    StellarAssetClient::new(&t.env, &t.usdc.address).mint(&sock, &(100 * USDC_UNIT));
    let sealed = Bytes::from_slice(&t.env, b"x");
    let o2 = t.ramp.create_offer(&sock, &(100 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &payee_hash(&t.env, "sock"), &sealed, &open_terms());
    let puppet = Address::generate(&t.env);
    let i2 = t.ramp.signal_intent(&puppet, &puppet, &o2, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&puppet, &i2);
    vote(&t, &a1, i2, true);
    vote(&t, &a2, i2, true);
    reveal(&t, i2);
    assert_eq!(t.usdc.balance(&puppet), net(10 * USDC_UNIT));
    // the honest seller's insurance is untouched (plus this order's own fee share)
    assert_eq!(t.ramp.insurance(), pool + (10 * USDC_UNIT - net(10 * USDC_UNIT)) / 5);
}

#[test]
fn an_unappealed_ruling_executes_after_the_window() {
    let t = setup();
    let (o, i, a) = large_dispute(&t);
    vote(&t, &a[0], i, true);
    vote(&t, &a[2], i, true);
    reveal(&t, i);
    let now = t.env.ledger().timestamp();
    t.env.ledger().set_timestamp(now + 86_401);
    assert_eq!(code(t.ramp.try_appeal(&t.seller, &i)), Error::AppealClosed as u32);
    // even long past the dispute window, a ruled order is not refunded by timeout
    t.env.ledger().set_timestamp(now + 8 * 86_400);
    assert_eq!(code(t.ramp.try_cancel_intent(&i)), Error::Ruled as u32);
    t.ramp.execute_ruling(&i);
    assert_eq!(t.usdc.balance(&t.buyer), net(100 * USDC_UNIT) + 5 * USDC_UNIT);
    assert_eq!(t.ramp.offer(&o).locked, 0);
}

#[test]
fn an_overturned_first_panel_is_the_one_slashed() {
    let t = setup();
    let sac = StellarAssetClient::new(&t.env, &t.usdc.address);
    let jurors: std::vec::Vec<Address> = (0..6).map(|_| Address::generate(&t.env)).collect();
    for j in &jurors {
        sac.mint(j, &(10 * USDC_UNIT));
        t.ramp.join_panel(j, &(10 * USDC_UNIT));
    }
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 3_601);
    let (_, i, _) = large_dispute(&t);
    let first = t.ramp.panel(&i);
    // two jurors of the first panel rule the buyer out
    vote(&t, &first.get(0).unwrap(), i, false);
    vote(&t, &first.get(1).unwrap(), i, false);
    reveal(&t, i);
    sac.mint(&t.buyer, &(5 * USDC_UNIT));
    t.ramp.appeal(&t.buyer, &i);
    let second = t.ramp.panel(&i);
    assert_eq!(second.len(), 3);
    assert!(second.iter().all(|j| !first.contains(&j)));
    // the first panel's jurors cannot take their stake and run before the appeal ends
    assert_eq!(code(t.ramp.try_leave_panel(&first.get(0).unwrap())), Error::JurorBusy as u32);
    vote(&t, &second.get(0).unwrap(), i, true);
    vote(&t, &second.get(1).unwrap(), i, true);
    reveal(&t, i);
    // judged against the final outcome: the two who ruled wrongly lose 10%, paid to the two
    // who got it right
    for k in 0..2 {
        assert_eq!(t.ramp.juror(&first.get(k).unwrap()).unwrap().stake, 9 * USDC_UNIT);
        assert_eq!(t.ramp.juror(&second.get(k).unwrap()).unwrap().stake, 11 * USDC_UNIT);
    }
    t.ramp.leave_panel(&first.get(0).unwrap());
}

#[test]
fn votes_stay_sealed_until_the_panel_has_committed() {
    let t = setup();
    let (a1, a2, a3) = (Address::generate(&t.env), Address::generate(&t.env), Address::generate(&t.env));
    t.ramp.set_policy(&25, &t.admin, &vec![&t.env, a1.clone(), a2.clone(), a3.clone()], &2, &500, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    let salt = |n: u8| BytesN::from_array(&t.env, &[n; 32]);
    let c1 = t.ramp.vote_commitment(&a1, &i, &true, &salt(1));
    t.ramp.commit_vote(&a1, &i, &c1);
    // nobody reveals while a juror can still commit after seeing it
    assert_eq!(code(t.ramp.try_reveal_vote(&a1, &i, &true, &salt(1))), Error::RevealNotOpen as u32);
    // copying a1's commitment does not let a2 reveal a1's vote: the commitment names its juror
    t.ramp.commit_vote(&a2, &i, &c1);
    let c3 = t.ramp.vote_commitment(&a3, &i, &false, &salt(3));
    t.ramp.commit_vote(&a3, &i, &c3);
    assert_eq!(code(t.ramp.try_reveal_vote(&a2, &i, &true, &salt(1))), Error::BadReveal as u32);
    // a wrong salt or a different vote than the one committed is refused
    assert_eq!(code(t.ramp.try_reveal_vote(&a3, &i, &true, &salt(3))), Error::BadReveal as u32);
    assert_eq!(code(t.ramp.try_reveal_vote(&a1, &i, &true, &salt(9))), Error::BadReveal as u32);
    t.ramp.reveal_vote(&a1, &i, &true, &salt(1));
    assert_eq!(code(t.ramp.try_reveal_vote(&a1, &i, &true, &salt(1))), Error::AlreadyVoted as u32);
    t.ramp.reveal_vote(&a3, &i, &false, &salt(3));
    assert_eq!(t.usdc.balance(&t.buyer), 0, "split 1-1: no ruling yet");
}

#[test]
fn a_juror_who_never_commits_cannot_hold_the_panel_up() {
    let t = setup();
    let (a1, a2, a3) = (Address::generate(&t.env), Address::generate(&t.env), Address::generate(&t.env));
    t.ramp.set_policy(&25, &t.admin, &vec![&t.env, a1.clone(), a2.clone(), a3.clone()], &2, &500, &(100 * USDC_UNIT), &(1_000 * USDC_UNIT));
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.dispute(&t.buyer, &i);
    let salt = BytesN::from_array(&t.env, &[5; 32]);
    for a in [&a1, &a2] {
        let c = t.ramp.vote_commitment(a, &i, &true, &salt);
        t.ramp.commit_vote(a, &i, &c);
    }
    assert_eq!(code(t.ramp.try_reveal_vote(&a1, &i, &true, &salt)), Error::RevealNotOpen as u32);
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + COMMIT_WINDOW);
    // the window has passed: reveals open, and a late commitment is refused
    let fee = t.ramp.intent(&i).fee;
    let late = t.ramp.vote_commitment(&a3, &i, &false, &salt);
    assert_eq!(code(t.ramp.try_commit_vote(&a3, &i, &late)), Error::RevealOpen as u32);
    t.ramp.reveal_vote(&a1, &i, &true, &salt);
    t.ramp.reveal_vote(&a2, &i, &true, &salt);
    // the order, less the fee, plus 10% of it from the seller's bond
    assert_eq!(t.usdc.balance(&t.buyer), 10 * USDC_UNIT - fee + USDC_UNIT);
}

#[test]
fn a_buyer_deposit_is_returned_on_payment_and_forfeited_on_expiry() {
    let t = setup();
    let o = offer(&t);
    StellarAssetClient::new(&t.env, &t.usdc.address).mint(&t.buyer, &(2 * USDC_UNIT));
    assert_eq!(code(t.ramp.try_set_buyer_deposit(&o, &1_001)), Error::BadAmount as u32);
    t.ramp.set_buyer_deposit(&o, &500); // 5% of each order
    let seller_before = t.usdc.balance(&t.seller);

    // paid and proven: the deposit comes back with the USDC
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    assert_eq!(t.ramp.deposit(&i), Some(Deposit { by: t.buyer.clone(), amount: USDC_UNIT / 2 }));
    assert_eq!(t.usdc.balance(&t.buyer), 2 * USDC_UNIT - USDC_UNIT / 2);
    let now = t.env.ledger().timestamp();
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "777", now * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, now as u32));
    assert_eq!(t.usdc.balance(&t.buyer), 2 * USDC_UNIT + net(10 * USDC_UNIT));
    assert_eq!(t.ramp.deposit(&i), None);

    // reserved and left to expire: the seller keeps the deposit for the hour it was locked
    let j = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.env.ledger().set_timestamp(t.ramp.intent(&j).expires + 1);
    t.ramp.cancel_intent(&j);
    assert_eq!(t.usdc.balance(&t.seller), seller_before + USDC_UNIT / 2);
    assert_eq!(t.usdc.balance(&t.buyer), 2 * USDC_UNIT - USDC_UNIT / 2 + net(10 * USDC_UNIT));

    // a buyer with nothing to deposit cannot lock the offer at all
    let stranger = Address::generate(&t.env);
    assert!(t.ramp.try_signal_intent(&stranger, &stranger, &o, &(10 * USDC_UNIT), &None, &None).is_err());
}

#[test]
fn the_two_sides_can_settle_a_dispute_without_the_panel() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    // only a disputed order is mediated, and only by its two owners
    assert_eq!(code(t.ramp.try_propose_split(&t.seller, &i, &4_000)), Error::NotDisputed as u32);
    t.ramp.dispute(&t.buyer, &i);
    let stranger = Address::generate(&t.env);
    assert_eq!(code(t.ramp.try_propose_split(&stranger, &i, &4_000)), Error::NotParty as u32);
    assert_eq!(code(t.ramp.try_propose_split(&t.seller, &i, &10_001)), Error::BadAmount as u32);
    assert_eq!(code(t.ramp.try_accept_split(&t.buyer, &i)), Error::NoSplit as u32);
    t.ramp.propose_split(&t.seller, &i, &4_000);
    // the proposer cannot accept its own split
    assert_eq!(code(t.ramp.try_accept_split(&t.seller, &i)), Error::NoSplit as u32);
    let bond = t.ramp.offer(&o).bond;
    t.ramp.accept_split(&t.buyer, &i);
    // 40% to the buyer, 60% back to the offer; no fee, no slash, no lost dispute on record
    assert_eq!(t.usdc.balance(&t.buyer), 4 * USDC_UNIT);
    let of = t.ramp.offer(&o);
    assert_eq!((of.available, of.locked, of.bond), (96 * USDC_UNIT, 0, bond));
    assert_eq!(t.ramp.reputation(&t.seller).lost, 0);
    assert!(t.ramp.try_intent(&i).is_err(), "the order is closed");
}

#[test]
fn risky_rails_get_a_smaller_share_of_the_buyer_limit() {
    let t = setup();
    let o = offer(&t);
    // a new buyer may reserve its whole 100 USDC limit on a safe rail; offer holds 100
    assert_eq!(code(t.ramp.try_set_rail_risk(&symbol_short!("wise"), &50)), Error::BadAmount as u32);
    t.ramp.set_rail_risk(&symbol_short!("wise"), &2_500); // a quarter of the limit on this rail
    assert_eq!(code(t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &(26 * USDC_UNIT), &None, &None)), Error::OverLimit as u32);
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(25 * USDC_UNIT), &None, &None);
}

// ---- post-settlement hooks ----

/// A savings vault a buyer can send their USDC into on settlement.
#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn __constructor(env: Env, ramp: Address, usdc: Address) {
        env.storage().instance().set(&symbol_short!("ramp"), &ramp);
        env.storage().instance().set(&symbol_short!("usdc"), &usdc);
    }
    pub fn on_settle(env: Env, _intent_id: u64, recipient: Address, amount: i128) {
        let ramp: Address = env.storage().instance().get(&symbol_short!("ramp")).unwrap();
        let usdc: Address = env.storage().instance().get(&symbol_short!("usdc")).unwrap();
        let me = env.current_contract_address();
        token::Client::new(&env, &usdc).transfer_from(&me, &ramp, &me, &amount);
        let b: i128 = env.storage().instance().get(&recipient).unwrap_or(0);
        env.storage().instance().set(&recipient, &(b + amount));
    }
    pub fn saved(env: Env, who: Address) -> i128 {
        env.storage().instance().get(&who).unwrap_or(0)
    }
}

#[contract]
pub struct BrokenHook;

#[contractimpl]
impl BrokenHook {
    pub fn on_settle(_env: Env, _intent_id: u64, _recipient: Address, _amount: i128) {
        panic!("this hook is broken");
    }
}

#[test]
fn a_buyer_can_route_the_usdc_into_a_contract_and_a_broken_hook_still_pays_them() {
    let t = setup();
    let o = offer(&t);
    let vault = t.env.register(Vault, (t.ramp.address.clone(), t.usdc.address.clone()));
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.set_hook(&i, &vault);
    let now = t.env.ledger().timestamp();
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &context(i, "9.30", "seller-wise-42", "EUR", "777", now * 1000), now as u32));
    assert_eq!(t.usdc.balance(&t.buyer), 0, "the USDC went into the vault");
    assert_eq!(VaultClient::new(&t.env, &vault).saved(&t.buyer), net(10 * USDC_UNIT));
    assert_eq!(t.usdc.allowance(&t.ramp.address, &vault), 0, "no allowance is left behind");

    let broken = t.env.register(BrokenHook, ());
    let j = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None, &None);
    t.ramp.set_hook(&j, &broken);
    let ctx = context(j, "9.30", "seller-wise-42", "EUR", "778", now * 1000);
    t.ramp.fulfill(&j, &sign(&t.env, &t.sk, &ctx, now as u32));
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT), "a failing hook falls back to paying the buyer");
}
