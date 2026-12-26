use soroban_sdk::{Address, Bytes, BytesN, contracterror, contracttype};

pub const ROLE_EDITOR: u32 = 0;
pub const ROLE_SUPERVISOR_AGENT: u32 = 1;
pub const PRIVATE_OFFER_FLAG: u32 = 1024;
pub const MAX_CREDENTIAL_ID_BYTES: u32 = 256;
pub const MAX_CLIENT_DATA_BYTES: usize = 1024;
pub const MIN_AUTH_DATA_BYTES: u32 = 37;
pub const WEBAUTHN_FLAG_UP: u8 = 0x01;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum SmartAccountError {
    NotInitialized = 1,
    AlreadyInitialized = 2,
    InvalidRootPasskey = 3,
    InvalidAuth = 4,
    AccountExpired = 5,
    UnsupportedContext = 6,
    ContractNotAllowed = 7,
    DelegateNotFound = 8,
    DelegateRevoked = 9,
    DelegateExpired = 10,
    ChallengeReplayed = 11,
    BudgetExceeded = 12,
    OrderCapExceeded = 13,
    RightsMaskMismatch = 14,
    HumanApprovalRequired = 15,
    InvalidBudget = 16,
    InvalidDelegate = 17,
    MissingBudget = 18,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BudgetPolicy {
    pub cap: i128,
    pub spent: i128,
    pub max_per_order: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegateGrant {
    pub active: bool,
    pub role: u32,
    pub max_per_order: i128,
    pub spent: i128,
    pub cap: i128,
    pub expires_at: u64,
    pub required_rights_mask: u32,
    pub nonce: u64,
    pub require_human_for_private: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CampaignInfo {
    pub root_passkey: BytesN<65>,
    pub credential_id: Bytes,
    pub campaign_id: BytesN<32>,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WebAuthnSignature {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
    pub challenge_nonce: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegateSignature {
    pub delegate_pubkey: BytesN<32>,
    pub signature: BytesN<64>,
    pub nonce: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AccountSignatures {
    Passkey(WebAuthnSignature),
    Delegate(DelegateSignature),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AccountKey {
    RootPasskey,
    CredentialId,
    CampaignId,
    ExpiresAt,
    AllowedContract(Address),
    Budget(Address),
    Delegate(BytesN<32>),
    UsedChallenge(BytesN<32>),
}
