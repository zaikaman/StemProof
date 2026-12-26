use crate::limits::{EVIDENCE as LIMIT, FIELDS as MAX};
pub struct Evidence<'a> {
    pub manifest: &'a [u8],
    pub sources: [&'a [u8]; 3],
    pub proof: &'a [u8],
}
impl<'a> Evidence<'a> {
    pub fn parse(b: &'a [u8]) -> Result<Self, &'static str> {
        let (evidence, rest) = Self::parse_with_trailer(b)?;
        if !rest.is_empty() {
            return Err("TRAILING_DATA");
        }
        Ok(evidence)
    }
    pub fn parse_with_trailer(b: &'a [u8]) -> Result<(Self, &'a [u8]), &'static str> {
        if b.len() > LIMIT || !b.starts_with(b"STPF\x01\0") {
            return Err("BAD_STPF");
        }
        let mut rest = &b[6..];
        let mut fields = [&[][..]; 5];
        for (field, max) in fields.iter_mut().zip(MAX) {
            let (prefix, data) = rest.split_at_checked(4).ok_or("TRUNCATED")?;
            let n = u32::from_le_bytes(prefix.try_into().unwrap()) as usize;
            if n > max {
                return Err("FIELD_LIMIT");
            }
            (*field, rest) = data.split_at_checked(n).ok_or("TRUNCATED")?;
        }
        let [manifest, a, b, c, proof] = fields;
        Ok((
            Self {
                manifest,
                sources: [a, b, c],
                proof,
            },
            rest,
        ))
    }
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        let [a, b, c] = self.sources;
        let fields = [self.manifest, a, b, c, self.proof];
        let mut len = 26;
        for (field, max) in fields.iter().zip(MAX) {
            if field.len() > max {
                return Err("FIELD_LIMIT");
            }
            len += field.len()
        }
        if len > LIMIT {
            return Err("BAD_STPF");
        }
        let mut out = Vec::with_capacity(len);
        out.extend_from_slice(b"STPF\x01\0");
        for field in fields {
            out.extend_from_slice(&(field.len() as u32).to_le_bytes());
            out.extend_from_slice(field)
        }
        Ok(out)
    }
}
