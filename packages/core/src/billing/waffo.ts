import { verifyWebhook, WaffoPancake } from '@waffo/pancake-ts';
import type { Product } from '../site';
import {
  type CheckoutFact,
  type CheckoutRequest,
  type PaymentProvider,
  WebhookSignatureError,
} from './provider';

interface WaffoOptions {
  merchantId?: string;
  privateKey?: string;
  storeId?: string;
  productId?: string;
  mode?: 'test' | 'prod';
  products: readonly Product[];
  client?: WaffoPancake;
}

interface Order {
  id: string;
  status: string;
  orderMerchantExternalId: string;
  metadata: { orderId?: string; userId?: string; productId?: string } | null;
  onetimeProduct: { id: string } | null;
}

interface Payment {
  id: string;
  orderId: string;
  status: string;
  refundStatus: string | null;
  createdAt: string;
  snapshotAmountDetails: { subtotal: string; total: string; currency: string } | null;
}

interface Refund {
  status: string;
  pspAmountDetails: { amount: string; currency: string } | null;
}

function usdCents(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('Invalid Waffo USD amount');
  const [whole, fraction = ''] = value.split('.');
  const cents = 100 * Number(whole) + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw new Error('Waffo amount is too large');
  return cents;
}

/** Waffo one-time checkout uses the merchant order ID, which survives hosted checkout session replacement. */
export class WaffoProvider implements PaymentProvider {
  readonly name = 'waffo';
  private sdk?: WaffoPancake;

  constructor(private readonly options: WaffoOptions) {}

  private client(): WaffoPancake {
    const { merchantId, privateKey, mode } = this.options;
    if (!merchantId || !privateKey || !mode) throw new Error('Waffo billing is not configured');
    if (this.options.client) return this.options.client;
    this.sdk ??= new WaffoPancake({ merchantId, privateKey });
    return this.sdk;
  }

  async createCustomer(user: { id: string }): Promise<string> {
    return user.id;
  }

  async createCheckout(request: CheckoutRequest) {
    const { productId, products } = this.options;
    if (
      !productId ||
      products.length !== 1 ||
      products[0]?.id !== request.product.id ||
      request.product.kind !== 'credits' ||
      request.product.price.currency.toLowerCase() !== 'usd'
    ) {
      throw new Error('Waffo product is not configured');
    }
    const session = await this.client().checkout.createSession(
      {
        productId,
        currency: 'USD',
        orderMerchantExternalId: request.orderId,
        successUrl: request.successUrl,
        metadata: { orderId: request.orderId, userId: request.userId, productId: request.product.id },
      },
      { idempotencyKey: request.orderId },
    );
    if (!session.checkoutUrl.startsWith('https://')) throw new Error('Invalid Waffo checkout URL');
    return { url: session.checkoutUrl, checkoutRef: request.orderId };
  }

  async parseWebhook(request: Request) {
    const mode = this.options.mode;
    const signature = request.headers.get('x-waffo-signature');
    if (!mode || !signature) throw new WebhookSignatureError();
    const body = await request.text();
    if (body.length > 65536) throw new WebhookSignatureError();
    let event: ReturnType<typeof verifyWebhook<{ orderMerchantExternalId?: string }>>;
    try {
      event = verifyWebhook(body, signature, { environment: mode });
    } catch {
      throw new WebhookSignatureError();
    }
    const ref = event.data.orderMerchantExternalId;
    const supported = event.eventType === 'order.completed' || event.eventType === 'refund.succeeded';
    if (supported && !ref) throw new Error('Missing merchant order reference');
    return {
      eventId: event.eventId,
      type: event.eventType,
      target: supported && ref ? { kind: 'checkout' as const, ref } : null,
    };
  }

  private async query<T>(query: string, variables: Record<string, string>): Promise<T> {
    const result = await this.client().graphql.query<T>({ query, variables });
    if (!result.data || result.errors?.length) throw new Error('Waffo reconciliation query failed');
    return result.data;
  }

  async fetchCheckout(ref: string): Promise<CheckoutFact> {
    const { storeId, productId, products } = this.options;
    if (!storeId || !productId) throw new Error('Waffo store is not configured');
    const fetchedAt = Date.now();
    const data = await this.query<{ onetimeOrders: Order[]; payments: Payment[] }>(
      `query ($storeId: String!, $ref: String!) {
        onetimeOrders(storeId: $storeId, filter: { orderMerchantExternalId: { eq: $ref } }, limit: 2) {
          id status orderMerchantExternalId metadata onetimeProduct { id }
        }
        payments(filter: { orderMerchantExternalId: { eq: $ref } }, limit: 10) {
          id orderId status refundStatus createdAt snapshotAmountDetails { subtotal total currency }
        }
      }`,
      { storeId, ref },
    );
    const empty = { orderId: ref, payment: null, subscription: null };
    if (data.onetimeOrders.length > 1) throw new Error('Duplicate Waffo merchant order reference');
    const order = data.onetimeOrders[0];
    if (order?.status !== 'completed') return empty;
    const meta = order.metadata;
    const product = products.find((entry) => entry.id === meta?.productId);
    if (
      order.orderMerchantExternalId !== ref ||
      order.onetimeProduct?.id !== productId ||
      meta?.orderId !== ref ||
      !meta.userId ||
      product?.kind !== 'credits'
    ) {
      throw new Error('Waffo order does not match the local product');
    }
    const paid = data.payments.filter((entry) => entry.orderId === order.id && entry.status === 'succeeded');
    const [payment] = paid;
    if (!payment || paid.length !== 1) throw new Error('Waffo payment is not available or is ambiguous');
    const amount = payment.snapshotAmountDetails;
    if (
      amount?.currency.toLowerCase() !== 'usd' ||
      usdCents(String(amount.subtotal)) !== product.price.amount
    )
      throw new Error('Waffo price does not match the local product');
    const cents = usdCents(String(amount.total));
    const refundData = await this.query<{ refunds: Refund[] }>(
      `query ($paymentId: String!) {
        refunds(filter: { paymentId: { eq: $paymentId } }) { status pspAmountDetails { amount currency } }
      }`,
      { paymentId: payment.id },
    );
    const refunded = refundData.refunds
      .filter((entry) => entry.status === 'succeeded')
      .reduce((sum, entry) => {
        if (entry.pspAmountDetails?.currency.toLowerCase() !== 'usd')
          throw new Error('Missing Waffo refund amount');
        return sum + usdCents(String(entry.pspAmountDetails.amount));
      }, 0);
    return {
      ...empty,
      payment: {
        provider: this.name,
        paymentRef: payment.id,
        chargeRef: null,
        paid: true,
        amount: cents,
        currency: 'usd',
        amountRefunded: Math.min(refunded, cents),
        dispute: null,
        metadataTrusted: false,
        userId: meta.userId,
        productId: product.id,
        orderId: ref,
        subscriptionRef: null,
        periodStart: null,
        periodEnd: null,
        paidAt: Date.parse(payment.createdAt) || null,
        fetchedAt,
      },
    };
  }

  async receiptUrl(paymentRef: string) {
    const { payment } = await this.query<{ payment: { invoiceToken: string | null } | null }>(
      'query ($id: String!) { payment(id: $id) { invoiceToken } }',
      { id: paymentRef },
    );
    if (!payment?.invoiceToken) return null;
    return `https://pancake.waffo.ai/invoice/${encodeURIComponent(paymentRef)}?token=${encodeURIComponent(payment.invoiceToken)}`;
  }

  async fetchPayment() {
    return null;
  }
  async fetchPaymentByCharge() {
    return null;
  }
  async fetchSubscription() {
    return null;
  }
  async portalUrl(): Promise<string> {
    throw new Error('Waffo one-time packs do not have a subscription portal');
  }
}
