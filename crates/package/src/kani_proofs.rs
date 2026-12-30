use crate::grant::{accumulate_payout, finalize_payouts, validate_item_terms_bounds};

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
fn payout_sum_conservation() {
    let mut total = 0u64;
    let mut paid_count = 0u8;
    let mut exact_sum = 0i128;

    for _ in 0..3 {
        let self_owned: bool = kani::any();
        let min_price: u64 = kani::any();
        let price: u64 = kani::any();
        let allowed_flags: u16 = kani::any();
        let granted_flags: u16 = kani::any();
        let use_code: u8 = kani::any();
        let valid_from: u64 = kani::any();
        let valid_until: u64 = kani::any();
        let payee_is_musician: bool = kani::any();

        if validate_item_terms_bounds(
            self_owned,
            min_price,
            price,
            allowed_flags,
            granted_flags,
            use_code,
            valid_from,
            valid_until,
            payee_is_musician,
            false,
        )
        .is_err()
        {
            return;
        }
        let Ok((next_total, next_count)) = accumulate_payout(total, paid_count, self_owned, price)
        else {
            return;
        };
        if self_owned {
            assert!(price == 0);
            assert!(next_total == total);
            assert!(next_count == paid_count);
        } else {
            exact_sum += i128::from(price);
            assert!(next_count == paid_count + 1);
        }
        total = next_total;
        paid_count = next_count;
    }

    if finalize_payouts(paid_count, total).is_ok() {
        assert!(paid_count >= 1 && paid_count <= 3);
        assert!(total > 0);
        assert!(i128::from(total) == exact_sum);
    }
}

#[kani::proof]
fn self_owned_paid_count_equivalence() {
    let mut total = 0u64;
    let mut paid_count = 0u8;

    for _ in 0..3 {
        let self_owned: bool = kani::any();
        let min_price: u64 = kani::any();
        let price: u64 = kani::any();
        let allowed_flags: u16 = kani::any();
        let granted_flags: u16 = kani::any();
        let use_code: u8 = kani::any();
        let valid_from: u64 = kani::any();
        let valid_until: u64 = kani::any();
        let payee_is_musician: bool = kani::any();

        let valid = validate_item_terms_bounds(
            self_owned,
            min_price,
            price,
            allowed_flags,
            granted_flags,
            use_code,
            valid_from,
            valid_until,
            payee_is_musician,
            true,
        );
        if self_owned && price != 0 {
            assert!(err_is(valid, "INVALID_ITEMS"));
            return;
        }
        if !self_owned && (min_price == 0 || price < min_price) {
            assert!(err_is(valid, "INVALID_ITEMS"));
            return;
        }
        if valid.is_err() {
            return;
        }
        let Ok((next_total, next_count)) = accumulate_payout(total, paid_count, self_owned, price)
        else {
            return;
        };
        total = next_total;
        paid_count = next_count;
    }

    assert!((paid_count == 0) == (total == 0));
    assert!(finalize_payouts(paid_count, total).is_err() == (total == 0));
}

#[kani::proof]
fn fee_and_bounds_overflow_safety() {
    let total: u64 = kani::any();
    let paid_count: u8 = kani::any();
    let self_owned: bool = kani::any();
    let price: u64 = kani::any();

    let result = accumulate_payout(total, paid_count, self_owned, price);
    if self_owned {
        assert!(matches!(result, Ok((t, c)) if t == total && c == paid_count));
        return;
    }
    let exact_total = u128::from(total) + u128::from(price);
    if paid_count == u8::MAX {
        assert!(err_is(result, "INVALID_ITEMS"));
    } else if exact_total > u128::from(u64::MAX) {
        assert!(err_is(result, "PRICE_OVERFLOW"));
    } else {
        let Ok((next_total, next_count)) = result else {
            panic!("valid payout accumulation must succeed");
        };
        assert!(u128::from(next_total) == exact_total);
        assert!(next_count == paid_count + 1);
    }
}

#[kani::proof]
fn private_offer_and_flag_boundaries() {
    let self_owned: bool = kani::any();
    let min_price: u64 = kani::any();
    let price: u64 = kani::any();
    let allowed_flags: u16 = kani::any();
    let granted_flags: u16 = kani::any();
    let use_code: u8 = kani::any();
    let valid_from: u64 = kani::any();
    let valid_until: u64 = kani::any();
    let payee_is_musician: bool = kani::any();
    let multi: bool = kani::any();

    let res = validate_item_terms_bounds(
        self_owned,
        min_price,
        price,
        allowed_flags,
        granted_flags,
        use_code,
        valid_from,
        valid_until,
        payee_is_musician,
        multi,
    );
    let max_allowed = if multi { 2047 } else { 255 };
    let expected_ok = (!self_owned || price == 0)
        && (self_owned || (min_price > 0 && price >= min_price))
        && allowed_flags <= max_allowed
        && (allowed_flags & 1024 == 0
            || (!self_owned
                && price == min_price
                && granted_flags == (allowed_flags & 1023)
                && payee_is_musician))
        && (granted_flags & !allowed_flags == 0)
        && use_code == 1
        && valid_from < valid_until;
    assert!(res.is_ok() == expected_ok);
}
