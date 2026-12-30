use serde::{Serialize, Serializer};
use serde_json::{Value, json};
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum Check {
    Structure,
    Audio,
    Recognition,
    Signatures,
    Scope,
    Settlement,
    Edition,
}
pub const CHECKS: [Check; 6] = [
    Check::Structure,
    Check::Audio,
    Check::Recognition,
    Check::Signatures,
    Check::Scope,
    Check::Settlement,
];
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Pass,
    Fail,
    Unknown,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Target {
    Package,
    Slot(usize),
    Editor,
}
impl Serialize for Target {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Package => s.serialize_str("package"),
            Self::Editor => s.serialize_str("editor"),
            Self::Slot(n) => s.serialize_str(&format!("slot:{n}")),
        }
    }
}
// Review codes have a stable wire representation. Preserve low-level parser
// diagnostics verbatim instead of collapsing distinct faults into one code.
macro_rules! reasons {
    ($($variant:ident => $code:literal),+ $(,)?) => {
        #[derive(Clone,Copy,Debug,PartialEq,Eq)]
        pub enum Reason { $($variant,)+ Diagnostic(&'static str) }
        impl Reason {
            fn parse(code: &'static str) -> Self {
                match code { $($code => Self::$variant,)+ other => Self::Diagnostic(other) }
            }
            pub fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $code,)+ Self::Diagnostic(other) => other }
            }
        }
    }
}
reasons! {
    MissingEvidence=>"EVIDENCE_MISSING", Unsupported=>"UNSUPPORTED_VERSION",
    NoBrief=>"NO_BRIEF", NoPolicy=>"NO_POLICY", NoCoverage=>"NO_COVERAGE",
    MissingProof=>"PROOF_INCOMPLETE", Unavailable=>"UNAVAILABLE",
    MissingSigner=>"UNKNOWN_SIGNER", ManualReview=>"REVIEW_TERMS",
    ChangedTerms=>"TERMS_CHANGED", BadGrant=>"BAD_GRANT", BadEdition=>"BAD_EDITION_SIGNATURE",
    SourceMismatch=>"SOURCE_MISMATCH", SampleMismatch=>"PCM_MISMATCH", MasterMismatch=>"MASTER_MISMATCH",
    CampaignMismatch=>"CAMPAIGN_MISMATCH", RecipientMismatch=>"RECIPIENT_MISMATCH",
    PermissionDenied=>"PERMISSION_DENIED", ArrangementMismatch=>"ARRANGEMENT_MISMATCH",
    WrongOrder=>"WRONG_ORDER", PayoutMismatch=>"PAYOUT_MISMATCH", BackupConflict=>"BACKUP_CONFLICT",
    PqMatch=>"PQ_MATCH", PqMismatch=>"PQ_MISMATCH", PqKeyUnbound=>"PQ_KEY_UNBOUND",
    PqKeyMissing=>"PQ_KEY_MISSING", PqKeyMismatch=>"PQ_KEY_MISMATCH",
    DelegationValid=>"DELEGATION_VALID", DelegationExpired=>"DELEGATION_EXPIRED",
    DelegationRevoked=>"DELEGATION_REVOKED", DelegationCapExceeded=>"DELEGATION_CAP_EXCEEDED",
    RenditionMatch=>"RENDITION_MATCH", RenditionMismatch=>"RENDITION_MISMATCH",
    BadRendition=>"BAD_RENDITION", BadRenditionSig=>"BAD_RENDITION_SIGNATURE",
    RenditionParentMismatch=>"RENDITION_PARENT_MISMATCH",
    RenditionTransformMismatch=>"RENDITION_TRANSFORM_MISMATCH",
    MultipleBackupsMatch=>"MULTIPLE_BACKUPS_MATCH",
}
impl Serialize for Reason {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}
#[derive(Debug, Serialize, Clone)]
pub struct Finding {
    pub check: Check,
    pub target: Target,
    pub status: Status,
    pub reason: Reason,
    pub detail: String,
    pub expected: Value,
    pub actual: Value,
}
impl Finding {
    pub fn new(check: Check, slot: Option<usize>, status: Status, code: &'static str) -> Self {
        let target = slot.map(Target::Slot).unwrap_or_else(|| {
            if check == Check::Recognition || code.contains("EDITION") {
                Target::Editor
            } else {
                Target::Package
            }
        });
        Self {
            check,
            target,
            status,
            reason: Reason::parse(code),
            detail: code.replace('_', " ").to_lowercase(),
            expected: Value::Null,
            actual: Value::Null,
        }
    }
    pub fn values(mut self, expected: impl Serialize, actual: impl Serialize) -> Self {
        self.expected = json!(expected);
        self.actual = json!(actual);
        self
    }
    pub fn detail(mut self, text: impl Into<String>) -> Self {
        self.detail = text.into();
        self
    }
    pub fn error(check: Check, code: &'static str) -> Self {
        let status = match Reason::parse(code) {
            Reason::MissingEvidence
            | Reason::Unsupported
            | Reason::NoBrief
            | Reason::NoPolicy
            | Reason::NoCoverage
            | Reason::MissingProof
            | Reason::Unavailable
            | Reason::MissingSigner
            | Reason::ManualReview
            | Reason::MultipleBackupsMatch => Status::Unknown,
            _ => Status::Fail,
        };
        Self::new(check, None, status, code)
    }
}
pub fn overall(rows: &[Finding]) -> Status {
    if rows.iter().any(|r| r.status == Status::Fail) {
        Status::Fail
    } else if rows.iter().any(|r| r.status == Status::Unknown)
        || CHECKS
            .iter()
            .any(|check| !rows.iter().any(|r| r.check == *check))
    {
        Status::Unknown
    } else {
        Status::Pass
    }
}
