//! Reclaim zkTLS claim checks, done fully on-chain.
//!
//! Reclaim's own Soroban verifier only checks that *some* 32-byte digest was signed by a
//! witness; whatever the caller says the digest means is trusted. Here the contract rebuilds
//! the digest itself from the claim, so every field it later reads (amount, recipient,
//! payment id, intent binding) is covered by the attestor's signature.
//!
//! Signed data (js-sdk `createSignDataForClaim`):
//!   identifier = keccak256(provider "\n" parameters "\n" context)          (as 0x-hex)
//!   message    = identifier "\n" lower(owner) "\n" timestampS "\n" epoch
//!   digest     = keccak256("\x19Ethereum Signed Message:\n" len(message) message)  (EIP-191)

/// Upper bound for claim strings we copy into wasm memory. Real payment claims are < 2 KiB.
pub const MAX_FIELD: usize = 4096;

const HEX: &[u8; 16] = b"0123456789abcdef";

/// Writes `n` in base 10 into `out`, returns the used length.
pub fn write_u64(mut n: u64, out: &mut [u8]) -> usize {
    let mut tmp = [0u8; 20];
    let mut i = 0;
    loop {
        tmp[i] = b'0' + (n % 10) as u8;
        n /= 10;
        i += 1;
        if n == 0 {
            break;
        }
    }
    for j in 0..i {
        out[j] = tmp[i - 1 - j];
    }
    i
}

/// `0x` + lowercase hex of 32 bytes.
pub fn hex32(b: &[u8; 32], out: &mut [u8; 66]) {
    out[0] = b'0';
    out[1] = b'x';
    for (i, v) in b.iter().enumerate() {
        out[2 + i * 2] = HEX[(v >> 4) as usize];
        out[3 + i * 2] = HEX[(v & 0xf) as usize];
    }
}

/// Index just past the JSON value that starts at `i` (canonical JSON: no whitespace).
fn value_end(j: &[u8], mut i: usize) -> Option<usize> {
    match *j.get(i)? {
        b'"' => {
            i += 1;
            loop {
                match *j.get(i)? {
                    b'\\' => i += 2,
                    b'"' => return Some(i + 1),
                    _ => i += 1,
                }
            }
        }
        b'{' | b'[' => {
            let mut depth = 0usize;
            loop {
                match *j.get(i)? {
                    b'"' => {
                        i = value_end(j, i)?;
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => {
                        depth -= 1;
                        if depth == 0 {
                            return Some(i + 1);
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
        }
        _ => {
            while i < j.len() && !matches!(j[i], b',' | b'}' | b']') {
                i += 1;
            }
            Some(i)
        }
    }
}

/// Raw value of `key` among the direct members of the JSON object `obj`, never a nested
/// one: a claimant who puts `{"x":{"targetAmount":"999"}}` into the context cannot shadow
/// the real field. A key that appears twice is refused.
pub fn json_member<'a>(obj: &'a [u8], key: &[u8]) -> Option<&'a [u8]> {
    if *obj.first()? != b'{' {
        return None;
    }
    let mut found = None;
    let mut i = 1;
    if *obj.get(i)? == b'}' {
        return None;
    }
    loop {
        if *obj.get(i)? != b'"' {
            return None;
        }
        let ke = value_end(obj, i)?;
        if *obj.get(ke)? != b':' {
            return None;
        }
        let ve = value_end(obj, ke + 1)?;
        if &obj[i + 1..ke - 1] == key {
            if found.is_some() {
                return None;
            }
            found = Some(&obj[ke + 1..ve]);
        }
        match *obj.get(ve)? {
            b',' => i = ve + 1,
            b'}' => return found,
            _ => return None,
        }
    }
}

/// The contents of a JSON string value; None if it is not a string or has escapes.
fn as_str(v: &[u8]) -> Option<&[u8]> {
    if v.len() < 2 || v[0] != b'"' || v[v.len() - 1] != b'"' {
        return None;
    }
    let s = &v[1..v.len() - 1];
    // an escaped value would need unescaping to compare: refuse it rather than misread it
    if s.contains(&b'\\') { None } else { Some(s) }
}

/// A top-level string field of the claim context, such as `contextMessage`.
pub fn json_str<'a>(json: &'a [u8], key: &[u8]) -> Option<&'a [u8]> {
    as_str(json_member(json, key)?)
}

/// A string the provider extracted: `context.extractedParameters.<key>`, and only there.
pub fn json_param<'a>(json: &'a [u8], key: &[u8]) -> Option<&'a [u8]> {
    as_str(json_member(json_member(json, b"extractedParameters")?, key)?)
}

/// Seconds since 1970 for `YYYY-MM-DDTHH:MM:SS[.fff]Z` (UTC only).
pub fn parse_iso8601(s: &[u8]) -> Option<u64> {
    if s.len() < 20 || *s.last()? != b'Z' || s[4] != b'-' || s[7] != b'-' || s[10] != b'T' || s[13] != b':' || s[16] != b':' {
        return None;
    }
    let n = |a: usize, b: usize| -> Option<i64> {
        let mut v = 0i64;
        for &c in &s[a..b] {
            if !c.is_ascii_digit() {
                return None;
            }
            v = v * 10 + (c - b'0') as i64;
        }
        Some(v)
    };
    let (y, m, d, hh, mm, ss) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    // days from civil (Howard Hinnant)
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(days * 86_400 + hh * 3600 + mm * 60 + ss).ok()
}

/// Parses a decimal like "12", "12.5", "1,234.50" into units of 10^-decimals.
/// Extra fractional digits beyond `decimals` are truncated (rounds against the buyer).
pub fn parse_decimal(s: &[u8], decimals: u32) -> Option<i128> {
    let mut int: i128 = 0;
    let mut frac: i128 = 0;
    let mut frac_digits = 0u32;
    let mut seen_dot = false;
    let mut any = false;
    for &c in s {
        match c {
            b'0'..=b'9' => {
                any = true;
                let d = (c - b'0') as i128;
                if seen_dot {
                    if frac_digits < decimals {
                        frac = frac * 10 + d;
                        frac_digits += 1;
                    }
                } else {
                    int = int.checked_mul(10)?.checked_add(d)?;
                }
            }
            b'.' if !seen_dot => seen_dot = true,
            b',' if !seen_dot => {}
            _ => return None,
        }
    }
    if !any {
        return None;
    }
    while frac_digits < decimals {
        frac *= 10;
        frac_digits += 1;
    }
    int.checked_mul(10i128.pow(decimals))?.checked_add(frac)
}

/// Builds the EIP-191 payload (prefix + message) for the claim into `out`.
/// Returns the used length, or None if it does not fit.
pub fn eip191_payload(
    identifier: &[u8; 32],
    owner: &[u8],
    timestamp_s: u32,
    epoch: u32,
    out: &mut [u8; 512],
) -> Option<usize> {
    let mut msg = [0u8; 256];
    let mut n = 0;
    let mut id_hex = [0u8; 66];
    hex32(identifier, &mut id_hex);
    msg[..66].copy_from_slice(&id_hex);
    n += 66;
    msg[n] = b'\n';
    n += 1;
    if owner.len() > 100 {
        return None;
    }
    for &c in owner {
        msg[n] = c.to_ascii_lowercase();
        n += 1;
    }
    msg[n] = b'\n';
    n += 1;
    n += write_u64(timestamp_s as u64, &mut msg[n..]);
    msg[n] = b'\n';
    n += 1;
    n += write_u64(epoch as u64, &mut msg[n..]);

    let prefix = b"\x19Ethereum Signed Message:\n";
    let mut m = prefix.len();
    out[..m].copy_from_slice(prefix);
    m += write_u64(n as u64, &mut out[m..]);
    out[m..m + n].copy_from_slice(&msg[..n]);
    Some(m + n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decimals() {
        assert_eq!(parse_decimal(b"12", 2), Some(1200));
        assert_eq!(parse_decimal(b"12.5", 2), Some(1250));
        assert_eq!(parse_decimal(b"1,234.567", 2), Some(123456));
        assert_eq!(parse_decimal(b"0.07", 2), Some(7));
        assert_eq!(parse_decimal(b"", 2), None);
        assert_eq!(parse_decimal(b"-5", 2), None);
        assert_eq!(parse_decimal(b"1.2.3", 2), None);
    }

    #[test]
    fn json_fields() {
        let j = br#"{"contextMessage":"7","extractedParameters":{"amount":"10.00","recipient":"abc"},"providerHash":"0x12"}"#;
        assert_eq!(json_param(j, b"amount"), Some(&b"10.00"[..]));
        assert_eq!(json_param(j, b"recipient"), Some(&b"abc"[..]));
        assert_eq!(json_str(j, b"contextMessage"), Some(&b"7"[..]));
        assert_eq!(json_str(j, b"amount"), None);
        assert_eq!(json_param(j, b"contextMessage"), None);
        assert_eq!(json_str(j, b"missing"), None);
        // a nested look-alike sorted before the real fields cannot shadow them
        let evil = br#"{"a":{"amount":"999","contextMessage":"9","providerHash":"0xff"},"contextMessage":"7","extractedParameters":{"a":{"amount":"999"},"amount":"10.00"},"providerHash":"0x12"}"#;
        assert_eq!(json_param(evil, b"amount"), Some(&b"10.00"[..]));
        assert_eq!(json_str(evil, b"contextMessage"), Some(&b"7"[..]));
        assert_eq!(json_str(evil, b"providerHash"), Some(&b"0x12"[..]));
        // strings holding braces and quotes do not confuse the walk
        let tricky = br#"{"a":"}{\"","contextMessage":"7"}"#;
        assert_eq!(json_str(tricky, b"contextMessage"), Some(&b"7"[..]));
        // duplicate keys are refused
        assert_eq!(json_str(br#"{"k":"1","k":"2"}"#, b"k"), None);
    }

    #[test]
    fn iso_times() {
        assert_eq!(parse_iso8601(b"1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_iso8601(b"2026-12-20T06:25:14.000Z"), Some(1_797_747_914));
        assert_eq!(parse_iso8601(b"2024-02-29T12:00:00Z"), Some(1_709_208_000));
        assert_eq!(parse_iso8601(b"2026-12-20T06:25:14+07:00"), None);
        assert_eq!(parse_iso8601(b"2026-13-20T06:25:14Z"), None);
    }

    #[test]
    fn numbers() {
        let mut b = [0u8; 20];
        let n = write_u64(0, &mut b);
        assert_eq!(&b[..n], b"0");
        let n = write_u64(1734567890, &mut b);
        assert_eq!(&b[..n], b"1734567890");
    }
}
