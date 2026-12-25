use externalize_core::Network;
use sha2::{Digest, Sha256};
use stellar_xdr::{
    Asset, ContractIdPreimage, HashIdPreimage, HashIdPreimageContractId, Limits, WriteXdr,
};
use stemproof_package::scalars::Address;

#[test]
fn network_registry_matches_rust_xdr() {
    for (passphrase, expected_id, expected_sac) in [
        (
            Network::TESTNET,
            "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472",
            "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        ),
        (
            Network::PUBLIC,
            "7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979",
            "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
        ),
    ] {
        let id = Network::new(passphrase).id();
        assert_eq!(hex::encode(id), expected_id);
        let preimage = HashIdPreimage::ContractId(HashIdPreimageContractId {
            network_id: stellar_xdr::Hash(id),
            contract_id_preimage: ContractIdPreimage::Asset(Asset::Native),
        });
        let bytes = preimage.to_xdr(Limits::none()).unwrap();
        let sac = Address::<true>(Sha256::digest(bytes).into());
        assert_eq!(serde_json::to_value(sac).unwrap(), expected_sac);
    }
}
