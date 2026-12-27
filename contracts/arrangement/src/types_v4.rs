use soroban_sdk::{Address, BytesN, contracterror, contracttype};

#[contracttype]
#[derive(Clone)]
pub struct StandingItem {
    pub slot: u32,
    pub musician: BytesN<32>,
    pub payee: Address,
    pub source: BytesN<32>,
    pub min_price: u64,
    pub allowed_flags: u32,
    pub use_code: u32,
    pub valid_from: u64,
    pub valid_until: u64,
    pub agreement_digest: BytesN<32>,
    pub grant_signature: BytesN<64>,
    pub price: u64,
    pub granted_flags: u32,
    pub terms: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Marker {
    pub digest: BytesN<32>,
    pub ledger: u32,
}

#[cfg(not(any(test, feature = "zk-compliance", feature = "fleet")))]
#[contracttype]
pub enum Key {
    Native,
    AllowedAsset(Address),
    Order(Address, BytesN<32>),
}
#[cfg(all(not(test), feature = "zk-compliance", not(feature = "fleet")))]
#[contracttype]
pub enum Key {
    FleetAdmin,
    ZkVk(BytesN<32>),
    Native,
    AllowedAsset(Address),
    Order(Address, BytesN<32>),
}
#[cfg(any(test, feature = "fleet"))]
#[contracttype]
pub enum Key {
    FleetAdmin,
    SchemaVersion,
    FleetMembers,
    ZkVk(BytesN<32>),
    Native,
    AllowedAsset(Address),
    Order(Address, BytesN<32>),
}

macro_rules! checkout_errors { ($($extra:tt)*) => {
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidItems = 2,
    Expired = 3,
    InvalidGrant = 4,
    AlreadySettled = 5,
    OrderConflict = 6,
    TransferFailed = 7,
    PriceTooLow = 8,
    PermissionExceeded = 9,
    NotYetValid = 10,
    AssetNotAllowed = 11,
    InvalidPayeeTarget = 12,
    PqKeyNotFound = 13,
    PqKeyMismatch = 14,
    PqSignatureInvalid = 15,
    $($extra)*
}
}; }
#[cfg(all(not(test), feature = "zk-compliance", not(feature = "fleet")))]
checkout_errors!(
    ConfidentialProofInvalid = 16,
    ZkVkNotFound = 17,
    ZkProofInvalid = 18,
    ZkInputMismatch = 19,
);
#[cfg(any(test, feature = "fleet"))]
checkout_errors!(
    ConfidentialProofInvalid = 16,
    ZkVkNotFound = 17,
    ZkProofInvalid = 18,
    ZkInputMismatch = 19,
    UpgradeUnauthorized = 20,
    MigrationInvariantFailed = 21,
);
#[cfg(all(
    not(test),
    feature = "confidential",
    not(feature = "zk-compliance"),
    not(feature = "fleet")
))]
checkout_errors!(ConfidentialProofInvalid = 16,);
#[cfg(not(any(test, feature = "confidential", feature = "fleet")))]
checkout_errors!();
