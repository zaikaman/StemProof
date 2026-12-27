#![no_std]

pub const MAX_CLIENT_DATA_BYTES: usize = 1024;
const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Encode a 32-byte digest into unpadded base64url (always 43 ASCII bytes).
pub fn base64url_encode_32(input: &[u8; 32]) -> [u8; 43] {
    let mut out = [0u8; 43];
    let mut i = 0;
    let mut o = 0;
    while i < 30 {
        let b0 = input[i] as u32;
        let b1 = input[i + 1] as u32;
        let b2 = input[i + 2] as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out[o] = B64URL[((n >> 18) & 63) as usize];
        out[o + 1] = B64URL[((n >> 12) & 63) as usize];
        out[o + 2] = B64URL[((n >> 6) & 63) as usize];
        out[o + 3] = B64URL[(n & 63) as usize];
        i += 3;
        o += 4;
    }
    let b0 = input[30] as u32;
    let b1 = input[31] as u32;
    let n = (b0 << 16) | (b1 << 8);
    out[40] = B64URL[((n >> 18) & 63) as usize];
    out[41] = B64URL[((n >> 12) & 63) as usize];
    out[42] = B64URL[((n >> 6) & 63) as usize];
    out
}

// Strict, allocation-free subset of CollectedClientData for the Soroban VM.
// Only flat string/boolean members are accepted. Reject escapes throughout
// (including names), controls, duplicate keys, nested and trailing data.
struct Json<'a>(&'a [u8]);

impl<'a> Json<'a> {
    fn take(&mut self, token: &[u8]) -> bool {
        while matches!(self.0.first(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
            self.0 = &self.0[1..];
        }
        if let Some(rest) = self.0.strip_prefix(token) {
            self.0 = rest;
            true
        } else {
            false
        }
    }

    fn string(&mut self) -> Option<&'a [u8]> {
        if !self.take(b"\"") {
            return None;
        }
        let end = self
            .0
            .iter()
            .position(|&b| b == b'"' || b == b'\\' || b < 32)?;
        if self.0[end] != b'"' {
            return None;
        }
        let value = &self.0[..end];
        self.0 = &self.0[end + 1..];
        Some(value)
    }
}

pub fn assertion_origin<'a>(raw: &'a [u8], payload: &[u8; 32]) -> Option<&'a [u8]> {
    if raw.len() > MAX_CLIENT_DATA_BYTES {
        return None;
    }
    core::str::from_utf8(raw).ok()?;
    let mut json = Json(raw);
    if !json.take(b"{") {
        return None;
    }
    let mut keys = [&[][..]; 16];
    let mut origin = None;
    let mut challenge = None;
    let mut ceremony = None;
    for i in 0..keys.len() {
        let key = json.string()?;
        if keys[..i].contains(&key) || !json.take(b":") {
            return None;
        }
        keys[i] = key;
        match key {
            b"type" => ceremony = Some(json.string()?),
            b"challenge" => challenge = Some(json.string()?),
            b"origin" => origin = Some(json.string()?),
            b"crossOrigin" => {
                if !json.take(b"false") {
                    return None;
                }
            }
            b"topOrigin" => return None,
            _ => {
                if !json.take(b"true") && !json.take(b"false") {
                    json.string()?;
                }
            }
        }
        if json.take(b"}") {
            let origin = origin?;
            return (json.take(b"")
                && json.0.is_empty()
                && ceremony? == b"webauthn.get"
                && challenge? == base64url_encode_32(payload)
                && !origin.is_empty()
                && origin != b"null")
                .then_some(origin);
        }
        if !json.take(b",") {
            return None;
        }
    }
    None
}
#[cfg(test)]
mod tests {
    use super::*;
    extern crate std;
    #[test]
    fn only_top_level_unambiguous_same_origin_assertions() {
        let payload = [0; 32];
        let b64 = base64url_encode_32(&payload);
        let challenge = core::str::from_utf8(&b64).unwrap();
        let fields = std::format!(
            r#""origin":"https://studio.test", "challenge":"{challenge}", "type":"webauthn.get""#
        );
        let valid = std::format!(r#"{{{fields},"crossOrigin":false,"extra":true}}"#);
        assert_eq!(
            assertion_origin(valid.as_bytes(), &payload),
            Some(b"https://studio.test".as_slice())
        );
        assert!(assertion_origin(valid.as_bytes(), &[1; 32]).is_none());
        for invalid in [
            std::format!(r#"{{"nested":{{{fields}}}}}"#),
            std::format!(r#"{{{fields},"origin":"https://other.test"}}"#),
            std::format!(r#"{{{fields},"\u0074ype":"webauthn.get"}}"#),
            std::format!(r#"{{{fields},"challenge":"extra"}}"#),
            std::format!(r#"{{{fields},"crossOrigin":true}}"#),
            std::format!(r#"{{{fields},"topOrigin":"https://other.test"}}"#),
            std::format!(r#"{{{fields}}} trailing"#),
            std::format!(r#"{{{fields},}}"#),
        ] {
            assert!(assertion_origin(invalid.as_bytes(), &payload).is_none());
        }
    }
}
