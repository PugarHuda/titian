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

/// Finds `needle` in `hay`, returns the index right after it.
pub fn find_after(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > hay.len() {
        return None;
    }
    (0..=hay.len() - needle.len())
        .find(|&i| &hay[i..i + needle.len()] == needle)
        .map(|i| i + needle.len())
}

/// Value of a JSON string field `"key":"value"` in canonical (no-whitespace) JSON.
/// Returns the first match. Reclaim canonicalizes context with sorted keys and no spaces.
pub fn json_str<'a>(json: &'a [u8], key: &[u8]) -> Option<&'a [u8]> {
    // build `"key":"` on the stack
    let mut pat = [0u8; 70];
    if key.len() + 4 > pat.len() {
        return None;
    }
    pat[0] = b'"';
    pat[1..1 + key.len()].copy_from_slice(key);
    pat[1 + key.len()..4 + key.len()].copy_from_slice(b"\":\"");
    let start = find_after(json, &pat[..4 + key.len()])?;
    let len = json[start..].iter().position(|&c| c == b'"')?;
    let v = &json[start..start + len];
    // an escaped value would be cut at its first \" : refuse it rather than misread it
    if v.contains(&b'\\') {
        return None;
    }
    Some(v)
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
        assert_eq!(json_str(j, b"amount"), Some(&b"10.00"[..]));
        assert_eq!(json_str(j, b"recipient"), Some(&b"abc"[..]));
        assert_eq!(json_str(j, b"contextMessage"), Some(&b"7"[..]));
        assert_eq!(json_str(j, b"missing"), None);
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
