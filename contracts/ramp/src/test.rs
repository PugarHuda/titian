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
            _ => None,
        }
    }
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        match asset {
            Asset::Other(s) if s == symbol_short!("EUR") => {
                let mut v = Vec::new(&env);
                for k in 0..records.min(4) {
                    v.push_back(PriceData { price: 108_000_000_000_000, timestamp: k as u64 });
                }
                Some(v)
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

fn offer_on(t: &T, rail: &str) -> u64 {
    let sealed = Bytes::from_slice(&t.env, b"opaque-ciphertext");
    t.ramp.create_offer(&t.seller, &(100 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &Symbol::new(&t.env, rail), &payee_hash(&t.env, "seller-wise-42"), &sealed)
}

#[test]
fn happy_path_releases_usdc() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    assert_eq!(t.ramp.intent(&i).fiat_due, 930); // 10 USDC * 0.93 = 9.30 EUR
    let now = t.env.ledger().timestamp();
    let ctx = context(i, "9.30", "seller-wise-42", "EUR", "777", now * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, now as u32));
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));
    assert_eq!(t.usdc.balance(&t.admin), 10 * USDC_UNIT - net(10 * USDC_UNIT)); // fee_to = admin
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
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &Some(r.clone()));
    assert_eq!(t.ramp.sep24_status(&t.buyer, &r).unwrap().state, RefState::Pending);
    let other = Address::generate(&t.env);
    let dup = t.ramp.try_signal_intent(&t.buyer, &other, &o, &USDC_UNIT, &Some(r.clone()));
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
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    let ms = t.env.ledger().timestamp() * 1000;
    assert_eq!(fulfill_err(&t, i, &context(i, "9.29", "seller-wise-42", "EUR", "1", ms)), Error::AmountTooLow as u32);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "someone-else", "EUR", "1", ms)), Error::WrongRecipient as u32);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "seller-wise-42", "GBP", "1", ms)), Error::WrongCurrency as u32);
    assert_eq!(fulfill_err(&t, i, &context(i + 1, "9.30", "seller-wise-42", "EUR", "1", ms)), Error::WrongIntent as u32);
    assert_eq!(fulfill_err(&t, i, &context(i, "9.30", "seller-wise-42", "EUR", "1", ms - 3_600_000)), Error::PaymentBeforeIntent as u32);
}

#[test]
fn rejects_tampered_or_foreign_signature() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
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
    let i1 = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    t.ramp.fulfill(&i1, &sign(&t.env, &t.sk, &context(i1, "9.30", "seller-wise-42", "EUR", "555", now * 1000), now as u32));
    // the recipient's slot frees up once the first intent settles
    let i2 = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    assert_eq!(fulfill_err(&t, i2, &context(i2, "9.30", "seller-wise-42", "EUR", "555", now * 1000)), Error::PaymentAlreadyUsed as u32);
}

#[test]
fn one_open_intent_per_recipient() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None);
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::RecipientBusy as u32);
    assert_eq!(t.ramp.open_intent(&t.buyer, &t.buyer), Some(i));
    // a stranger's intent naming the same recipient does not block the recipient's own caller
    let stranger = Address::generate(&t.env);
    let victim = Address::generate(&t.env);
    t.ramp.signal_intent(&stranger, &victim, &o, &USDC_UNIT, &None);
    t.ramp.signal_intent(&t.buyer, &victim, &o, &USDC_UNIT, &None);
    t.ramp.cancel_intent(&i);
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None);
}

#[test]
fn sep24_refs_are_namespaced_by_caller() {
    let t = setup();
    let o = offer(&t);
    let r = BytesN::from_array(&t.env, &[7u8; 32]);
    let attacker = Address::generate(&t.env);
    t.ramp.signal_intent(&attacker, &attacker, &o, &USDC_UNIT, &Some(r.clone()));
    // the anchor's own ref is unaffected by someone else using the same bytes first
    assert!(t.ramp.sep24_status(&t.buyer, &r).is_none());
    t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &Some(r.clone()));
    assert_eq!(t.ramp.sep24_status(&t.buyer, &r).unwrap().state, RefState::Pending);
}

#[test]
fn price_band_enforced() {
    let t = setup();
    let h = payee_hash(&t.env, "x");
    let b = Bytes::new(&t.env);
    let w = symbol_short!("wise");
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("EUR"), &10_000_000, &w, &h, &b);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::PriceOutOfBand as u32); // 1.00 vs fair 0.926 = 8% off
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("IDR"), &PRICE, &w, &h, &b);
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
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(40 * USDC_UNIT), &None);
    assert_eq!(t.ramp.try_withdraw(&o, &(80 * USDC_UNIT)).unwrap_err().unwrap().get_code(), Error::BadAmount as u32);
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 3601);
    let now = t.env.ledger().timestamp();
    assert_eq!(fulfill_err(&t, i, &context(i, "37.20", "seller-wise-42", "EUR", "1", now * 1000)), Error::IntentExpired as u32);
    t.ramp.cancel_intent(&i);
    t.ramp.withdraw(&o, &(100 * USDC_UNIT));
    assert_eq!(t.usdc.balance(&t.seller), 1_000 * USDC_UNIT);
}

/// A real production Reclaim proof (from reclaim-js-sdk's test suite), signed by live
/// attestor 0x2448…9072. Proves our on-chain digest matches what attestors actually sign.
#[test]
fn verifies_real_reclaim_attestor_signature() {
    let env = Env::default();
    let j: serde_json::Value = serde_json::from_str(include_str!("real_reclaim_proof.json")).unwrap();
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
    p.context = Bytes::from_slice(&env, j["context"].as_str().unwrap().replace("mushaheedsyed", "mushaheedsyeD").as_bytes());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| env.as_contract(&id, || crate::verify_claim(&env, &p, &att, 1))));
    assert!(r.is_err());
}

#[test]
fn admin_cannot_swap_attestors_under_an_offer() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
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
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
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
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    t.ramp.seller_release(&i);
    assert_eq!(t.usdc.balance(&t.buyer), net(10 * USDC_UNIT));
    assert_eq!(t.ramp.offer(&o).locked, 0);
}

#[test]
fn disputes_freeze_until_the_arbiter_decides() {
    let t = setup();
    let o = offer(&t);
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    let stranger = Address::generate(&t.env);
    assert_eq!(t.ramp.try_dispute(&stranger, &i).unwrap_err().unwrap().get_code(), Error::NotParty as u32);
    assert_eq!(t.ramp.try_resolve(&i, &true).unwrap_err().unwrap().get_code(), Error::NotDisputed as u32);
    t.ramp.dispute(&t.buyer, &i);
    // past expiry nobody can quietly cancel it
    t.env.ledger().set_timestamp(t.env.ledger().timestamp() + 7200);
    assert_eq!(t.ramp.try_cancel_intent(&i).unwrap_err().unwrap().get_code(), Error::Disputed as u32);
    t.ramp.resolve(&i, &false);
    let of = t.ramp.offer(&o);
    assert_eq!((of.available, of.locked), (100 * USDC_UNIT, 0));

    // an arbiter that never rules: after the window, anyone returns it to the seller
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
    t.ramp.dispute(&t.buyer, &i);
    let exp = t.env.ledger().timestamp() + 3600;
    t.env.ledger().set_timestamp(exp + 7 * 86_400);
    assert!(t.ramp.try_cancel_intent(&i).is_err());
    t.env.ledger().set_timestamp(exp + 7 * 86_400 + 1);
    t.ramp.cancel_intent(&i);
    assert_eq!(t.ramp.offer(&o).available, 100 * USDC_UNIT);

    // a late but valid proof also settles a dispute
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &(10 * USDC_UNIT), &None);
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
    let o = t.ramp.create_offer(&t.seller, &(500 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &payee_hash(&t.env, "seller-wise-42"), &sealed);
    assert_eq!(t.ramp.buyer_limit(&t.buyer), 100 * USDC_UNIT);
    let r = t.ramp.try_signal_intent(&t.buyer, &t.buyer, &o, &(101 * USDC_UNIT), &None);
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::OverLimit as u32);
    // a seller's manual release does not count: no farming limits with a sock-puppet buyer
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None);
    t.ramp.seller_release(&i);
    assert_eq!(t.ramp.buyer_limit(&t.buyer), 100 * USDC_UNIT);
    // a proven purchase does
    let i = t.ramp.signal_intent(&t.buyer, &t.buyer, &o, &USDC_UNIT, &None);
    let created = t.env.ledger().timestamp();
    let ctx = context(i, "0.93", "seller-wise-42", "EUR", "7", created * 1000);
    t.ramp.fulfill(&i, &sign(&t.env, &t.sk, &ctx, created as u32));
    assert_eq!(t.ramp.buyer_limit(&t.buyer), 200 * USDC_UNIT);
    let r = t.ramp.try_set_policy(&101, &t.admin, &t.admin, &USDC_UNIT, &USDC_UNIT);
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
