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




/**
 * Contract executable used for creating a new contract and used in
 * `CreateContractHostFnContext`.
 */
export type ContractExecutable = {tag: "Wasm", values: readonly [Buffer]} | {tag: "ExternalRef", values: readonly [ContractExecutableRef]};


/**
 * Executable referenced via a persistent storage entry owned by a contract,
 * either this contract or another contract.
 * 
 * The persistent storage entry owned by the `owner` has the `tag` as its key.
 */
export interface ContractExecutableRef {
  owner: string;
  tag: string;
}

/**
 * Context of a single authorized call performed by an address.
 * 
 * Custom account contracts that implement `__check_auth` special function
 * receive a list of `Context` values corresponding to all the calls that
 * need to be authorized.
 */
export type Context = {tag: "Contract", values: readonly [ContractContext]} | {tag: "CreateContractHostFn", values: readonly [CreateContractHostFnContext]} | {tag: "CreateContractWithCtorHostFn", values: readonly [CreateContractWithConstructorHostFnContext]};


/**
 * Authorization context of a single contract call.
 * 
 * This struct corresponds to a `require_auth_for_args` call for an address
 * from `contract` function with `fn_name` name and `args` arguments.
 */
export interface ContractContext {
  args: Array<any>;
  contract: string;
  fn_name: string;
}


/**
 * Authorization context for `create_contract` host function that creates a
 * new contract on behalf of authorizer address.
 */
export interface CreateContractHostFnContext {
  executable: ContractExecutable;
  salt: Buffer;
}


/**
 * Authorization context for `create_contract` host function that creates a
 * new contract on behalf of authorizer address.
 * This is the same as `CreateContractHostFnContext`, but also has
 * contract constructor arguments.
 */
export interface CreateContractWithConstructorHostFnContext {
  constructor_args: Array<any>;
  executable: ContractExecutable;
  salt: Buffer;
}


export interface BudgetPolicy {
  cap: i128;
  max_per_order: i128;
  spent: i128;
}


export interface CampaignInfo {
  campaign_id: Buffer;
  credential_id: Buffer;
  expires_at: u64;
  root_passkey: Buffer;
}


export interface DelegateGrant {
  active: boolean;
  cap: i128;
  expires_at: u64;
  max_per_order: i128;
  nonce: u64;
  require_human_for_private: boolean;
  required_rights_mask: u32;
  role: u32;
  spent: i128;
}

export type AccountSignatures = {tag: "Passkey", values: readonly [WebAuthnSignature]} | {tag: "Delegate", values: readonly [DelegateSignature]};


export interface DelegateSignature {
  delegate_pubkey: Buffer;
  nonce: u64;
  signature: Buffer;
}

export const SmartAccountError = {
  1: {message:"NotInitialized"},
  2: {message:"AlreadyInitialized"},
  3: {message:"InvalidRootPasskey"},
  4: {message:"InvalidAuth"},
  5: {message:"AccountExpired"},
  6: {message:"UnsupportedContext"},
  7: {message:"ContractNotAllowed"},
  8: {message:"DelegateNotFound"},
  9: {message:"DelegateRevoked"},
  10: {message:"DelegateExpired"},
  11: {message:"ChallengeReplayed"},
  12: {message:"BudgetExceeded"},
  13: {message:"OrderCapExceeded"},
  14: {message:"RightsMaskMismatch"},
  15: {message:"HumanApprovalRequired"},
  16: {message:"InvalidBudget"},
  17: {message:"InvalidDelegate"},
  18: {message:"MissingBudget"}
}


export interface WebAuthnSignature {
  authenticator_data: Buffer;
  challenge_nonce: Buffer;
  client_data_json: Buffer;
  signature: Buffer;
}



export interface Client {
  /**
   * Construct and simulate a get_budget transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_budget: ({asset}: {asset: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<BudgetPolicy>>>

  /**
   * Construct and simulate a add_delegate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  add_delegate: ({delegate_pubkey, grant}: {delegate_pubkey: Buffer, grant: DelegateGrant}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_delegate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_delegate: ({delegate_pubkey}: {delegate_pubkey: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<DelegateGrant>>>

  /**
   * Construct and simulate a revoke_delegate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  revoke_delegate: ({delegate_pubkey}: {delegate_pubkey: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_campaign_info transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_campaign_info: (options?: MethodOptions) => Promise<AssembledTransaction<Result<CampaignInfo>>>

  /**
   * Construct and simulate a is_contract_allowed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_contract_allowed: ({contract}: {contract: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {root_passkey, credential_id, campaign_id, expires_at, allowed_contracts, budgets, relying_party}: {root_passkey: Buffer, credential_id: Buffer, campaign_id: Buffer, expires_at: u64, allowed_contracts: Array<string>, budgets: Array<readonly [string, BudgetPolicy]>, relying_party: readonly [Buffer, Buffer]},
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
    return ContractClient.deploy({root_passkey, credential_id, campaign_id, expires_at, allowed_contracts, budgets, relying_party}, options)
  }
  constructor(options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAAAAAAAKZ2V0X2J1ZGdldAAAAAAAAQAAAAAAAAAFYXNzZXQAAAAAAAATAAAAAQAAA+gAAAfQAAAADEJ1ZGdldFBvbGljeQ==",
        "AAAAAAAAAAAAAAAMX19jaGVja19hdXRoAAAAAwAAAAAAAAARc2lnbmF0dXJlX3BheWxvYWQAAAAAAAPuAAAAIAAAAAAAAAAKc2lnbmF0dXJlcwAAAAAH0AAAABFBY2NvdW50U2lnbmF0dXJlcwAAAAAAAAAAAAANYXV0aF9jb250ZXh0cwAAAAAAA+oAAAfQAAAAB0NvbnRleHQAAAAAAQAAA+kAAAACAAAH0AAAABFTbWFydEFjY291bnRFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAMYWRkX2RlbGVnYXRlAAAAAgAAAAAAAAAPZGVsZWdhdGVfcHVia2V5AAAAA+4AAAAgAAAAAAAAAAVncmFudAAAAAAAB9AAAAANRGVsZWdhdGVHcmFudAAAAAAAAAEAAAPpAAAAAgAAB9AAAAARU21hcnRBY2NvdW50RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAMZ2V0X2RlbGVnYXRlAAAAAQAAAAAAAAAPZGVsZWdhdGVfcHVia2V5AAAAA+4AAAAgAAAAAQAAA+gAAAfQAAAADURlbGVnYXRlR3JhbnQAAAA=",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAcAAAAAAAAADHJvb3RfcGFzc2tleQAAA+4AAABBAAAAAAAAAA1jcmVkZW50aWFsX2lkAAAAAAAADgAAAAAAAAALY2FtcGFpZ25faWQAAAAD7gAAACAAAAAAAAAACmV4cGlyZXNfYXQAAAAAAAYAAAAAAAAAEWFsbG93ZWRfY29udHJhY3RzAAAAAAAD6gAAABMAAAAAAAAAB2J1ZGdldHMAAAAD6gAAA+0AAAACAAAAEwAAB9AAAAAMQnVkZ2V0UG9saWN5AAAAAAAAAA1yZWx5aW5nX3BhcnR5AAAAAAAD7QAAAAIAAAPuAAAAIAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAABFTbWFydEFjY291bnRFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAPcmV2b2tlX2RlbGVnYXRlAAAAAAEAAAAAAAAAD2RlbGVnYXRlX3B1YmtleQAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAARU21hcnRBY2NvdW50RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAARZ2V0X2NhbXBhaWduX2luZm8AAAAAAAAAAAAAAQAAA+kAAAfQAAAADENhbXBhaWduSW5mbwAAB9AAAAARU21hcnRBY2NvdW50RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAATaXNfY29udHJhY3RfYWxsb3dlZAAAAAABAAAAAAAAAAhjb250cmFjdAAAABMAAAABAAAAAQ==",
        "AAAAAgAAAF9Db250cmFjdCBleGVjdXRhYmxlIHVzZWQgZm9yIGNyZWF0aW5nIGEgbmV3IGNvbnRyYWN0IGFuZCB1c2VkIGluCmBDcmVhdGVDb250cmFjdEhvc3RGbkNvbnRleHRgLgAAAAAAAAAAEkNvbnRyYWN0RXhlY3V0YWJsZQAAAAAAAgAAAAEAAAB4RXhlY3V0YWJsZSBzcGVjaWZpZWQgYnkgdGhlIGNvbnRyYWN0IGluc3RhbmNlIGFzIGEgc3BlY2lmaWMgV2FzbSBjb250cmFjdCBjb2RlIGVudHJ5IGlkZW50aWZpZWQgYnkgaXRzIFdhc20gc2hhMjU2IGhhc2guAAAABFdhc20AAAABAAAD7gAAACAAAAABAAAAX0V4ZWN1dGFibGUgcmVmZXJlbmNlIHZpYSBhIHBlcnNpc3RlbnQgc3RvcmFnZSBlbnRyeSBvd25lZCBieSB0aGlzIGNvbnRyYWN0IG9yIGFub3RoZXIgY29udHJhY3QuAAAAAAtFeHRlcm5hbFJlZgAAAAABAAAH0AAAABVDb250cmFjdEV4ZWN1dGFibGVSZWYAAAA=",
        "AAAAAQAAAMBFeGVjdXRhYmxlIHJlZmVyZW5jZWQgdmlhIGEgcGVyc2lzdGVudCBzdG9yYWdlIGVudHJ5IG93bmVkIGJ5IGEgY29udHJhY3QsCmVpdGhlciB0aGlzIGNvbnRyYWN0IG9yIGFub3RoZXIgY29udHJhY3QuCgpUaGUgcGVyc2lzdGVudCBzdG9yYWdlIGVudHJ5IG93bmVkIGJ5IHRoZSBgb3duZXJgIGhhcyB0aGUgYHRhZ2AgYXMgaXRzIGtleS4AAAAAAAAAFUNvbnRyYWN0RXhlY3V0YWJsZVJlZgAAAAAAAAIAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAADdGFnAAAAABA=",
        "AAAAAgAAAONDb250ZXh0IG9mIGEgc2luZ2xlIGF1dGhvcml6ZWQgY2FsbCBwZXJmb3JtZWQgYnkgYW4gYWRkcmVzcy4KCkN1c3RvbSBhY2NvdW50IGNvbnRyYWN0cyB0aGF0IGltcGxlbWVudCBgX19jaGVja19hdXRoYCBzcGVjaWFsIGZ1bmN0aW9uCnJlY2VpdmUgYSBsaXN0IG9mIGBDb250ZXh0YCB2YWx1ZXMgY29ycmVzcG9uZGluZyB0byBhbGwgdGhlIGNhbGxzIHRoYXQKbmVlZCB0byBiZSBhdXRob3JpemVkLgAAAAAAAAAAB0NvbnRleHQAAAAAAwAAAAEAAAAUQ29udHJhY3QgaW52b2NhdGlvbi4AAAAIQ29udHJhY3QAAAABAAAH0AAAAA9Db250cmFjdENvbnRleHQAAAAAAQAAAD1Db250cmFjdCB0aGF0IGhhcyBhIGNvbnN0cnVjdG9yIHdpdGggbm8gYXJndW1lbnRzIGlzIGNyZWF0ZWQuAAAAAAAAFENyZWF0ZUNvbnRyYWN0SG9zdEZuAAAAAQAAB9AAAAAbQ3JlYXRlQ29udHJhY3RIb3N0Rm5Db250ZXh0AAAAAAEAAABEQ29udHJhY3QgdGhhdCBoYXMgYSBjb25zdHJ1Y3RvciB3aXRoIDEgb3IgbW9yZSBhcmd1bWVudHMgaXMgY3JlYXRlZC4AAAAcQ3JlYXRlQ29udHJhY3RXaXRoQ3Rvckhvc3RGbgAAAAEAAAfQAAAAKkNyZWF0ZUNvbnRyYWN0V2l0aENvbnN0cnVjdG9ySG9zdEZuQ29udGV4dAAA",
        "AAAAAQAAAL1BdXRob3JpemF0aW9uIGNvbnRleHQgb2YgYSBzaW5nbGUgY29udHJhY3QgY2FsbC4KClRoaXMgc3RydWN0IGNvcnJlc3BvbmRzIHRvIGEgYHJlcXVpcmVfYXV0aF9mb3JfYXJnc2AgY2FsbCBmb3IgYW4gYWRkcmVzcwpmcm9tIGBjb250cmFjdGAgZnVuY3Rpb24gd2l0aCBgZm5fbmFtZWAgbmFtZSBhbmQgYGFyZ3NgIGFyZ3VtZW50cy4AAAAAAAAAAAAAD0NvbnRyYWN0Q29udGV4dAAAAAADAAAAAAAAAARhcmdzAAAD6gAAAAAAAAAAAAAACGNvbnRyYWN0AAAAEwAAAAAAAAAHZm5fbmFtZQAAAAAR",
        "AAAAAQAAAHZBdXRob3JpemF0aW9uIGNvbnRleHQgZm9yIGBjcmVhdGVfY29udHJhY3RgIGhvc3QgZnVuY3Rpb24gdGhhdCBjcmVhdGVzIGEKbmV3IGNvbnRyYWN0IG9uIGJlaGFsZiBvZiBhdXRob3JpemVyIGFkZHJlc3MuAAAAAAAAAAAAG0NyZWF0ZUNvbnRyYWN0SG9zdEZuQ29udGV4dAAAAAACAAAAAAAAAApleGVjdXRhYmxlAAAAAAfQAAAAEkNvbnRyYWN0RXhlY3V0YWJsZQAAAAAAAAAAAARzYWx0AAAD7gAAACA=",
        "AAAAAQAAANZBdXRob3JpemF0aW9uIGNvbnRleHQgZm9yIGBjcmVhdGVfY29udHJhY3RgIGhvc3QgZnVuY3Rpb24gdGhhdCBjcmVhdGVzIGEKbmV3IGNvbnRyYWN0IG9uIGJlaGFsZiBvZiBhdXRob3JpemVyIGFkZHJlc3MuClRoaXMgaXMgdGhlIHNhbWUgYXMgYENyZWF0ZUNvbnRyYWN0SG9zdEZuQ29udGV4dGAsIGJ1dCBhbHNvIGhhcwpjb250cmFjdCBjb25zdHJ1Y3RvciBhcmd1bWVudHMuAAAAAAAAAAAAKkNyZWF0ZUNvbnRyYWN0V2l0aENvbnN0cnVjdG9ySG9zdEZuQ29udGV4dAAAAAAAAwAAAAAAAAAQY29uc3RydWN0b3JfYXJncwAAA+oAAAAAAAAAAAAAAApleGVjdXRhYmxlAAAAAAfQAAAAEkNvbnRyYWN0RXhlY3V0YWJsZQAAAAAAAAAAAARzYWx0AAAD7gAAACA=",
        "AAAAAQAAAAAAAAAAAAAADEJ1ZGdldFBvbGljeQAAAAMAAAAAAAAAA2NhcAAAAAALAAAAAAAAAA1tYXhfcGVyX29yZGVyAAAAAAAACwAAAAAAAAAFc3BlbnQAAAAAAAAL",
        "AAAAAQAAAAAAAAAAAAAADENhbXBhaWduSW5mbwAAAAQAAAAAAAAAC2NhbXBhaWduX2lkAAAAA+4AAAAgAAAAAAAAAA1jcmVkZW50aWFsX2lkAAAAAAAADgAAAAAAAAAKZXhwaXJlc19hdAAAAAAABgAAAAAAAAAMcm9vdF9wYXNza2V5AAAD7gAAAEE=",
        "AAAAAQAAAAAAAAAAAAAADURlbGVnYXRlR3JhbnQAAAAAAAAJAAAAAAAAAAZhY3RpdmUAAAAAAAEAAAAAAAAAA2NhcAAAAAALAAAAAAAAAApleHBpcmVzX2F0AAAAAAAGAAAAAAAAAA1tYXhfcGVyX29yZGVyAAAAAAAACwAAAAAAAAAFbm9uY2UAAAAAAAAGAAAAAAAAABlyZXF1aXJlX2h1bWFuX2Zvcl9wcml2YXRlAAAAAAAAAQAAAAAAAAAUcmVxdWlyZWRfcmlnaHRzX21hc2sAAAAEAAAAAAAAAARyb2xlAAAABAAAAAAAAAAFc3BlbnQAAAAAAAAL",
        "AAAAAgAAAAAAAAAAAAAAEUFjY291bnRTaWduYXR1cmVzAAAAAAAAAgAAAAEAAAAAAAAAB1Bhc3NrZXkAAAAAAQAAB9AAAAARV2ViQXV0aG5TaWduYXR1cmUAAAAAAAABAAAAAAAAAAhEZWxlZ2F0ZQAAAAEAAAfQAAAAEURlbGVnYXRlU2lnbmF0dXJlAAAA",
        "AAAAAQAAAAAAAAAAAAAAEURlbGVnYXRlU2lnbmF0dXJlAAAAAAAAAwAAAAAAAAAPZGVsZWdhdGVfcHVia2V5AAAAA+4AAAAgAAAAAAAAAAVub25jZQAAAAAAAAYAAAAAAAAACXNpZ25hdHVyZQAAAAAAA+4AAABA",
        "AAAABAAAAAAAAAAAAAAAEVNtYXJ0QWNjb3VudEVycm9yAAAAAAAAEgAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAAAEAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAAgAAAAAAAAASSW52YWxpZFJvb3RQYXNza2V5AAAAAAADAAAAAAAAAAtJbnZhbGlkQXV0aAAAAAAEAAAAAAAAAA5BY2NvdW50RXhwaXJlZAAAAAAABQAAAAAAAAASVW5zdXBwb3J0ZWRDb250ZXh0AAAAAAAGAAAAAAAAABJDb250cmFjdE5vdEFsbG93ZWQAAAAAAAcAAAAAAAAAEERlbGVnYXRlTm90Rm91bmQAAAAIAAAAAAAAAA9EZWxlZ2F0ZVJldm9rZWQAAAAACQAAAAAAAAAPRGVsZWdhdGVFeHBpcmVkAAAAAAoAAAAAAAAAEUNoYWxsZW5nZVJlcGxheWVkAAAAAAAACwAAAAAAAAAOQnVkZ2V0RXhjZWVkZWQAAAAAAAwAAAAAAAAAEE9yZGVyQ2FwRXhjZWVkZWQAAAANAAAAAAAAABJSaWdodHNNYXNrTWlzbWF0Y2gAAAAAAA4AAAAAAAAAFUh1bWFuQXBwcm92YWxSZXF1aXJlZAAAAAAAAA8AAAAAAAAADUludmFsaWRCdWRnZXQAAAAAAAAQAAAAAAAAAA9JbnZhbGlkRGVsZWdhdGUAAAAAEQAAAAAAAAANTWlzc2luZ0J1ZGdldAAAAAAAABI=",
        "AAAAAQAAAAAAAAAAAAAAEVdlYkF1dGhuU2lnbmF0dXJlAAAAAAAABAAAAAAAAAASYXV0aGVudGljYXRvcl9kYXRhAAAAAAAOAAAAAAAAAA9jaGFsbGVuZ2Vfbm9uY2UAAAAD7gAAACAAAAAAAAAAEGNsaWVudF9kYXRhX2pzb24AAAAOAAAAAAAAAAlzaWduYXR1cmUAAAAAAAPuAAAAQA==",
        "AAAABQAAAAAAAAAAAAAADURlbGVnYXRlQWRkZWQAAAAAAAABAAAADmRlbGVnYXRlX2FkZGVkAAAAAAACAAAAAAAAAAhkZWxlZ2F0ZQAAA+4AAAAgAAAAAQAAAAAAAAAEcm9sZQAAAAQAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAD0RlbGVnYXRlUmV2b2tlZAAAAAABAAAAEGRlbGVnYXRlX3Jldm9rZWQAAAACAAAAAAAAAAhkZWxlZ2F0ZQAAA+4AAAAgAAAAAQAAAAAAAAAGYWN0aXZlAAAAAAABAAAAAAAAAAI=" ]),
      options
    )
  }
  public readonly fromJSON = {
    get_budget: this.txFromJSON<Option<BudgetPolicy>>,
        add_delegate: this.txFromJSON<Result<void>>,
        get_delegate: this.txFromJSON<Option<DelegateGrant>>,
        revoke_delegate: this.txFromJSON<Result<void>>,
        get_campaign_info: this.txFromJSON<Result<CampaignInfo>>,
        is_contract_allowed: this.txFromJSON<boolean>
  }
}
