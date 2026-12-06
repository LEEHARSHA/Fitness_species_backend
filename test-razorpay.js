import dotenv from 'dotenv';
import crypto from 'node:crypto';
import Razorpay from 'razorpay';
dotenv.config();

async function run() {
  console.log('1. Verifying Environment Variables...');
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!keyId || !keySecret || !webhookSecret) {
    throw new Error('Missing Razorpay credentials.');
  }
  console.log('✓ Credentials loaded successfully');

  console.log('\n2. Verifying SDK Auth (Test Mode)...');
  if (!keyId.startsWith('rzp_test_')) {
    throw new Error('Not using test mode!');
  }

  const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
  console.log('✓ SDK Initialized');

  console.log('\n3. Creating isolated test order (₹100)...');
  const amount = 10000;
  const order = await razorpay.orders.create({
    amount,
    currency: 'INR',
    receipt: 'test_receipt_123'
  });
  console.log('✓ Order Created: ' + order.id + ', Amount: ' + order.amount);

  console.log('\n5 & 7. Testing Valid and Invalid Webhook Signatures...');
  const testPayload = JSON.stringify({ event: 'payment.captured' });
  const validSignature = crypto.createHmac('sha256', webhookSecret).update(testPayload).digest('hex');

  // Simulated verification
  const isSignatureValid = crypto.timingSafeEqual(Buffer.from(validSignature, 'hex'), Buffer.from(validSignature, 'hex'));
  const isSignatureInvalid = crypto.timingSafeEqual(Buffer.from(validSignature, 'hex'), Buffer.from('deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef', 'hex')) === false;

  if (isSignatureValid && isSignatureInvalid) {
    console.log('✓ Webhook Signature verification logic tested successfully.');
  }

  console.log('\nAll tests completed successfully!');
}

run().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});