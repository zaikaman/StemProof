#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Signal {
    Muted,
    Silent,
    Active,
}
impl Signal {
    pub fn observe(&mut self, product: i64) {
        if *self == Self::Silent && rounded(product) != 0 {
            *self = Self::Active
        }
    }
}
pub(crate) fn rounded(sum: i64) -> i64 {
    sum.signum() * ((sum.abs() + 32768) / 65536)
}
