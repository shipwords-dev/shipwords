import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { canSendMail, mailerFromEnv, sequenzyMailer } from '../src/email/mailer';

describe('sequenzyMailer', () => {
  it('posts transactional HTML payload to Sequenzy API', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ success: true, emailSendId: 'send_123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const mailer = sequenzyMailer({ apiKey: 'sq_test_key' }, fetcher);
    await mailer.send({
      to: 'user@example.com',
      from: { name: 'Shipwords', email: 'noreply@example.com' },
      subject: 'Sign-in code',
      text: 'Your code is 123456',
      html: '<p>Your code is 123456</p>',
    });

    assert.equal(capturedUrl, 'https://api.sequenzy.com/api/v1/transactional/send');
    assert.equal(capturedInit?.method, 'POST');
    const headers = capturedInit?.headers as Record<string, string> | undefined;
    assert.equal(headers?.authorization, 'Bearer sq_test_key');
    assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
      to: 'user@example.com',
      from: 'Shipwords <noreply@example.com>',
      subject: 'Sign-in code',
      body: '<p>Your code is 123456</p>',
    });
  });

  it('throws on API error without leaking key and selects via mailerFromEnv', async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ success: false, error: 'Invalid key' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const mailer = sequenzyMailer({ apiKey: 'sq_secret_token' }, fetcher);
    await assert.rejects(
      () =>
        mailer.send({
          to: 'user@example.com',
          from: { email: 'noreply@example.com' },
          subject: 'Fail',
          text: 'Fail',
          html: '<p>Fail</p>',
        }),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        assert.match(msg, /401/);
        assert.ok(!msg.includes('sq_secret_token'));
        return true;
      },
    );

    assert.equal(canSendMail({ SEQUENZY_API_KEY: 'sq_k' }), true);
    assert.equal(
      typeof mailerFromEnv({ EMAIL_PROVIDER: 'sequenzy', SEQUENZY_API_KEY: 'sq_k' }).send,
      'function',
    );
  });
});
