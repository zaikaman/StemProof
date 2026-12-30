use crate::{
    delegation::check_budget_bounds,
    scope::{
        SCOPE_CAMPAIGN_MISMATCH, SCOPE_OUT_OF_SCOPE, SCOPE_RECIPIENT_MISMATCH, SCOPE_USE_MISMATCH,
        brief_scope_mismatch_mask,
    },
    transfers::check_route,
};

fn err_is<T>(res: Result<T, &'static str>, expected: &'static str) -> bool {
    match res {
        Err(actual) => {
            let a = actual.as_bytes();
            let b = expected.as_bytes();
            if a.len() != b.len() {
                return false;
            }
            let mut i = 0;
            while i < a.len() {
                if a[i] != b[i] {
                    return false;
                }
                i += 1;
            }
            true
        }
        Ok(_) => false,
    }
}

#[kani::proof]
fn exact_asset_and_mux_routing() {
    let actual_contract: Option<[u8; 32]> = kani::any();
    let expected_contract: Option<[u8; 32]> = kani::any();
    let payee_mux: Option<u64> = kani::any();
    let declared_mux_id: Option<u64> = kani::any();
    let body_matches: bool = kani::any();

    let res = check_route(
        actual_contract,
        expected_contract,
        payee_mux,
        declared_mux_id,
        body_matches,
    );
    if actual_contract != expected_contract {
        assert!(err_is(res, "ASSET_MISMATCH"));
    } else if payee_mux != declared_mux_id || (payee_mux.is_some() && !body_matches) {
        assert!(err_is(res, "MUXED_PAYEE_MISMATCH"));
    } else {
        assert!(res.is_ok());
    }
}

#[kani::proof]
fn campaign_scope_rejection() {
    let grant_campaign: [u8; 32] = kani::any();
    let grant_recipient: [u8; 32] = kani::any();
    let grant_use_code: u8 = kani::any();
    let valid_from: u64 = kani::any();
    let valid_until: u64 = kani::any();
    let brief_campaign: [u8; 32] = kani::any();
    let brief_recipient: [u8; 32] = kani::any();
    let brief_use_code: u8 = kani::any();
    let use_at: u64 = kani::any();
    let listening: bool = kani::any();

    let mask = brief_scope_mismatch_mask(
        grant_campaign,
        grant_recipient,
        grant_use_code,
        valid_from,
        valid_until,
        brief_campaign,
        brief_recipient,
        brief_use_code,
        use_at,
        listening,
    );

    assert!((mask & SCOPE_CAMPAIGN_MISMATCH != 0) == (brief_campaign != grant_campaign));
    assert!(
        (mask & SCOPE_RECIPIENT_MISMATCH != 0)
            == (!listening && brief_recipient != grant_recipient)
    );
    assert!((mask & SCOPE_USE_MISMATCH != 0) == (brief_use_code != grant_use_code));
    assert!((mask & SCOPE_OUT_OF_SCOPE != 0) == (use_at < valid_from || use_at >= valid_until));
    assert!(
        (mask == 0)
            == (brief_campaign == grant_campaign
                && (listening || brief_recipient == grant_recipient)
                && brief_use_code == grant_use_code
                && use_at >= valid_from
                && use_at < valid_until)
    );
}

#[kani::proof]
fn smart_account_budget_overflow_and_cap() {
    let is_delegate: bool = kani::any();
    let active: bool = kani::any();
    let ledger_ts: u64 = kani::any();
    let expires_at: u64 = kani::any();
    let order_amount: i128 = kani::any();
    let spent: i128 = kani::any();
    let max_per_order: i128 = kani::any();
    let cap: i128 = kani::any();

    let res = check_budget_bounds(
        is_delegate,
        active,
        ledger_ts,
        expires_at,
        order_amount,
        spent,
        max_per_order,
        cap,
    );

    if is_delegate && !active {
        assert!(err_is(res, "DELEGATION_REVOKED"));
    } else if ledger_ts >= expires_at {
        assert!(err_is(res, "DELEGATION_EXPIRED"));
    } else if order_amount <= 0
        || spent < 0
        || max_per_order < 0
        || cap < 0
        || order_amount > max_per_order
    {
        assert!(err_is(res, "DELEGATION_CAP_EXCEEDED"));
    } else if let Some(next) = spent.checked_add(order_amount) {
        if next > cap {
            assert!(err_is(res, "DELEGATION_CAP_EXCEEDED"));
        } else {
            assert!(matches!(res, Ok(v) if v == next));
            assert!(next > spent && next <= cap);
        }
    } else {
        assert!(err_is(res, "DELEGATION_CAP_EXCEEDED"));
    }
}
