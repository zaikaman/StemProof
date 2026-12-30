use crate::{Error, settle::replay_decision};

#[kani::proof]
fn order_id_replay_rejection() {
    let prior: Option<([u8; 32], [u8; 32], [u8; 32])> = kani::any();
    let incoming_payer: [u8; 32] = kani::any();
    let incoming_order_id: [u8; 32] = kani::any();
    let incoming_digest: [u8; 32] = kani::any();

    if let Some((prior_payer, prior_order_id, prior_digest)) = prior
        && prior_payer == incoming_payer
        && prior_order_id == incoming_order_id
    {
        let err = replay_decision(prior_digest == incoming_digest);
        if prior_digest == incoming_digest {
            assert_eq!(err, Error::AlreadySettled);
        } else {
            assert_eq!(err, Error::OrderConflict);
        }
        assert_ne!(err, Error::InvalidItems);
    }
}
