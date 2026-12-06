import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app.js';

const originalWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

afterEach(() => {
  if (originalWebhookSecret === undefined) {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
  } else {
    process.env.RAZORPAY_WEBHOOK_SECRET = originalWebhookSecret;
  }
});

function createWebhookApp(events) {
  const db = {
    collection(name) {
      return {
        async findOne(query) {
          if (name !== 'paymentWebhookEvents') return null;
          return events.find((event) => event.eventId === query.eventId) || null;
        },
        async insertOne(document) {
          events.push(document);
          return { insertedId: events.length };
        },
      };
    },
  };

  return createApp({
    getDb: () => db,
    getDbStatus: () => 'connected',
  });
}

function sign(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

test('Razorpay webhook route accepts a valid signature over the raw JSON body', async () => {
  const secret = 'route-test-webhook-secret';
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  const events = [];
  const rawBody = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_route_test',
          order_id: 'order_route_test',
          amount: 10000,
          currency: 'INR',
        },
      },
    },
  });

  const response = await request(createWebhookApp(events))
    .post('/api/payments/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', sign(rawBody, secret))
    .set('x-razorpay-event-id', 'evt_route_test_valid')
    .send(rawBody);

  assert.equal(response.status, 200);
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'payment.failed');
});

test('Razorpay webhook route rejects an invalid signature without recording the event', async () => {
  const secret = 'route-test-webhook-secret';
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  const events = [];
  const rawBody = JSON.stringify({ event: 'payment.failed', payload: {} });

  const response = await request(createWebhookApp(events))
    .post('/api/payments/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', '0'.repeat(64))
    .set('x-razorpay-event-id', 'evt_route_test_invalid')
    .send(rawBody);

  assert.equal(response.status, 400);
  assert.equal(events.length, 0);
});
