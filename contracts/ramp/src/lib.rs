//! Titian ramp: peer-to-peer fiat -> USDC escrow on Soroban.
//!
//! A seller locks USDC in an offer and names how they want to be paid (a payment app and
//! their recipient id there). A buyer locks part of the offer with an intent, pays the
//! seller off-chain, then proves that payment with a Reclaim zkTLS claim. The contract checks
//! the attestor signature AND the claim contents (amount, recipient, currency, payment id,
//! intent binding) and releases the USDC. No admin can move escrowed funds.
#![no_std]

mod oracle;
mod proof;
#[cfg(test)]
mod test;

use oracle::{Asset, ReflectorClient};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Bytes, BytesN, Env, Symbol, Vec,
};

/// Fixed-point scale for prices: fiat units per 1 USDC, times 10^7.
pub const PRICE_SCALE: i128 = 10_000_000;
/// USDC on Stellar has 7 decimals.
const USDC_UNIT: i128 = 10_000_000;
const DAY_LEDGERS: u32 = 17_280;
const TTL_BUMP: u32 = 60 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    BadAmount = 2,
    PriceOutOfBand = 3,
    NoOraclePrice = 4,
    UnknownProvider = 5,
    InsufficientLiquidity = 6,
    IntentExpired = 7,
    IntentNotExpired = 8,
    FieldTooLarge = 9,
    ClaimIdentifierMismatch = 10,
    UnknownAttestor = 11,
    WrongProvider = 12,
    WrongIntent = 13,
    WrongRecipient = 14,
    WrongCurrency = 15,
    AmountTooLow = 16,
    PaymentBeforeIntent = 17,
    PaymentAlreadyUsed = 18,
    MissingField = 19,
    RefAlreadyUsed = 20,
    RecipientBusy = 21,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub usdc: Address,
    pub oracle: Address,
    /// Max distance of an offer price from the Reflector rate, in basis points.
    pub band_bps: u32,
    /// Seconds a buyer has to pay and prove before liquidity returns to the seller.
    pub intent_ttl: u64,
}

/// How to read one payment app's Reclaim claim. Keys are names inside
/// `context.extractedParameters`; an empty key skips that check.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProviderSpec {
    /// `providerHash` the claim must carry. Pins the exact zkTLS provider config, so a
    /// look-alike provider pointed at an attacker's server cannot produce valid claims.
    pub provider_hash: Bytes,
    /// Attestor addresses trusted for this rail only. Reclaim's witnesses for real payment
    /// apps; a separate key for the public demo rail, which can never sign for a real rail.
    pub attestors: Vec<BytesN<20>>,
    pub amount_key: Bytes,
    pub recipient_key: Bytes,
    pub payment_id_key: Bytes,
    pub currency_key: Bytes,
    /// Payment time key (unix seconds or millis). Empty = only claim time is checked.
    pub time_key: Bytes,
    pub fiat_decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub seller: Address,
    pub currency: Symbol,
    pub price_e7: i128,
    pub provider: Symbol,
    /// Seller's recipient id exactly as it appears in the claim.
    pub payee: Bytes,
    /// USDC free to be taken.
    pub available: i128,
    /// USDC held by open intents.
    pub locked: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Intent {
    pub offer_id: u64,
    pub caller: Address,
    pub recipient: Address,
    pub amount: i128,
    /// Fiat the buyer must send, in the provider's minor units (e.g. cents).
    pub fiat_due: i128,
    pub created: u64,
    pub expires: u64,
    /// SEP-24 transaction reference (sha256 of the anchor's transaction id), if any.
    pub sep24_ref: Option<BytesN<32>>,
}

/// SEP-24 status kept on-chain, so the anchor server needs no database.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RefState {
    Pending = 1,
    Completed = 2,
    Cancelled = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RefStatus {
    pub intent_id: u64,
    pub state: RefState,
    pub amount: i128,
    pub fiat_due: i128,
    pub updated: u64,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Reputation {
    pub fills: u32,
    pub volume: i128,
}

/// A Reclaim claim as returned by the js-sdk (`proof.claimData` + one signature).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof {
    pub provider: Bytes,
    pub parameters: Bytes,
    /// Canonical JSON context (sorted keys, no spaces), exactly as signed.
    pub context: Bytes,
    /// Claim owner, 0x-hex address string.
    pub owner: Bytes,
    pub timestamp_s: u32,
    pub epoch: u32,
    /// r || s || v (v = 27/28 or 0/1).
    pub signature: BytesN<65>,
}

#[contracttype]
enum Key {
    Config,
    Provider(Symbol),
    Offer(u64),
    Intent(u64),
    NextOffer,
    NextIntent,
    Used(BytesN<32>),
    Rep(Address),
    /// SEP-24 status, namespaced by the intent caller (the anchor) so nobody can claim its refs.
    Ref(Address, BytesN<32>),
    /// Open intent id per (caller, recipient). One at a time limits free liquidity locking;
    /// scoping by caller means a stranger's intents cannot lock a recipient out of the anchor.
    Open(Address, Address),
}

#[contractevent]
pub struct OfferCreated {
    #[topic]
    pub offer_id: u64,
    pub seller: Address,
    pub currency: Symbol,
    pub price_e7: i128,
    pub amount: i128,
}

#[contractevent]
pub struct IntentSignaled {
    #[topic]
    pub intent_id: u64,
    pub offer_id: u64,
    pub recipient: Address,
    pub amount: i128,
    pub fiat_due: i128,
}

#[contractevent]
pub struct IntentFulfilled {
    #[topic]
    pub intent_id: u64,
    pub recipient: Address,
    pub amount: i128,
    pub payment_id: Bytes,
}

#[contractevent]
pub struct IntentCancelled {
    #[topic]
    pub intent_id: u64,
}

#[contract]
pub struct Ramp;

fn cfg(env: &Env) -> Config {
    env.storage().instance().extend_ttl(TTL_BUMP, TTL_BUMP);
    env.storage().instance().get(&Key::Config).unwrap()
}

fn load<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key) -> T {
    env.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(env, Error::NotFound))
}

fn save<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, v: &T) {
    env.storage().persistent().set(key, v);
    env.storage().persistent().extend_ttl(key, TTL_BUMP, TTL_BUMP);
}

fn next_id(env: &Env, key: Key) -> u64 {
    let id: u64 = env.storage().instance().get(&key).unwrap_or(0);
    env.storage().instance().set(&key, &(id + 1));
    id
}

fn set_ref(env: &Env, i: &Intent, intent_id: u64, state: RefState) {
    if let Some(r) = &i.sep24_ref {
        let st = RefStatus { intent_id, state, amount: i.amount, fiat_due: i.fiat_due, updated: env.ledger().timestamp() };
        save(env, &Key::Ref(i.caller.clone(), r.clone()), &st);
    }
}

fn copy<'a>(env: &Env, b: &Bytes, buf: &'a mut [u8; proof::MAX_FIELD]) -> &'a [u8] {
    let n = b.len() as usize;
    if n > proof::MAX_FIELD {
        panic_with_error!(env, Error::FieldTooLarge);
    }
    b.copy_into_slice(&mut buf[..n]);
    &buf[..n]
}

fn field<'a>(env: &Env, ctx: &'a [u8], key: &Bytes) -> &'a [u8] {
    let mut k = [0u8; 64];
    let n = key.len() as usize;
    if n > k.len() {
        panic_with_error!(env, Error::FieldTooLarge);
    }
    key.copy_into_slice(&mut k[..n]);
    proof::json_str(ctx, &k[..n]).unwrap_or_else(|| panic_with_error!(env, Error::MissingField))
}

/// Reflector forex quotes USD per 1 unit of `currency`; we want `currency` per 1 USDC.
fn fair_price_e7(env: &Env, c: &Config, currency: &Symbol) -> i128 {
    let o = ReflectorClient::new(env, &c.oracle);
    let p = o
        .lastprice(&Asset::Other(currency.clone()))
        .unwrap_or_else(|| panic_with_error!(env, Error::NoOraclePrice));
    if p.price <= 0 {
        panic_with_error!(env, Error::NoOraclePrice);
    }
    10i128.pow(o.decimals()) * PRICE_SCALE / p.price
}

fn check_band(env: &Env, c: &Config, currency: &Symbol, price_e7: i128) {
    let fair = fair_price_e7(env, c, currency);
    if (price_e7 - fair).abs() * 10_000 > fair * c.band_bps as i128 {
        panic_with_error!(env, Error::PriceOutOfBand);
    }
}

fn fiat_due(amount: i128, price_e7: i128, decimals: u32) -> i128 {
    // ceil(amount/1e7 * price_e7/1e7 * 10^decimals), rounding in the seller's favour
    let num = amount * price_e7 * 10i128.pow(decimals);
    let den = USDC_UNIT * PRICE_SCALE;
    (num + den - 1) / den
}

/// Verifies the attestor signature over a claim rebuilt from its parts. Returns nothing:
/// once this passes, every byte of `provider`, `parameters` and `context` is attested.
fn verify_claim(env: &Env, p: &Proof, attestors: &Vec<BytesN<20>>) {
    let mut pre = Bytes::new(env);
    pre.append(&p.provider);
    pre.push_back(b'\n');
    pre.append(&p.parameters);
    pre.push_back(b'\n');
    pre.append(&p.context);
    let identifier = env.crypto().keccak256(&pre).to_array();

    let mut owner = [0u8; proof::MAX_FIELD];
    let owner = copy(env, &p.owner, &mut owner);
    let mut payload = [0u8; 512];
    let n = proof::eip191_payload(&identifier, owner, p.timestamp_s, p.epoch, &mut payload)
        .unwrap_or_else(|| panic_with_error!(env, Error::FieldTooLarge));
    let digest = env
        .crypto()
        .keccak256(&Bytes::from_slice(env, &payload[..n]));

    let sig = p.signature.to_array();
    let mut rs = [0u8; 64];
    rs.copy_from_slice(&sig[..64]);
    let v = sig[64] as u32;
    let rec_id = if v >= 27 { v - 27 } else { v };
    let pk = env
        .crypto()
        .secp256k1_recover(&digest, &BytesN::from_array(env, &rs), rec_id)
        .to_array();
    // Ethereum address = last 20 bytes of keccak256(uncompressed pubkey without 0x04)
    let h = env
        .crypto()
        .keccak256(&Bytes::from_slice(env, &pk[1..]))
        .to_array();
    let mut addr = [0u8; 20];
    addr.copy_from_slice(&h[12..]);
    if !attestors.contains(BytesN::from_array(env, &addr)) {
        panic_with_error!(env, Error::UnknownAttestor);
    }
}

#[contractimpl]
impl Ramp {
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        oracle: Address,
        band_bps: u32,
        intent_ttl: u64,
    ) {
        let c = Config { admin, usdc, oracle, band_bps, intent_ttl };
        env.storage().instance().set(&Key::Config, &c);
    }

    // ---- admin: only registry data, never funds ----

    pub fn set_provider(env: Env, name: Symbol, spec: ProviderSpec) {
        cfg(&env).admin.require_auth();
        save(&env, &Key::Provider(name), &spec);
    }

    pub fn set_band(env: Env, band_bps: u32, intent_ttl: u64) {
        let mut c = cfg(&env);
        c.admin.require_auth();
        c.band_bps = band_bps;
        c.intent_ttl = intent_ttl;
        env.storage().instance().set(&Key::Config, &c);
    }

    // ---- sellers ----

    pub fn create_offer(
        env: Env,
        seller: Address,
        amount: i128,
        currency: Symbol,
        price_e7: i128,
        provider: Symbol,
        payee: Bytes,
    ) -> u64 {
        seller.require_auth();
        if amount <= 0 || price_e7 <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if !env.storage().persistent().has(&Key::Provider(provider.clone())) {
            panic_with_error!(&env, Error::UnknownProvider);
        }
        let c = cfg(&env);
        check_band(&env, &c, &currency, price_e7);
        token::Client::new(&env, &c.usdc).transfer(&seller, &env.current_contract_address(), &amount);
        let id = next_id(&env, Key::NextOffer);
        let offer = Offer { seller: seller.clone(), currency: currency.clone(), price_e7, provider, payee, available: amount, locked: 0 };
        save(&env, &Key::Offer(id), &offer);
        OfferCreated { offer_id: id, seller, currency, price_e7, amount }.publish(&env);
        id
    }

    pub fn set_price(env: Env, offer_id: u64, price_e7: i128) {
        let mut o: Offer = load(&env, &Key::Offer(offer_id));
        o.seller.require_auth();
        check_band(&env, &cfg(&env), &o.currency, price_e7);
        o.price_e7 = price_e7;
        save(&env, &Key::Offer(offer_id), &o);
    }

    /// Takes back USDC that no open intent is holding.
    pub fn withdraw(env: Env, offer_id: u64, amount: i128) {
        let mut o: Offer = load(&env, &Key::Offer(offer_id));
        o.seller.require_auth();
        if amount <= 0 || amount > o.available {
            panic_with_error!(&env, Error::BadAmount);
        }
        o.available -= amount;
        save(&env, &Key::Offer(offer_id), &o);
        token::Client::new(&env, &cfg(&env).usdc).transfer(&env.current_contract_address(), &o.seller, &amount);
    }

    // ---- buyers ----

    /// Reserves `amount` USDC of an offer for `recipient`. `caller` signs: the buyer
    /// in the web app, or the anchor server for a SEP-24 deposit.
    pub fn signal_intent(env: Env, caller: Address, recipient: Address, offer_id: u64, amount: i128, sep24_ref: Option<BytesN<32>>) -> u64 {
        caller.require_auth();
        let mut o: Offer = load(&env, &Key::Offer(offer_id));
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if amount > o.available {
            panic_with_error!(&env, Error::InsufficientLiquidity);
        }
        let c = cfg(&env);
        // re-check at the moment the buyer commits: a stale price cannot be sold
        check_band(&env, &c, &o.currency, o.price_e7);
        let spec: ProviderSpec = load(&env, &Key::Provider(o.provider.clone()));
        let due = fiat_due(amount, o.price_e7, spec.fiat_decimals);
        o.available -= amount;
        o.locked += amount;
        save(&env, &Key::Offer(offer_id), &o);

        let now = env.ledger().timestamp();
        let id = next_id(&env, Key::NextIntent);
        if let Some(r) = &sep24_ref {
            if env.storage().persistent().has(&Key::Ref(caller.clone(), r.clone())) {
                panic_with_error!(&env, Error::RefAlreadyUsed);
            }
        }
        let open = Key::Open(caller.clone(), recipient.clone());
        if env.storage().persistent().has(&open) {
            panic_with_error!(&env, Error::RecipientBusy);
        }
        let intent = Intent { offer_id, caller, recipient: recipient.clone(), amount, fiat_due: due, created: now, expires: now + c.intent_ttl, sep24_ref };
        save(&env, &Key::Intent(id), &intent);
        save(&env, &open, &id);
        set_ref(&env, &intent, id, RefState::Pending);
        IntentSignaled { intent_id: id, offer_id, recipient, amount, fiat_due: due }.publish(&env);
        id
    }

    /// The caller may cancel any time; anyone may cancel after expiry.
    pub fn cancel_intent(env: Env, intent_id: u64) {
        let i: Intent = load(&env, &Key::Intent(intent_id));
        if env.ledger().timestamp() <= i.expires {
            i.caller.require_auth();
        }
        let mut o: Offer = load(&env, &Key::Offer(i.offer_id));
        o.locked -= i.amount;
        o.available += i.amount;
        save(&env, &Key::Offer(i.offer_id), &o);
        env.storage().persistent().remove(&Key::Intent(intent_id));
        env.storage().persistent().remove(&Key::Open(i.caller.clone(), i.recipient.clone()));
        set_ref(&env, &i, intent_id, RefState::Cancelled);
        IntentCancelled { intent_id }.publish(&env);
    }

    /// Releases the intent's USDC to its recipient against a valid payment claim.
    /// Anyone may submit (a relayer can pay the fee); the claim is bound to this intent.
    pub fn fulfill(env: Env, intent_id: u64, p: Proof) {
        let i: Intent = load(&env, &Key::Intent(intent_id));
        if env.ledger().timestamp() > i.expires {
            panic_with_error!(&env, Error::IntentExpired);
        }
        let mut o: Offer = load(&env, &Key::Offer(i.offer_id));
        let spec: ProviderSpec = load(&env, &Key::Provider(o.provider.clone()));

        verify_claim(&env, &p, &spec.attestors);

        let mut buf = [0u8; proof::MAX_FIELD];
        let ctx = copy(&env, &p.context, &mut buf);
        let eq = |a: &[u8], b: &Bytes| Bytes::from_slice(&env, a) == *b;

        if !eq(field(&env, ctx, &Bytes::from_slice(&env, b"providerHash")), &spec.provider_hash) {
            panic_with_error!(&env, Error::WrongProvider);
        }
        // the buyer generated this claim for this intent: copying it from the mempool
        // into another intent fails here
        let mut idb = [0u8; 20];
        let n = proof::write_u64(intent_id, &mut idb);
        if field(&env, ctx, &Bytes::from_slice(&env, b"contextMessage")) != &idb[..n] {
            panic_with_error!(&env, Error::WrongIntent);
        }
        if !eq(field(&env, ctx, &spec.recipient_key), &o.payee) {
            panic_with_error!(&env, Error::WrongRecipient);
        }
        if !spec.currency_key.is_empty() {
            let cur = field(&env, ctx, &spec.currency_key);
            if Symbol::new(&env, core::str::from_utf8(cur).unwrap_or("")) != o.currency {
                panic_with_error!(&env, Error::WrongCurrency);
            }
        }
        let paid = proof::parse_decimal(field(&env, ctx, &spec.amount_key), spec.fiat_decimals)
            .unwrap_or_else(|| panic_with_error!(&env, Error::MissingField));
        if paid < i.fiat_due {
            panic_with_error!(&env, Error::AmountTooLow);
        }
        // payment must not predate the intent (stops replaying an old, unrelated transfer)
        let paid_at = if spec.time_key.is_empty() {
            p.timestamp_s as u64
        } else {
            let t = proof::parse_decimal(field(&env, ctx, &spec.time_key), 0)
                .unwrap_or_else(|| panic_with_error!(&env, Error::MissingField)) as u64;
            if t > 100_000_000_000 { t / 1000 } else { t }
        };
        if paid_at + 300 < i.created {
            panic_with_error!(&env, Error::PaymentBeforeIntent);
        }
        // one off-chain payment can settle one intent, ever
        let pid = field(&env, ctx, &spec.payment_id_key);
        let mut nb = spec.provider_hash.clone();
        nb.push_back(b'|');
        nb.extend_from_slice(pid);
        let nullifier: BytesN<32> = env.crypto().keccak256(&nb).to_bytes();
        if env.storage().persistent().has(&Key::Used(nullifier.clone())) {
            panic_with_error!(&env, Error::PaymentAlreadyUsed);
        }
        save(&env, &Key::Used(nullifier), &true);

        o.locked -= i.amount;
        save(&env, &Key::Offer(i.offer_id), &o);
        env.storage().persistent().remove(&Key::Intent(intent_id));
        env.storage().persistent().remove(&Key::Open(i.caller.clone(), i.recipient.clone()));
        set_ref(&env, &i, intent_id, RefState::Completed);
        let rk = Key::Rep(o.seller.clone());
        let mut rep: Reputation = env.storage().persistent().get(&rk).unwrap_or_default();
        rep.fills += 1;
        rep.volume += i.amount;
        save(&env, &rk, &rep);

        token::Client::new(&env, &cfg(&env).usdc).transfer(&env.current_contract_address(), &i.recipient, &i.amount);
        IntentFulfilled { intent_id, recipient: i.recipient, amount: i.amount, payment_id: Bytes::from_slice(&env, pid) }.publish(&env);
    }

    // ---- views ----

    pub fn config(env: Env) -> Config {
        cfg(&env)
    }
    pub fn provider(env: Env, name: Symbol) -> ProviderSpec {
        load(&env, &Key::Provider(name))
    }
    pub fn offer(env: Env, offer_id: u64) -> Offer {
        load(&env, &Key::Offer(offer_id))
    }
    pub fn offer_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextOffer).unwrap_or(0)
    }
    pub fn intent(env: Env, intent_id: u64) -> Intent {
        load(&env, &Key::Intent(intent_id))
    }
    /// The open intent `caller` holds for `recipient`, so a client can resume it.
    pub fn open_intent(env: Env, caller: Address, recipient: Address) -> Option<u64> {
        env.storage().persistent().get(&Key::Open(caller, recipient))
    }
    pub fn sep24_status(env: Env, caller: Address, sep24_ref: BytesN<32>) -> Option<RefStatus> {
        env.storage().persistent().get(&Key::Ref(caller, sep24_ref))
    }
    pub fn reputation(env: Env, seller: Address) -> Reputation {
        env.storage().persistent().get(&Key::Rep(seller)).unwrap_or_default()
    }
    /// Reflector reference price, `currency` per 1 USDC times 10^7.
    pub fn fair_price(env: Env, currency: Symbol) -> i128 {
        fair_price_e7(&env, &cfg(&env), &currency)
    }
    /// Fiat (minor units) a buyer would pay for `amount` USDC from this offer.
    pub fn quote(env: Env, offer_id: u64, amount: i128) -> i128 {
        let o: Offer = load(&env, &Key::Offer(offer_id));
        let spec: ProviderSpec = load(&env, &Key::Provider(o.provider));
        fiat_due(amount, o.price_e7, spec.fiat_decimals)
    }
}
