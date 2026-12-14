use soroban_sdk::{Address, BytesN, contracterror, contracttype};
#[contracttype]
#[derive(Clone)]
pub struct Item {
    pub slot: u32,
    pub musician: BytesN<32>,
    pub source: BytesN<32>,
    pub terms: BytesN<32>,
    pub payee: Address,
    pub price: u64,
    pub accept_before: u64,
    pub signature: BytesN<64>,
}
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Marker {
    pub digest: BytesN<32>,
    pub ledger: u32,
}
#[contracttype]
pub enum Key {
    Native,
    Order(Address, BytesN<32>),
}
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidItems = 2,
    Expired = 3,
    InvalidConsent = 4,
    AlreadySettled = 5,
    OrderConflict = 6,
    TransferFailed = 7,
}
