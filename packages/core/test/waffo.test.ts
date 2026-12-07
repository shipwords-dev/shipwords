import type { WaffoPancake } from '@waffo/pancake-ts';
import { describe, expect, it, vi } from 'vitest';
import { WebhookSignatureError } from '../src/billing/provider';
import { WaffoProvider } from '../src/billing/waffo';
import type { CreditPackProduct } from '../src/site';

const product: CreditPackProduct = {
  id: 'studio-100',
  kind: 'credits',
  name: '100 Studio Images',
  price: { amount: 1900, currency: 'usd' },
  credits: 100,
  expiresDays: null,
};

const ref = 'ord_test';

function fixture() {
  const order = {
    id: 'ORD_case',
    status: 'completed',
    orderMerchantExternalId: ref,
    metadata: { orderId: ref, userId: 'user_1', productId: product.id },
    onetimeProduct: { id: 'PROD_case' },
  };
  const payment = {
    id: 'PAY_case',
    orderId: order.id,
    status: 'succeeded',
    createdAt: '2026-12-07T10:00:00Z',
    snapshotAmountDetails: { subtotal: '19.00', total: '20.90', currency: 'USD' },
  };
  const refunds = [
    { status: 'succeeded', pspAmountDetails: { amount: '4.18', currency: 'USD' } },
    { status: 'failed', pspAmountDetails: { amount: '1.00', currency: 'USD' } },
  ];
  const query = vi.fn(async ({ variables }: { variables: Record<string, string> }) => ({
    data: variables.paymentId ? { refunds } : { onetimeOrders: [order], payments: [payment] },
  }));
  const createSession = vi.fn(async () => ({ checkoutUrl: 'https://checkout.example/test' }));
  const provider = new WaffoProvider({
    merchantId: 'mock',
    privateKey: 'mock',
    mode: 'test',
    storeId: 'STO_case',
    productId: 'PROD_case',
    products: [product],
    client: { graphql: { query }, checkout: { createSession } } as unknown as WaffoPancake,
  });
  return { provider, order, payment, query, createSession };
}

describe('Waffo provider', () => {
  it('uses a stable business order reference and preserves the billing return URL', async () => {
    const { provider, createSession } = fixture();
    const success = 'https://studio.example/billing/return?order=ord_test';
    expect(
      await provider.createCheckout({
        orderId: ref,
        siteId: 'test',
        product,
        userId: 'user_1',
        customerRef: 'user_1',
        successUrl: success,
        cancelUrl: 'https://studio.example/#pricing',
      }),
    ).toEqual({ url: 'https://checkout.example/test', checkoutRef: ref });
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 'PROD_case',
        orderMerchantExternalId: ref,
        successUrl: success,
      }),
      { idempotencyKey: ref },
    );
  });

  it('uses authoritative snapshots, includes tax in the charged amount and ignores failed refunds', async () => {
    const { provider, query } = fixture();
    const first = await provider.fetchCheckout(ref);
    const replay = await provider.fetchCheckout(ref);
    expect(first.payment).toMatchObject({
      paymentRef: 'PAY_case',
      amount: 2090,
      currency: 'usd',
      amountRefunded: 418,
      userId: 'user_1',
      orderId: ref,
      productId: product.id,
    });
    expect(replay.payment?.paymentRef).toBe(first.payment?.paymentRef);
    expect(query).toHaveBeenCalledWith(expect.objectContaining({ variables: { storeId: 'STO_case', ref } }));
  });

  it('leaves pending orders unresolved and rejects substituted products or prices', async () => {
    const { provider, order, payment } = fixture();
    order.status = 'pending';
    expect((await provider.fetchCheckout(ref)).payment).toBeNull();
    order.status = 'completed';
    order.onetimeProduct.id = 'PROD_wrong';
    await expect(provider.fetchCheckout(ref)).rejects.toThrow('local product');
    order.onetimeProduct.id = 'PROD_case';
    payment.snapshotAmountDetails.subtotal = '1.00';
    await expect(provider.fetchCheckout(ref)).rejects.toThrow('local product');
  });

  it('rejects a fabricated webhook before making provider queries', async () => {
    const { provider, query } = fixture();
    await expect(
      provider.parseWebhook(
        new Request('https://studio.example', {
          method: 'POST',
          headers: { 'x-waffo-signature': 'invalid' },
          body: '{}',
        }),
      ),
    ).rejects.toBeInstanceOf(WebhookSignatureError);
    expect(query).not.toHaveBeenCalled();
  });
});
