extern crate std;
use std::format;
use std::string::String;

use crate::oracle::{Asset, PriceData};
use crate::*;
use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{contract, contractimpl, symbol_short, token::StellarAssetClient, vec};

// ---- mock Reflector forex feed: 1 EUR = 1.08 USD, 14 decimals ----
#[contract]
struct MockOracle;
#[contractimpl]
impl MockOracle {
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(s) if s == symbol_short!("EUR") => Some(PriceData { price: 108_000_000_000_000, timestamp: env.ledger().timestamp() }),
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
    let id = keccak(format!("{PROVIDER}\n{PARAMS}\n{ctx}").as_bytes());
    let msg = format!("0x{}\n{}\n{}\n{}", hex(&id), OWNER.to_lowercase(), ts, 1);
    let digest = keccak(format!("\x19Ethereum Signed Message:\n{}{}", msg.len(), msg).as_bytes());
    let (sig, rec) = sk.sign_prehash_recoverable(&digest).unwrap();
    let mut s = [0u8; 65];
    s[..64].copy_from_slice(&sig.to_bytes());
    s[64] = 27 + rec.to_byte();
    Proof {
        provider: Bytes::from_slice(env, PROVIDER.as_bytes()),
        parameters: Bytes::from_slice(env, PARAMS.as_bytes()),
        context: Bytes::from_slice(env, ctx.as_bytes()),
        owner: Bytes::from_slice(env, OWNER.as_bytes()),
        timestamp_s: ts,
        epoch: 1,
        signature: BytesN::from_array(env, &s),
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

struct T {
    env: Env,
    ramp: RampClient<'static>,
    usdc: token::Client<'static>,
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
    let id = env.register(Ramp, (admin, sac.address(), oracle, 300u32, 3600u64));
    let ramp = RampClient::new(&env, &id);
    ramp.set_provider(
        &symbol_short!("wise"),
        &ProviderSpec {
            provider_hash: Bytes::from_slice(&env, PHASH.as_bytes()),
            attestors: vec![&env, BytesN::from_array(&env, &eth_addr(&sk))],
            amount_key: Bytes::from_slice(&env, b"targetAmount"),
            recipient_key: Bytes::from_slice(&env, b"targetRecipientId"),
            payment_id_key: Bytes::from_slice(&env, b"paymentId"),
            currency_key: Bytes::from_slice(&env, b"targetCurrency"),
            time_key: Bytes::from_slice(&env, b"timestamp"),
            fiat_decimals: 2,
        },
    );
    let usdc = token::Client::new(&env, &sac.address());
    T { env, ramp, usdc, seller, buyer, sk }
}

// fair EUR per USDC = 1/1.08 = 0.9259259; seller asks 0.93 (inside the 3% band)
const PRICE: i128 = 9_300_000;

fn offer(t: &T) -> u64 {
    t.ramp.create_offer(&t.seller, &(100 * USDC_UNIT), &symbol_short!("EUR"), &PRICE, &symbol_short!("wise"), &Bytes::from_slice(&t.env, b"seller-wise-42"))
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
    assert_eq!(t.usdc.balance(&t.buyer), 10 * USDC_UNIT);
    let of = t.ramp.offer(&o);
    assert_eq!((of.available, of.locked), (90 * USDC_UNIT, 0));
    assert_eq!(t.ramp.reputation(&t.seller).fills, 1);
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
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("EUR"), &10_000_000, &symbol_short!("wise"), &Bytes::new(&t.env));
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::PriceOutOfBand as u32); // 1.00 vs fair 0.926 = 8% off
    let r = t.ramp.try_create_offer(&t.seller, &USDC_UNIT, &symbol_short!("IDR"), &PRICE, &symbol_short!("wise"), &Bytes::new(&t.env));
    assert_eq!(r.unwrap_err().unwrap().get_code(), Error::NoOraclePrice as u32);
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
        signature: BytesN::from_array(&env, &sig),
    };
    let mut att = [0u8; 20];
    for i in 0..20 {
        att[i] = u8::from_str_radix(&"244897572368eadf65bfbc5aec98d8e5443a9072"[i * 2..i * 2 + 2], 16).unwrap();
    }
    let a = Address::generate(&env);
    let id = env.register(Ramp, (a.clone(), a.clone(), a, 300u32, 3600u64));
    let att = vec![&env, BytesN::from_array(&env, &att)];
    env.as_contract(&id, || crate::verify_claim(&env, &p, &att));
    // one changed byte in the context must break it
    p.context = Bytes::from_slice(&env, j["context"].as_str().unwrap().replace("mushaheedsyed", "mushaheedsyeD").as_bytes());
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| env.as_contract(&id, || crate::verify_claim(&env, &p, &att))));
    assert!(r.is_err());
}
