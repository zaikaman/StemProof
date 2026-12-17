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
  10: {message:"NotYetValid"}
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

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {native_sac}: {native_sac: string},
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
    return ContractClient.deploy({native_sac}, options)
  }
  constructor(options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABQAAAAAAAAAAAAAAB1NldHRsZWQAAAAAAQAAAAdzZXR0bGVkAAAAAAIAAAAAAAAACG9yZGVyX2lkAAAD7gAAACAAAAABAAAAAAAAAAZkaWdlc3QAAAAAA+4AAAAgAAAAAAAAAAA=",
        "AAAAAAAAAAAAAAAHc2V0dGxlZAAAAAACAAAAAAAAAAVwYXllcgAAAAAAABMAAAAAAAAACG9yZGVyX2lkAAAD7gAAACAAAAABAAAD6AAAB9AAAAAGTWFya2VyAAA=",
        "AAAAAAAAAAAAAAAIY2hlY2tvdXQAAAADAAAAAAAAAAVwYXllcgAAAAAAABMAAAAAAAAACG9yZGVyX2lkAAAD7gAAACAAAAAAAAAABWl0ZW1zAAAAAAAD6gAAB9AAAAAMU3RhbmRpbmdJdGVtAAAAAQAAA+kAAAPuAAAAIAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAACm5hdGl2ZV9zYWMAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAACgAAAAAAAAAMVW5hdXRob3JpemVkAAAAAQAAAAAAAAAMSW52YWxpZEl0ZW1zAAAAAgAAAAAAAAAHRXhwaXJlZAAAAAADAAAAAAAAAAxJbnZhbGlkR3JhbnQAAAAEAAAAAAAAAA5BbHJlYWR5U2V0dGxlZAAAAAAABQAAAAAAAAANT3JkZXJDb25mbGljdAAAAAAAAAYAAAAAAAAADlRyYW5zZmVyRmFpbGVkAAAAAAAHAAAAAAAAAAtQcmljZVRvb0xvdwAAAAAIAAAAAAAAABJQZXJtaXNzaW9uRXhjZWVkZWQAAAAAAAkAAAAAAAAAC05vdFlldFZhbGlkAAAAAAo=",
        "AAAAAQAAAAAAAAAAAAAABk1hcmtlcgAAAAAAAgAAAAAAAAAGZGlnZXN0AAAAAAPuAAAAIAAAAAAAAAAGbGVkZ2VyAAAAAAAE",
        "AAAAAQAAAAAAAAAAAAAADFN0YW5kaW5nSXRlbQAAAA4AAAAAAAAAEGFncmVlbWVudF9kaWdlc3QAAAPuAAAAIAAAAAAAAAANYWxsb3dlZF9mbGFncwAAAAAAAAQAAAAAAAAAD2dyYW50X3NpZ25hdHVyZQAAAAPuAAAAQAAAAAAAAAANZ3JhbnRlZF9mbGFncwAAAAAAAAQAAAAAAAAACW1pbl9wcmljZQAAAAAAAAYAAAAAAAAACG11c2ljaWFuAAAD7gAAACAAAAAAAAAABXBheWVlAAAAAAAAEwAAAAAAAAAFcHJpY2UAAAAAAAAGAAAAAAAAAARzbG90AAAABAAAAAAAAAAGc291cmNlAAAAAAPuAAAAIAAAAAAAAAAFdGVybXMAAAAAAAPuAAAAIAAAAAAAAAAIdXNlX2NvZGUAAAAEAAAAAAAAAAp2YWxpZF9mcm9tAAAAAAAGAAAAAAAAAAt2YWxpZF91bnRpbAAAAAAG" ]),
      options
    )
  }
  public readonly fromJSON = {
    settled: this.txFromJSON<Option<Marker>>,
        checkout: this.txFromJSON<Result<Buffer>>
  }
}
