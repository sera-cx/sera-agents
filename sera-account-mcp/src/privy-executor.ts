/** Executes released tier 1 payments with Sera's Privy signer. */
import type { PrivyClient } from "@privy-io/node";
import { intentTypedDataForPrivy } from "sera-guardian";
import type { QueuedPayment } from "./deps.js";
import type { PaymentExecutor } from "./executor.js";
import type { SeraClient } from "./sera.js";

export class PrivySeraExecutor implements PaymentExecutor {
  constructor(
    private readonly privy: PrivyClient,
    private readonly sera: SeraClient,
    /** Base64 PKCS8 P-256 key of Sera's signer key quorum. Keep it in a KMS in production. */
    private readonly signerKey: string,
  ) {}

  async execute(p: QueuedPayment, walletId: string, walletAddress: string): Promise<string> {
    if (p.fromToken.toLowerCase() === p.toToken.toLowerCase()) {
      // Same-token sends are ERC-20 transfers, which need ETH for gas. Until
      // Sera offers gasless transfers, they go through the app for approval.
      throw new Error("same-token transfers are not executed automatically yet");
    }
    const config = await this.sera.config();
    const q = await this.sera.quote({
      from_token: p.fromToken,
      to_token: p.toToken,
      from_amount: p.amountRaw,
      owner_address: walletAddress,
      recipient: p.recipient,
    });
    if (q.route_params.recipient.toLowerCase() !== p.recipient.toLowerCase())
      throw new Error("quote recipient mismatch");
    if (BigInt(q.route_params.maxInputAmount) > BigInt(p.amountRaw))
      throw new Error("quote asks for more than approved");

    const auth = { authorization_private_keys: [this.signerKey] };
    const eth = this.privy.wallets().ethereum();
    const sig = await eth.signTypedData(walletId, {
      params: { typed_data: intentTypedDataForPrivy(config, q.route_params) as never },
      authorization_context: auth,
    });
    let permit: { permit_signature?: string; permit_deadline?: number } = {};
    if (q.permit) {
      const e = q.permit.eip712;
      const ps = await eth.signTypedData(walletId, {
        params: {
          typed_data: {
            domain: e.domain,
            types: e.types,
            primary_type: e.primaryType,
            message: e.message,
          },
        },
        authorization_context: auth,
      });
      permit = { permit_signature: ps.signature, permit_deadline: Number(e.message.deadline) };
    }
    const r = await this.sera.swap({ uuid: q.uuid, signature: sig.signature, ...permit });
    if (r.success === false)
      throw new Error(`Sera refused the swap: ${JSON.stringify(r).slice(0, 200)}`);
    return String(r.trade_id ?? r.tx_hash ?? q.uuid);
  }
}
