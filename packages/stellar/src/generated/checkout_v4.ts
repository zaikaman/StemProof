import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  type ClientOptions as ContractClientOptions,
  type MethodOptions,
  type Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}






export interface StandingItemV4 {
  agreement_digest: Buffer;
  allowed_flags: u32;
  grant_signature: Buffer;
  granted_flags: u32;
  inline_pq_index: Option<u32>;
  min_price: u64;
  musician: Buffer;
  payee: string;
  payee_mux_id: Option<u64>;
  pq_key_id: Option<Buffer>;
  pq_sig: Option<Buffer>;
  price: u64;
  slot: u32;
  source: Buffer;
  terms: Buffer;
  use_code: u32;
  valid_from: u64;
  valid_until: u64;
  wallet_pq_binding_sig: Option<Buffer>;
}



export const Errors = {
  1: {message:"Unauthorized"},
  2: {message:"InvalidItems"},
  3: {message:"Expired"},
  4: {message:"InvalidGrant"},
  5: {message:"AlreadySettled"},
  6: {message:"OrderConflict"},
  7: {message:"TransferFailed"},
  8: {message:"PriceTooLow"},
  9: {message:"PermissionExceeded"},
  10: {message:"NotYetValid"},
  11: {message:"AssetNotAllowed"},
  12: {message:"InvalidPayeeTarget"},
  13: {message:"PqKeyNotFound"},
  14: {message:"PqKeyMismatch"},
  15: {message:"PqSignatureInvalid"}
}


export interface Marker {
  digest: Buffer;
  ledger: u32;
}


export interface StandingItem {
  agreement_digest: Buffer;
  allowed_flags: u32;
  grant_signature: Buffer;
  granted_flags: u32;
  min_price: u64;
  musician: Buffer;
  payee: string;
  price: u64;
  slot: u32;
  source: Buffer;
  terms: Buffer;
  use_code: u32;
  valid_from: u64;
  valid_until: u64;
}

export interface Client {
  /**
   * Construct and simulate a settled transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  settled: ({payer, order_id}: {payer: string, order_id: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Marker>>>

  /**
   * Construct and simulate a checkout transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  checkout: ({payer, order_id, items}: {payer: string, order_id: Buffer, items: Array<StandingItem>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Buffer>>>

  /**
   * Construct and simulate a get_pq_key transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_pq_key: ({owner, key_id}: {owner: string, key_id: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Buffer>>>

  /**
   * Construct and simulate a checkout_v4 transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  checkout_v4: ({payer, order_id, asset, settlement_mode, items, inline_pq_keys, confidential_payload, zk_proof}: {payer: string, order_id: Buffer, asset: string, settlement_mode: u32, items: Array<StandingItemV4>, inline_pq_keys: Array<Buffer>, confidential_payload: Option<Buffer>, zk_proof: Option<Buffer>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Buffer>>>

  /**
   * Construct and simulate a register_pq_key transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  register_pq_key: ({owner, pk, pop_sig}: {owner: string, pk: Buffer, pop_sig: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Buffer>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {native_sac, usdc_sac}: {native_sac: string, usdc_sac: string},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({native_sac, usdc_sac}, options)
  }
  constructor(options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAAAAAAAHc2V0dGxlZAAAAAACAAAAAAAAAAVwYXllcgAAAAAAABMAAAAAAAAACG9yZGVyX2lkAAAD7gAAACAAAAABAAAD6AAAB9AAAAAGTWFya2VyAAA=",
        "AAAAAAAAAAAAAAAIY2hlY2tvdXQAAAADAAAAAAAAAAVwYXllcgAAAAAAABMAAAAAAAAACG9yZGVyX2lkAAAD7gAAACAAAAAAAAAABWl0ZW1zAAAAAAAD6gAAB9AAAAAMU3RhbmRpbmdJdGVtAAAAAQAAA+kAAAPuAAAAIAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAKZ2V0X3BxX2tleQAAAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAZrZXlfaWQAAAAAA+4AAAAgAAAAAQAAA+gAAAPuAAAFIA==",
        "AAAAAAAAAAAAAAALY2hlY2tvdXRfdjQAAAAACAAAAAAAAAAFcGF5ZXIAAAAAAAATAAAAAAAAAAhvcmRlcl9pZAAAA+4AAAAgAAAAAAAAAAVhc3NldAAAAAAAABMAAAAAAAAAD3NldHRsZW1lbnRfbW9kZQAAAAAEAAAAAAAAAAVpdGVtcwAAAAAAA+oAAAfQAAAADlN0YW5kaW5nSXRlbVY0AAAAAAAAAAAADmlubGluZV9wcV9rZXlzAAAAAAPqAAAD7gAABSAAAAAAAAAAFGNvbmZpZGVudGlhbF9wYXlsb2FkAAAD6AAAAA4AAAAAAAAACHprX3Byb29mAAAD6AAAAA4AAAABAAAD6QAAA+4AAAAgAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAIAAAAAAAAACm5hdGl2ZV9zYWMAAAAAABMAAAAAAAAACHVzZGNfc2FjAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAPcmVnaXN0ZXJfcHFfa2V5AAAAAAMAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAACcGsAAAAAA+4AAAUgAAAAAAAAAAdwb3Bfc2lnAAAAA+4AAAl0AAAAAQAAA+kAAAPuAAAAIAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAABQAAAAAAAAAAAAAACVNldHRsZWRWNAAAAAAAAAEAAAAKc2V0dGxlZF92NAAAAAAABQAAAAAAAAAIb3JkZXJfaWQAAAPuAAAAIAAAAAEAAAAAAAAABmRpZ2VzdAAAAAAD7gAAACAAAAAAAAAAAAAAAAVhc3NldAAAAAAAABMAAAAAAAAAAAAAAA9zZXR0bGVtZW50X21vZGUAAAAABAAAAAAAAAAAAAAADXBheWVlX211eF9pZHMAAAAAAAPqAAAD6AAAAAYAAAAAAAAAAg==",
        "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" ]),
      options
    )
  }
  public readonly fromJSON = {
    settled: this.txFromJSON<Option<Marker>>,
        checkout: this.txFromJSON<Result<Buffer>>,
        get_pq_key: this.txFromJSON<Option<Buffer>>,
        checkout_v4: this.txFromJSON<Result<Buffer>>,
        register_pq_key: this.txFromJSON<Result<Buffer>>
  }
}
